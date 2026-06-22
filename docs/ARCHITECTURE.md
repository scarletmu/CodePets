# claudePets — 架构设计

一个会随 Claude Code 工作状态做出反应的实体"宠物"。Claude 在**空闲 / 运行中 / 等待确认**之间切换时，
通过 Claude Code 的 hook 机制感知状态，经本地桥接守护进程，最终以 BLE 推送给 ESP32 硬件设备，
在屏上渲染表情动画。设备契约与具体型号无关；板子/屏/引脚/烧录见 [`HARDWARE.md`](HARDWARE.md)。

## 为什么是三段式

Claude Code 的 hook 是**短命的子进程**：每次事件触发时被拉起、执行完即退出，且有超时限制。
因此 hook 本身**无法持有一个 BLE 长连接**。BLE 连接（连接、保活、重连）必须由一个**常驻进程**维护。

于是链路被拆成三段，各司其职：

```
┌─────────────┐   hook 事件    ┌──────────────┐   HTTP POST   ┌───────────────┐   transport   ┌──────────┐
│ Claude Code │ ─────────────▶ │ emit-state.js │ ───────────▶ │  bridge daemon │ ────────────▶ │  宠物设备 │
│  (plugin)   │   stdin JSON   │  (hook 脚本)  │  :41973       │  (常驻 Node)   │               │ ESP32/mock│
└─────────────┘                └──────────────┘               └───────────────┘               └──────────┘
   触发点                        派生高层状态                    状态机 + 防抖 + 重连              渲染 / 驱动
```

1. **plugin（hooks）** — 注册到若干 hook 事件。每次触发拉起 `emit-state.js`，把 Claude Code 给的
   原始事件 JSON 解析成一个**高层状态**，POST 给 daemon，然后立即退出。失败时静默（绝不阻塞 Claude）。
2. **bridge daemon（Node 常驻进程）** — 监听 localhost HTTP，收状态；内部状态机做**防抖 + 去重**
   （只在状态*变化*时下推）；通过可插拔 transport 把状态送达设备。
3. **设备（transport 背后）** — `mock` 在终端渲染宠物（无需硬件，现在就能验证全链路）；
   `ble` 通过 noble 作为 BLE central 连接 ESP32，写入状态特征值。

## 语言选型

- **daemon → TypeScript**：transport 是接口（`mock`/`ble` 多实现）、状态机与协议编码是会长大的逻辑，
  类型能钉死契约。常驻进程有构建步骤无所谓：`tsc` 编译到 `dist/` 跑产物，开发用 `tsx` 热跑。
- **hook（`emit-state.js`）→ 纯 JS（刻意为之）**：它在热路径上（Claude 每个事件都拉起一次），
  要求快、零依赖、随插件分发后**装即用**，不能依赖"先 build"或现场 `tsx`/`ts-node`。逻辑仅一张
  事件→状态映射表，TS 收益最低而成本最高，故保持手写 JS。
- 协议是**跨进程线协议**，状态名等少量字符串两端各自对齐即可（单一事实来源在 `PROTOCOL.md`），
  不为消除这点重复而引入 monorepo 共享包。

## 高层状态机

只对外暴露三个状态，映射规则见下表（事件→状态的权威映射在 `plugin/hooks/emit-state.js`，
契约描述在 `PROTOCOL.md`）。

| 高层状态 | 含义 | 触发的 Claude Code hook |
|---|---|---|
| `RUNNING` | Claude 正在干活（处理输入、跑工具） | `UserPromptSubmit`、`PreToolUse`、`PostToolUse` |
| `WAITING` | 卡在权限确认 / 需要你回应 | `Notification` |
| `IDLE` | 本轮结束，等待下一条输入 | `Stop` |

辅助事件：`SessionStart` → 复位为 `IDLE`；`SessionEnd` → `OFFLINE`（设备可休眠）。

> ⚠️ 不确定项：`Notification` hook 同时用于"需要权限确认"和"空闲 60s 提醒"两种场景。
> 文档（截至 2026-06）提示其 payload 可能带 `notification_type` 字段区分二者，但字段名需在真实运行中确认。
> `emit-state.js` 当前的策略：`Notification` 默认判为 `WAITING`，若 payload 中出现明确的 idle 标记则降级为 `IDLE`。
> 一旦在真机上确认了字段，更新映射并同步本表与 `PROTOCOL.md`。

### 状态去重 / 防抖

`PreToolUse`/`PostToolUse` 在一轮里会**高频触发**，全是 `RUNNING`。daemon 维护"当前状态"，
只在状态发生**跃迁**时才下推给 transport，避免刷爆 BLE。可选 `debounceMs` 合并抖动。

## 目录结构

```
claudePets/
├── docs/
│   ├── ARCHITECTURE.md     # 本文件：设计与数据流
│   ├── PROTOCOL.md         # 状态事件协议 + BLE GATT 契约
│   └── HARDWARE.md         # 参考板 / 屏 / 引脚 / 工具链 / 烧录（设备专属）
├── plugin/                 # Claude Code 插件
│   ├── .claude-plugin/plugin.json
│   └── hooks/
│       ├── hooks.json      # hook 事件注册
│       └── emit-state.js   # 事件 → 高层状态 → POST daemon
├── daemon/                 # Node 桥接守护进程（TypeScript，tsc 编译到 dist/）
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts        # 入口：起 HTTP server + transport
│       ├── types.ts        # 共享类型：PetState / StateMeta / Transport 接口
│       ├── config.ts       # 端口 / transport / UUID 等配置
│       ├── server.ts       # 接收 hook 投递的状态
│       ├── state.ts        # 状态机：防抖 + 去重 + 跃迁回调
│       └── transports/
│           ├── mock.ts     # 终端渲染虚拟宠物
│           └── ble.ts      # noble BLE central → ESP32
└── firmware/               # ESP32 Arduino 固件（NimBLE peripheral）
    └── claudePets.ino
```

## 配置（环境变量）

| 变量 | 默认 | 说明 |
|---|---|---|
| `CLAUDE_PETS_PORT` | `41973` | daemon HTTP 监听端口，hook 与 daemon 必须一致 |
| `CLAUDE_PETS_HOST` | `127.0.0.1` | 监听地址 |
| `CLAUDE_PETS_TRANSPORT` | `mock` | `mock` 或 `ble` |
| `CLAUDE_PETS_DEVICE` | （空）| ble 模式下要连接的设备名/地址过滤 |

## 当前阶段

**plugin → daemon → mock 终端宠物** 整条链路已跑通并验证状态映射。硬件已到（ESP32-S3 参考板）：
固件烧录、BLE 广播/GATT/状态字节接收、**ST7305 屏幕渲染**均**真机验证通过**（用 `bleak` 当 central 直写，
四状态表情随之正确切换；daemon 自身的 `noble` transport 尚未真机验证）。早期固件曾误按 I2C SSD1306 OLED 写，
实际是 SPI **ST7305** 反射屏（300×400，经 U8g2 驱动），已移植并工作。板级细节与联调状态见 [`HARDWARE.md`](HARDWARE.md)。
