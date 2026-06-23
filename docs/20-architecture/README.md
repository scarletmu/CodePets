# 20 · 架构设计

一个会随 Claude Code 工作状态做出反应的实体"宠物"。Claude 在**空闲 / 运行中 / 等待确认**之间切换时，
通过 Claude Code 的 hook 机制感知状态，经本地桥接守护进程，最终以 BLE 推送给 ESP32 硬件设备，
在屏上渲染表情动画。

本文讲**数据流与系统分层**。延伸阅读：

- 状态机细节、去重/防抖、低频原则、动画与图层机制 → [`30-design`](../30-design/README.md)
- 线协议（HTTP + BLE GATT）契约 → [`40-api`](../40-api/README.md)
- 板子 / 屏 / 引脚 / 烧录 → [`25-hardware`](../25-hardware/README.md)
- 配置与部署 → [`50-deployment`](../50-deployment/README.md)；日常运行与排障 → [`60-operations`](../60-operations/README.md) · [`70-troubleshooting`](../70-troubleshooting/README.md)
- 关键架构决策的取舍记录 → [`80-decisions`](../80-decisions/README.md)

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

> 这一三段式拆分的动机与取舍见 [ADR-0001](../80-decisions/0001-three-stage-bridge.md)。

## 语言选型

- **daemon → TypeScript**：transport 是接口（`mock`/`ble` 多实现）、状态机与协议编码是会长大的逻辑，
  类型能钉死契约。常驻进程有构建步骤无所谓：`tsc` 编译到 `dist/` 跑产物，开发用 `tsx` 热跑。
- **hook（`emit-state.js`）→ 纯 JS（刻意为之）**：它在热路径上（Claude 每个事件都拉起一次），
  要求快、零依赖、随插件分发后**装即用**，不能依赖"先 build"或现场 `tsx`/`ts-node`。逻辑仅一张
  事件→状态映射表，TS 收益最低而成本最高，故保持手写 JS。
- 协议是**跨进程线协议**，状态名等少量字符串两端各自对齐即可（单一事实来源在 [`40-api`](../40-api/README.md)），
  不为消除这点重复而引入 monorepo 共享包。

> daemon/hook 语言分裂的取舍见 [ADR-0002](../80-decisions/0002-ts-daemon-plain-js-hook.md)。

## 高层状态机

设备只接收一个最终高层状态，映射规则见下表（事件→状态的权威映射在 `plugin/hooks/emit-state.js`，
契约描述在 [`40-api`](../40-api/README.md)）。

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
`RUNNING`/`WAITING` 会话默认 10 分钟无更新过期，`IDLE` 会话默认 60 分钟无更新过期（TTL 可调，见
[`50-deployment`](../50-deployment/README.md) 配置）。

> ⚠️ 不确定项：`Notification` hook 同时用于"需要权限确认"和"空闲 60s 提醒"两种场景。
> 文档（截至 2026-06）提示其 payload 可能带 `notification_type` 字段区分二者，但字段名需在真实运行中确认。
> `emit-state.js` 当前的策略：`Notification` 默认判为 `WAITING`，若 payload 中出现明确的 idle 标记则降级为 `IDLE`。
> 一旦在真机上确认了字段，更新映射并同步本表与 [`40-api`](../40-api/README.md)。

状态机如何把高频 hook 收敛成"只在跃迁时下推"、低频原则、以及屏上动画的图层机制，
都在 [`30-design`](../30-design/README.md)。
