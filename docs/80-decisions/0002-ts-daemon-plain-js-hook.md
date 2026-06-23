# ADR-0002: daemon 用 TypeScript，hook 用纯 JS

## Status

Accepted

## Context

[ADR-0001](0001-three-stage-bridge.md) 把链路拆成 hook 与常驻 daemon 两段独立代码。两段的运行
约束截然不同：

- **daemon** 是常驻进程，逻辑会长大：transport 是接口（`mock`/`ble` 多实现）、状态机、协议编码、
  会话聚合。有构建步骤不是问题。
- **hook（`emit-state.js`）** 在 Claude 的热路径上，每个事件都被拉起一次，随插件分发后必须
  **装即用**，不能依赖"先 build"或现场 `tsx`/`ts-node`。其逻辑仅一张事件→状态映射表。

## Decision

- **daemon → TypeScript**：用类型钉死 transport 接口与协议契约；`tsc` 编译到 `dist/` 跑产物，
  开发用 `tsx` 热跑。
- **hook → 纯手写 JS（刻意为之）**：零依赖、零构建、快。TS 在这里收益最低（逻辑就一张表）而
  成本最高（要 build / 运行时转译）。
- 协议作为**跨进程线协议**，状态名等少量字符串两端各自对齐即可（单一真源在 [`40-api`](../40-api/README.md)），
  不为消除这点重复而引入 monorepo 共享包。

## Consequences

- 两端各自最优：daemon 享类型安全，hook 享零摩擦分发。
- 代价是状态名等少量常量在两端**手工对齐**——刻意接受的重复，约束写进 [`40-api`](../40-api/README.md)
  「改协议需同步三处」。
- 没有共享类型包，跨端契约靠文档 + 测试守住，不靠编译器。

## Alternatives Considered

- **全 TS + 共享包（monorepo）**：能消除常量重复，但给热路径 hook 套上构建 / 转译负担，违背
  "装即用"，且为极少的共享常量引入工程复杂度，不划算。
- **全纯 JS**：daemon 逻辑会长大，失去类型钉契约的收益。

## Related Documents

- [`20-architecture`](../20-architecture/README.md) — 语言选型一节
- [ADR-0001](0001-three-stage-bridge.md) — 催生本决策的三段式拆分
