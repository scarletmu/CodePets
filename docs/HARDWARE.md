# claudePets — 硬件 / 开发板支持

claudePets 设备端的契约是**抽象**的：任何一块「**ESP32 + 一块屏**」的 BLE 外设，只要

1. 广播名 `claudePets`，暴露 [`PROTOCOL.md`](PROTOCOL.md) 里的 Service / State 特征；
2. 收到单字节状态后，在屏上渲染对应表情（`IDLE` / `RUNNING` / `WAITING` / `OFFLINE`）；

就能接入。入口与索引文档（`README.md` / `CLAUDE.md` / `ARCHITECTURE.md`）因此**不绑定具体型号**——
具体的芯片、屏、引脚、烧录口径都集中记在本文件。**换板子时**：复制下面「参考板」一节，改引脚表和显示驱动即可，
协议层与 daemon 一律不动。

---

## 当前参考板：Waveshare ESP32-S3-RLCD-4.2

AIoT 开发板，板载 4.2" 反射式屏 + 音频 + 传感器，单 USB-C 供电/烧录/充电。
（产品页 `waveshare.com/esp32-s3-rlcd-4.2.htm`；官方示例 `github.com/waveshareteam/ESP32-S3-RLCD-4.2`）

### 芯片 / 接口

| 项 | 值 |
|---|---|
| MCU | **ESP32-S3**（boot 日志 `ESP-ROM:esp32s3` 实测确认） |
| USB | 原生 USB-Serial-JTAG，VID `0x303A` / PID `0x1001` |
| MAC | `44:1B:F6:97:F7:F4` |
| 串口 | `/dev/cu.usbmodem2101` @ 115200 |

### 显示屏（重点 —— 与早期文档假设完全不同）

| 项 | 值 |
|---|---|
| 类型 | **反射式 LCD（RLCD）**，类电子纸观感，**无背光** |
| 驱动 IC | **ST7305** |
| 分辨率 | **300 × 400** 原生（黑白单色）；`U8G2_R1` 旋转后逻辑 **400 × 300** 横屏 |
| 通信 | **SPI**（非 I2C！） |

> ⚠️ 历史包袱：早期固件/文档曾假设 **I2C 的 SSD1306 OLED（128×64）**，与本屏毫无关系
> （症状：上电屏幕**全白**——反射屏未被正确驱动时的默认态）。显示层已改造为 ST7305 并真机验证，见下「固件显示层」。

### RLCD ↔ ESP32-S3 引脚（SPI，单向写）

| 信号 | GPIO | 作用 |
|---|---|---|
| `RLCD_SCK`   | **11** | SPI 时钟 |
| `RLCD_DIN`   | **12** | SPI 数据（MOSI） |
| `RLCD_DC`    | **5**  | 数据/命令选择（板丝印 `RLCD_DS`） |
| `RLCD_CS`    | **40** | 片选 |
| `RLCD_RESET` | **41** | 复位 |
| `RLCD_TE`    | 6      | 撕裂同步（Tearing Effect，当前驱动未用） |

板载其它外设（**当前项目未使用**，列此备查）：SHTC3 温湿度、PCF85063 RTC、ES8311+ES7210 音频、
TF 卡、18650 电池接口。完整引脚见官方原理图 `files.waveshare.com/wiki/ESP32-S3-RLCD-4.2/ESP32-S3-RLCD-4.2-schematic.pdf`。

---

## 工具链与烧录（macOS，arduino-cli）

```bash
# 1. 安装（Homebrew）
brew install arduino-cli

# 2. ESP32 板支持包 + 库
arduino-cli config init
arduino-cli config add board_manager.additional_urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli core update-index
arduino-cli core install esp32:esp32            # 实测 3.3.10
arduino-cli lib install "NimBLE-Arduino"        # 实测 2.5.0（注意 2.x API，见下）
arduino-cli lib install "U8g2"                  # ST7305 显示驱动依赖
```

### FQBN（务必带 USB 标志）

```
esp32:esp32:esp32s3:USBMode=hwcdc,CDCOnBoot=cdc
```

