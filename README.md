# claudePets 🐾

一个会随 Claude Code 工作状态做出反应的实体"宠物"。

Claude 在 **空闲 / 运行中 / 等待确认** 之间切换时，通过 Claude Code 的 hook 感知状态，
经本地桥接守护进程（daemon），通过 **BLE** 推送给 **ESP32** 硬件，在屏上渲染对应表情。
设备契约与具体型号无关——板子/屏/引脚都在 [`docs/HARDWARE.md`](docs/HARDWARE.md)。

```
Claude Code ──hooks──▶ emit-state.js ──HTTP:41973──▶ daemon ──▶ transport ──▶ 宠物
                                                     (状态机)    ├─ mock: 终端渲染
                                                                 └─ ble:  ESP32(屏幕)
```

完整设计见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)，协议契约见 [`docs/PROTOCOL.md`](docs/PROTOCOL.md)，硬件/烧录见 [`docs/HARDWARE.md`](docs/HARDWARE.md)。

## 组成

| 目录 | 说明 |
|---|---|
| `plugin/` | Claude Code 插件：注册 hook，把事件派生成高层状态并 POST 给 daemon |
| `daemon/` | Node 常驻进程（**TypeScript**）：收状态、去重防抖、经 transport 推送（`mock` / `ble`） |
| `firmware/` | ESP32 Arduino 固件（NimBLE peripheral，屏上渲染表情；板级细节见 `docs/HARDWARE.md`） |

## 快速开始（mock 链路，无需硬件）

1. **起 daemon（mock 终端宠物）**

   ```bash
   cd daemon
   npm install                # 安装 TS 工具链（首次）
   npm run dev                # tsx 热跑，默认 transport=mock，监听 127.0.0.1:41973
   # 或编译后跑产物：npm run build && npm start
   ```

2. **手动验证投递**（另开一个终端）

   ```bash
   curl -s localhost:41973/health
   curl -s -XPOST localhost:41973/state -d '{"state":"RUNNING","toolName":"Bash"}'
   curl -s -XPOST localhost:41973/state -d '{"state":"WAITING"}'
   curl -s -XPOST localhost:41973/state -d '{"state":"IDLE"}'
   ```

   daemon 终端会渲染对应宠物表情。

3. **安装插件，让 Claude Code 自动投递**

   开发期可用：

   ```bash
   claude --plugin-dir ./plugin
   ```

   之后 Claude 干活/等确认/空闲时，daemon 会实时收到状态。

## 测试

```bash
cd daemon  && npm test    # 40 例：状态机/HTTP 层/mock 与 ble transport/config 契约/类型守卫
cd plugin  && npm test    # 12 例：hook 事件→状态映射 + 子进程集成（含 daemon 离线故障安全）
```

均为零额外依赖：内置 `node:test`，daemon 经 `tsx` 加载 TS，plugin 为纯 JS 直跑。
`ble` transport 用注入的 fake noble 测试，无需真实硬件。

## 真机（切换到 BLE）

板子、屏、引脚、工具链与烧录命令都在 [`docs/HARDWARE.md`](docs/HARDWARE.md)（当前参考板：Waveshare ESP32-S3-RLCD-4.2）。概览：

1. 按 `docs/HARDWARE.md` 装 arduino-cli + 板支持包 + 库，编译烧录 `firmware/`。
2. 在 `daemon/` 下 `npm install` 构建 `@abandonware/noble`。
3. 以 ble 模式启动 daemon：

   ```bash
   cd daemon && CLAUDE_PETS_TRANSPORT=ble npm run dev
   ```

## 配置

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `CLAUDE_PETS_PORT` | `41973` | daemon HTTP 端口（hook 与 daemon 必须一致） |
| `CLAUDE_PETS_TRANSPORT` | `mock` | `mock` 或 `ble` |
| `CLAUDE_PETS_DEVICE` | `claudePets` | ble 模式下按设备名过滤 |
| `CLAUDE_PETS_DEBOUNCE_MS` | `120` | 状态跃迁防抖窗口 |

## 状态

- [x] 架构 / 协议设计文档
- [x] 插件 hook → daemon 投递（含单测 + 子进程集成测试）
- [x] daemon 状态机 + mock 终端宠物（全链路可验证，状态机 + HTTP 层含单测 `npm test`）
- [x] ESP32-S3 固件烧录 + BLE 广播/GATT/状态字节接收（真机已验证，见 `docs/HARDWARE.md`）
- [x] 屏幕渲染（ST7305 反射屏，四状态表情真机随 BLE 正确切换）
- [ ] daemon `ble` transport（`@abandonware/noble`）真机联调
- [x] ble transport 逻辑（已写，注入 fake noble 单测）
