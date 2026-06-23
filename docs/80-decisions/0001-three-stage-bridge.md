# ADR-0001: 三段式桥接（hook → 常驻 daemon → 设备）

## Status

Accepted

## Context

Claude Code 的 hook 是**短命的子进程**：每次事件触发时被拉起、执行完即退出，且有超时限制。
而把状态送到 ESP32 需要一条 **BLE 长连接**（连接、保活、重连、写特征值）——这要求一个进程在
事件之间**持续存活**。短命的 hook 无法持有这样的连接。

同时，hook 在 Claude 的热路径上：它绝不能阻塞 Claude，也不该承载重逻辑或长依赖。

## Decision

把链路拆成三段，各司其职：

1. **plugin（hooks）** — 把原始 hook 事件 JSON 派生成一个高层状态，POST 给本地 daemon，立即退出，失败静默。
2. **bridge daemon（Node 常驻进程）** — 监听 localhost HTTP 收状态；内部状态机做去重 + 防抖；
   通过可插拔 transport（`mock`/`ble`）把状态送达设备；持有并维护 BLE 连接。
3. **设备** — transport 背后的渲染端（`mock` 终端 / `ble` ESP32）。

daemon 与 hook 之间用 `POST /state` 的 HTTP 约定（见 [`40-api`](../40-api/README.md)）。

## Consequences

- BLE 的连接 / 保活 / 重连有了稳定的归属（常驻 daemon），不受 hook 生命周期影响。
- hook 保持极薄、快、零依赖、fail-silent，永不阻塞 Claude。
- 引入一个需要被托管的常驻进程（macOS launchd，见 [`60-operations`](../60-operations/README.md)）。
- 多了一跳本地 HTTP，但都是 localhost，可忽略。

## Alternatives Considered

- **hook 直连 BLE**：被 hook 短命 + 超时否决——每次事件重连 BLE 不现实，也会阻塞 Claude。
- **hook 写文件 / 命名管道，由别的进程读**：仍需常驻读取进程，且不如 HTTP 通用、可健康检查。

## Related Documents

- [`20-architecture`](../20-architecture/README.md) — 三段式数据流全貌
- [`40-api`](../40-api/README.md) — hook → daemon 的 HTTP 契约
- [ADR-0002](0002-ts-daemon-plain-js-hook.md) — 由本拆分衍生的语言选型