- 默认 `CDCOnBoot=Disabled` 时，`Serial` 走的是**物理 UART0 引脚、不出现在 USB** 上——
  USB 串口会显得"全空"。**必须** `CDCOnBoot=cdc`，串口日志才从 `/dev/cu.usbmodem2101` 出来。
- 板名会被识别为 `Unknown`（S3 内置 USB-JTAG 报通用 `303A:1001`），用上面的通用 FQBN 即可。

### 编译 / 烧录

arduino-cli 要求**草图文件夹名 = `.ino` 名**，而仓库是 `firmware/claudePets.ino`（夹名 `firmware` ≠ `claudePets`）。
用一个指向真文件的符号链接搭临时草图夹来构建，**源码仍只改 `firmware/` 里的真文件**：

```bash
REPO=$(git rev-parse --show-toplevel)
mkdir -p /tmp/cp_build/claudePets
ln -sf "$REPO/firmware/"*.ino "$REPO/firmware/"*.cpp "$REPO/firmware/"*.h /tmp/cp_build/claudePets/ 2>/dev/null

FQBN=esp32:esp32:esp32s3:USBMode=hwcdc,CDCOnBoot=cdc
arduino-cli compile -b "$FQBN" /tmp/cp_build/claudePets
arduino-cli upload  -b "$FQBN" -p /dev/cu.usbmodem2101 /tmp/cp_build/claudePets
```

烧录经 USB-JTAG 自动复位进下载模式，**无需手按按钮**。

---

## 固件显示层（ST7305）

- 用 **u8g2** + 一个**针对本板的 ST7305 自定义设备驱动**（来自 Waveshare 官方示例 `10_U8G2_Test`：
  `ST7305_U8g2.cpp/.h`）。该驱动自管 SPI（HSPI、24 MHz、`SPI_MODE0`）、自带 `fullInit()` 初始化序列，
  以及针对 300×400 的 RAM 寻址 + 2bpp 打包的 tile 绘制——**不是** u8g2 内置那个泛用 ST7305 构造器。
- 初始化：`lcd.begin(0, U8G2_R1)`（全缓冲，约 15 KB RAM；R1 旋转为 400×300 横屏），
  之后用标准 u8g2 API 绘制（`clearBuffer` / `setFont` / `drawStr` / `sendBuffer`）。

### NimBLE 1.x → 2.x 兼容（库已是 2.x）

| 改动 | 说明 |
|---|---|
| `onWrite` 签名 | 新增第二参数：`onWrite(NimBLECharacteristic*, NimBLEConnInfo&)` |
| `setValue()` | 要 `const uint8_t*`；不能传 `volatile`，先把 `g_state` 拷进普通局部变量 |
| `getValue()` | 返回 `NimBLEAttValue`（`.size()` / `[0]` 照常可用） |

---

## 联调验证状态

| 环节 | 状态 |
|---|---|
| 固件编译 + 烧录（ESP32-S3） | ✅ 已通 |
| BLE 广播 + GATT（`claudePets`、State 特征 `write,notify`） | ✅ boot 日志 + 扫描确认 |
| **BLE 端到端**：central 写状态 → 固件 `onWrite` 收到 → 串口回显 `state -> 0xXX` | ✅ 已验证（4 状态全对） |
| **屏幕渲染**：状态 → ST7305 画面 | ✅ 已验证（2026-06-23，四状态表情真机随 BLE 正确切换） |
| daemon 自身 `ble` 传输（`@abandonware/noble`） | ⬜ noble 未装，真机 `daemon→pet` 路径待验证 |

> BLE 端到端是用一次性的 Python `bleak` 脚本验的（绕过 daemon，直接当 central 写状态字节）。
> macOS 上 BLE 需在非沙箱环境运行（沙箱里 CoreBluetooth 误报"蓝牙已关闭"）。

---

## 换到别的板子要改什么

设备契约不变（见 `PROTOCOL.md`），只需：

1. **引脚 / 显示驱动**：换屏就换上面的「引脚表」和「固件显示层」——其余固件（BLE、状态机、表情逻辑）不动。
2. **FQBN**：按新芯片改（如 `esp32:esp32:esp32` / `esp32c3` …），注意原生 USB 板的 `CDCOnBoot` 坑。
3. 文档：复制「当前参考板」一节、改写本节即可；入口/索引文档无需改动。
