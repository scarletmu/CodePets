# 30 · 详细设计

承接 [`20-architecture`](../20-architecture/README.md) 的系统分层，本文聚焦三件会长大的设计：
**状态去重 / 防抖**、**设备显示的低频原则**、**动画与图层机制**。后续业务功能的设计文档也落在本节。

## 状态去重 / 防抖

`PreToolUse`/`PostToolUse` 在一轮里会**高频触发**，全是 `RUNNING`。daemon 维护"每个会话的当前状态"，
只在聚合状态发生**跃迁**时才下推给 transport，避免刷爆 BLE。可选 `debounceMs` 合并抖动。

## 设备显示什么——低频原则

与上面的去重/防抖一脉相承：**设备屏上只显示"状态跃迁时即定、之后稳定不变"或"慢速变化"的信息**，
不显示随每次工具调用而变的细节（当前工具名、步数、跳秒计时器）。否则每个 `PreToolUse`/`PostToolUse`
都要推一次 BLE、屏幕还得按秒重绘，既费电又抵消了去重的意义，也不符合"氛围摆件"的定位。

HUD 右侧面板据此设计：上方状态字头（图标 + 状态名），下方 **5H LIMIT / WEEKLY 用量血条**
——用量是宿主级慢变量，daemon 直接读取本机 CodexBar 已落盘的 Claude history（`history/claude.json`），不重复发起网络查询。
布局唯一真源在 `tools/preview/layout.js`，固件 `renderHud()` 镜像之。

> 待办：① `WAITING` 时把右侧临时翻成"在等什么权限/命令"；② 血条上的 reserve（储备）标记。

## 动画与图层机制（设计中，未实现）

低频原则约束的是**线协议**：BLE 仍只在状态跃迁时下推，daemon 与协议一律不变。动画是
**设备本地**的事——设备收到的是一个*状态*，然后按该状态本地定义的动画自行播放。于是
「线低频」与「屏会动」并不矛盾：帧时钟只存在于设备端，且只在某状态确有动画时才走。
**不新增线协议、不改 daemon。**（这条"线只传状态、动画设备本地"的取舍见
[ADR-0003](../80-decisions/0003-transition-only-wire-device-local-anim.md)。）

活跃度基调（已定）：**活跃态动、空闲态休息**。

| 状态 | 主角层帧 | 节拍 | 说明 |
|---|---|---|---|
| `RUNNING` | 2 帧（专注 / 眨眼）+ 图标闪电闪烁 | ~2–3 fps | 干活的小抖动 |
| `WAITING` | 2 帧（圆嘴 / 张嘴）+ `?` 上下跳 | ~2–3 fps | 「等你」的呼唤感 |
| `IDLE` | 2 帧（闭眼 / 微笑呼吸） | ~0.3 fps（每 3–4s 一次） | 极慢呼吸 / 眨眼 |
| `OFFLINE` | 1 帧（X 眼） | 静止 | 不起时钟、零刷新 |

复用 `tools/preview/sprites.js` 里已有的 `*_ALT` 帧，只是把「每状态一张备用帧」推广成
「每状态一串帧 + 一个节拍」。

**状态 → 动画描述符（机制核心）。** 每个状态登记一条描述符：

```
{ frames:[…], iconFrames:[…], periodMs, loop: loop|once|pingpong, reactions?:{ onEnter:[…], durationMs } }
```

- `frames` 长度为 1 即静止（等同今天的单图行为）。
- `periodMs` 是帧推进间隔；有最小值下限（fps 上限），见 [`25-hardware`](../25-hardware/README.md) 动画刷新预算。
- `reactions.onEnter` 是**进入某状态时播一次**的一次性动作（如 RUNNING→IDLE 的轻轻一跳、
  →WAITING 的惊讶）——为「人物会反应」预留的表达位，当前可空。

**图层模型。** 屏面分三层，都吃同一个 `(state, frame)` 时钟：

- **背景 / 围栏层** — 静态圆角框。
- **主角层** — 会动的角色。今天是占位宠物精灵；未来**换成人物形象**就是同一个槽位换一套更
  丰富的帧 / 描述符，机制不变。抽象成 `renderProtagonist(state, frame)`。
- **状态图标层** — 右侧 bolt / moon / ? / X，可在同一时钟上动。

这样「未来人物也会跟着一起反应」落在同一套机制上：人物通过 (a) 它自己更丰富的每状态循环帧、
(b) 可选的 `onEnter` 一次性反应来表达，两者都吃同一个状态机 + 帧时钟。

**帧时钟落在固件**（`loop()`）：

- 维护 `g_frame` 与当前状态的 `periodMs`；`frames>1` 时每个节拍推进 `g_frame` 并置 `g_dirty`，
  `frames==1`（如 OFFLINE）则不起周期重绘，行为与今天一致。
- 状态切换时 `g_frame` 归零、重算节拍、（可选）触发 `onEnter` 反应。
- 传感器驱动的重绘照旧，只是按当前帧渲染。
- 刷新预算护栏：fps 设上限、动画仅在 `g_connected` 时走、IDLE 极慢、OFFLINE 零刷新——
  详见 [`25-hardware`](../25-hardware/README.md)（反射屏全缓冲整屏刷新，无局部刷新）。

**真源与预览。** 状态→动画描述符表与布局一样是跨端契约：建议落在 `tools/preview/`（扩展
`sprites.js` 或新增 `anim.js`），`layout.js` 的 `drawSprite` / `drawStateIcon` 按 `(state, frame)`
读取，固件镜像同一张表（同 `layout.js` ↔ 固件 的同步纪律）。`render.js` 已支持 `--frame`，
可扩展为按状态导出整串帧 / 动图，便于不烧录就迭代。

> 状态：本节为**设计**，尚未落地。落地涉及 `tools/preview/`（描述符表 + 预览）、`firmware/`
> （帧时钟），mock 终端宠物可选地接同一描述符做简单动画。线协议与 daemon 不动。
