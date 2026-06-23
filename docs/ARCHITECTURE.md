# claudePets — 架构设计

一个会随 Claude Code 工作状态做出反应的实体"宠物"。Claude 在**空闲 / 运行中 / 等待确认**之间切换时，
通过 Claude Code 的 hook 机制感知状态，经本地桥接守护进程，最终以 BLE 推送给 ESP32 硬件设备，
在屏上渲染表情动画。设备契约与具体型号无关；板子/屏/引脚/烧录见 [`HARDWARE.md`](HARDWARE.md)。
日常运行与排障见 [`OPERATIONS.md`](OPERATIONS.md)。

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
   （只在状态*变化*时下推）；通过可插拔 transport 把状态送达设备。日常运行时由 macOS 用户级
   `launchd` LaunchAgent 托管，开发调试时仍可前台运行。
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

设备只接收一个最终高层状态，映射规则见下表（事件→状态的权威映射在 `plugin/hooks/emit-state.js`，
契约描述在 `PROTOCOL.md`）。

| 高层状态 | 含义 | 触发的 Claude Code hook |
|---|---|---|
| `RUNNING` | Claude 正在干活（处理输入、跑工具） | `UserPromptSubmit`、`PreToolUse`、`PostToolUse` |
| `WAITING` | 卡在权限确认 / 需要你回应 | `Notification` |
| `IDLE` | 本轮结束，等待下一条输入 | `Stop` |

辅助事件：`SessionStart` → 该会话 `IDLE`；`SessionEnd` → 移除该会话。

daemon 内部按 `sessionId` 维护每个 Claude 会话的最近状态，再派生单一设备状态：

```
任一会话 WAITING -> WAITING
否则任一会话 RUNNING -> RUNNING
否则任一活跃会话 -> IDLE
否则 -> OFFLINE
```

缺少 `sessionId` 的投递会归入默认会话，以兼容手动 curl 或旧 payload。为避免异常退出的会话长期卡住设备，
`RUNNING`/`WAITING` 会话默认 10 分钟无更新过期，`IDLE` 会话默认 60 分钟无更新过期。

> ⚠️ 不确定项：`Notification` hook 同时用于"需要权限确认"和"空闲 60s 提醒"两种场景。
> 文档（截至 2026-06）提示其 payload 可能带 `notification_type` 字段区分二者，但字段名需在真实运行中确认。
> `emit-state.js` 当前的策略：`Notification` 默认判为 `WAITING`，若 payload 中出现明确的 idle 标记则降级为 `IDLE`。
> 一旦在真机上确认了字段，更新映射并同步本表与 `PROTOCOL.md`。

### 状态去重 / 防抖

`PreToolUse`/`PostToolUse` 在一轮里会**高频触发**，全是 `RUNNING`。daemon 维护"每个会话的当前状态"，
只在聚合状态发生**跃迁**时才下推给 transport，避免刷爆 BLE。可选 `debounceMs` 合并抖动。

### 设备显示什么——低频原则

与上面的去重/防抖一脉相承：**设备屏上只显示"状态跃迁时即定、之后稳定不变"或"慢速变化"的信息**，
不显示随每次工具调用而变的细节（当前工具名、步数、跳秒计时器）。否则每个 `PreToolUse`/`PostToolUse`
都要推一次 BLE、屏幕还得按秒重绘，既费电又抵消了去重的意义，也不符合"氛围摆件"的定位。

HUD 右侧面板据此设计：上方状态字头（图标 + 状态名），下方 **5H LIMIT / WEEKLY 用量血条**
——用量是宿主级慢变量，daemon 直接读取本机 CodexBar 已落盘的 Claude history（`history/claude.json`），不重复发起网络查询。
布局唯一真源在 `tools/preview/layout.js`，固件 `renderHud()` 镜像之。

> 待办：① `WAITING` 时把右侧临时翻成"在等什么权限/命令"；② 血条上的 reserve（储备）标记。

## 目录结构

```
claudePets/
├── docs/
│   ├── ARCHITECTURE.md     # 本文件：设计与数据流
│   ├── PROTOCOL.md         # 状态事件协议 + BLE GATT 契约
│   ├── HARDWARE.md         # 参考板 / 屏 / 引脚 / 工具链 / 烧录（设备专属）
│   └── OPERATIONS.md       # daemon 运行托管 / 日志 / 排障
├── plugin/                 # Claude Code 插件
│   ├── .claude-plugin/plugin.json
│   └── hooks/
│       ├── hooks.json      # hook 事件注册
│       └── emit-state.js   # 事件 → 高层状态 → POST daemon
├── daemon/                 # Node 桥接守护进程（TypeScript，tsc 编译到 dist/）
│   ├── scripts/            # macOS launchd 安装 / 卸载 / 状态脚本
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
| `CLAUDE_PETS_DEVICE` | `claudePets` | ble 模式下要连接的设备名/地址过滤 |
| `CLAUDE_PETS_DEBOUNCE_MS` | `120` | 聚合状态跃迁防抖窗口 |
| `CLAUDE_PETS_ACTIVE_TTL_MS` | `600000` | `RUNNING`/`WAITING` 会话无更新过期时间 |
| `CLAUDE_PETS_IDLE_TTL_MS` | `3600000` | `IDLE` 会话无更新过期时间 |
| `CLAUDE_PETS_CLAUDE_HISTORY` | `~/Library/Application Support/com.steipete.codexbar/history/claude.json` | CodexBar 的 Claude usage history 路径 |
| `CLAUDE_PETS_USAGE_POLL_MS` | `60000` | 本地 usage 快照轮询周期；只读文件，不访问网络 |

## 运行托管

开发期可前台运行 daemon；真机日常使用时由 macOS 用户级 `launchd` LaunchAgent 托管，
直接运行 `node dist/index.js`，并配置登录启动与崩溃后重启。具体安装、状态检查、日志与排障见
[`OPERATIONS.md`](OPERATIONS.md)。

## 当前阶段

**plugin → daemon → mock 终端宠物** 整条链路已跑通并验证状态映射。硬件已到（ESP32-S3 参考板）：
固件烧录、BLE 广播/GATT/状态字节接收、daemon `ble` transport（`@abandonware/noble`）以及
**ST7305 屏幕渲染**均**真机验证通过**；`plugin → daemon → noble BLE → ESP32 → ST7305` 端到端链路已确认生效。
早期固件曾误按 I2C SSD1306 OLED 写，
实际是 SPI **ST7305** 反射屏（300×400，经 U8g2 驱动），已移植并工作。板级细节与联调状态见 [`HARDWARE.md`](HARDWARE.md)。

HUD 右侧面板已从早期的"状态徽标列"改为"状态字头 + 5H LIMIT/WEEKLY 用量血条"；usage 已接入本机
CodexBar Claude history，经 BLE 紧凑 payload 下发，避免 claudePets 侧重复查询网络。
