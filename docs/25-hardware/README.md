# claudePets — 硬件 / 开发板支持

claudePets 设备端的契约是**抽象**的：任何一块「**ESP32 + 一块屏**」的 BLE 外设，只要

1. 广播名 `claudePets`，暴露 [`40-api`](../40-api/README.md) 里的 Service / State 特征；
2. 收到单字节状态后，在屏上渲染对应表情（`IDLE` / `RUNNING` / `WAITING` / `OFFLINE`）；

就能接入。入口与索引文档（`README.md` / `CLAUDE.md` / [`docs/`](../README.md)）因此**不绑定具体型号**——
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

### 板载传感器（HUD 边栏数据源，固件已接）

引脚/地址取自官方 Arduino 示例（`02_Example/Arduino/03_ADC_Test`、`04_I2C_PCF85063`、`05_I2C_SHTC3`）。
固件用 Arduino `Wire`/ADC 直接读，未引厂商 ESP-IDF `i2c_master` 库。

| 外设 | 接口 | 引脚 / 地址 | 读法要点 |
|---|---|---|---|
| **SHTC3** 温湿度 | I2C | SDA=**13** SCL=**14**，addr **0x70** | 唤醒 `0x3517`→测量 `0x7866`→读 6 字节→休眠 `0xB098`；T=175·raw/65536−45，含厂商 **−4°C** 自热补偿 |
| **PCF85063** RTC | I2C | 同上总线，addr **0x51** | 时间寄存器 `0x04` 起（秒/分/时…，BCD，24h）；秒 bit7=OS 振荡停止标志；`0x03` 为 1 字节 RAM |
| **18650 电池** | ADC | GPIO**4**（ADC1_CH3） | `analogReadMilliVolts(4)/1000·3`（1/3 分压）；<3.0V→0%，>4.12V→100% 线性 |

> **时钟校准（重要）**：RTC 无网络授时，固件靠编译参数注入宿主当前时间。普通
> `arduino-cli compile` 不带这些 flag 时会退回 `__DATE__/__TIME__`（编译时刻，可能很旧）。
> 烧录得到准点时钟须传 `compiler.cpp.extra_flags`（见下「编译/烧录」）。RTC 的 `0x03` RAM
> 存「烧录标记」：标记变化（=新固件）或振荡停过才重新校准，普通重启保持走时。
>
> 长期正解：daemon（central）连接时通过 BLE 下发真实时间，去掉对编译注入的依赖。

未使用外设：ES8311+ES7210 音频、TF 卡。完整引脚见官方原理图
`files.waveshare.com/wiki/ESP32-S3-RLCD-4.2/ESP32-S3-RLCD-4.2-schematic.pdf`。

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

# 注入宿主当前时间校准 RTC（+25s 预补偿编译+烧录耗时）。BSD date 不支持 %-，用 10# 去前导零避免八进制。
EPOCH=$(( $(date +%s) + 25 ))
TIMEFLAGS="-DBUILD_Y=$(date -r $EPOCH +%Y) -DBUILD_MO=$((10#$(date -r $EPOCH +%m))) -DBUILD_D=$((10#$(date -r $EPOCH +%d)))"
TIMEFLAGS="$TIMEFLAGS -DBUILD_H=$((10#$(date -r $EPOCH +%H))) -DBUILD_MI=$((10#$(date -r $EPOCH +%M))) -DBUILD_S=$((10#$(date -r $EPOCH +%S))) -DBUILD_TAG=$(( EPOCH % 256 ))"

# 用 compiler.cpp.extra_flags（勿用 build.extra_flags——那会覆盖 FQBN 展开的 USB CDC 配置）
arduino-cli compile -b "$FQBN" --build-property "compiler.cpp.extra_flags=$TIMEFLAGS" /tmp/cp_build/claudePets
arduino-cli upload  -b "$FQBN" -p /dev/cu.usbmodem2101 /tmp/cp_build/claudePets
```

烧录经 USB-JTAG 自动复位进下载模式，**无需手按按钮**。不带 `TIMEFLAGS` 也能编译，
但时钟会退回编译时刻（见上「时钟校准」）。

---

## 固件显示层（ST7305）

- 用 **u8g2** + 一个**针对本板的 ST7305 自定义设备驱动**（来自 Waveshare 官方示例 `10_U8G2_Test`：
  `ST7305_U8g2.cpp/.h`）。该驱动自管 SPI（HSPI、24 MHz、`SPI_MODE0`）、自带 `fullInit()` 初始化序列，
  以及针对 300×400 的 RAM 寻址 + 2bpp 打包的 tile 绘制——**不是** u8g2 内置那个泛用 ST7305 构造器。
- 初始化：`lcd.begin(0, U8G2_R1)`（全缓冲，约 15 KB RAM；R1 旋转为 400×300 横屏），
  之后用标准 u8g2 API 绘制（`clearBuffer` / `setFont` / `drawStr` / `sendBuffer`）。

### 动画刷新预算（反射屏约束）

反射式 LCD 是「记忆像素 + 慢刷」体质，且当前驱动是**全缓冲整屏 `sendBuffer()`**（无局部刷新）。
状态动画（见 [`30-design`](../30-design/README.md) 动画与图层机制）因此必须刻意低帧，与「氛围摆件」
定位一致：

- **fps 上限**：活跃态（RUNNING/WAITING）约 2–3 fps，帧节拍设最小值下限，不追求顺滑。
- **空闲极慢**：IDLE 仅约每 3–4s 呼吸 / 眨眼一次。
- **离线零刷**：OFFLINE 静止，不起帧时钟。
- **按连接门控**：仅在 BLE 已连接（`g_connected`）时走动画；广播 / 未连接时不刷，省电。

帧时钟落在固件 `loop()`，描述符表与图层模型见 [`30-design`](../30-design/README.md)。换屏若支持局部刷新，可在此放宽预算。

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
| daemon 自身 `ble` 传输（`@abandonware/noble`） | ✅ 已验证（2026-06-23，`plugin → daemon → noble BLE → ESP32 → ST7305` 生效） |

> 底层 BLE 收包最初用一次性的 Python `bleak` 脚本验过（绕过 daemon，直接当 central 写状态字节）；随后已用 daemon 的 `@abandonware/noble` transport 完成真机链路验证。
> macOS 上 BLE 需在非沙箱环境运行（沙箱里 CoreBluetooth 误报"蓝牙已关闭"）。

---

## 换到别的板子要改什么

设备契约不变（见 [`40-api`](../40-api/README.md)），只需：

1. **引脚 / 显示驱动**：换屏就换上面的「引脚表」和「固件显示层」——其余固件（BLE、状态机、表情逻辑）不动。
2. **FQBN**：按新芯片改（如 `esp32:esp32:esp32` / `esp32c3` …），注意原生 USB 板的 `CDCOnBoot` 坑。
3. 文档：复制「当前参考板」一节、改写本节即可；入口/索引文档无需改动。
