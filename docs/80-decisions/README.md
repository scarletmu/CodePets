# 80 · 架构决策记录（ADR）

记录有**真实取舍**的架构 / 兼容性 / 运维级决策。实现细节级的小决定不进 ADR。

命名：`NNNN-短标题.md`（四位序号递增）。每篇含：Status / Context / Decision / Consequences /
Alternatives Considered / Related Documents。Status 取值：Proposed / Accepted / Deprecated / Superseded。

| # | 决策 | 状态 |
|---|---|---|
| [0001](0001-three-stage-bridge.md) | 三段式桥接：hook → 常驻 daemon → 设备 | Accepted |
| [0002](0002-ts-daemon-plain-js-hook.md) | daemon 用 TypeScript，hook 用纯 JS | Accepted |
| [0003](0003-transition-only-wire-device-local-anim.md) | 线协议只传状态跃迁，动画放设备本地 | Accepted |
