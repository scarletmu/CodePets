# claudePets 文档

工程文档按**两位数字前缀**编号组织，便于人和 AI Agent 稳定导航、便于追加业务功能时有明确落位。

## 文档地图

| 目录 | 内容 | 读者 |
|---|---|---|
| [`00-overview`](00-overview/README.md) | 总览、组成、目录结构、当前阶段 | 所有人，**从这里开始** |
| [`20-architecture`](20-architecture/README.md) | 数据流、三段式分层、状态机、语言选型 | 想理解系统怎么搭的 |
| [`25-hardware`](25-hardware/README.md) | 参考板 / 屏 / 引脚 / 传感器 / 工具链 / 烧录 / 显示层（设备专属） | 摸硬件、烧固件、换板子 |
| [`30-design`](30-design/README.md) | 状态去重防抖、低频原则、动画与图层机制 | 改 daemon 逻辑 / 做动画 / 加业务功能 |
| [`40-api`](40-api/README.md) | 状态枚举 + HTTP 投递 + BLE GATT + payload 格式（**线契约单一真源**） | 改协议、对接两端 |
| [`50-deployment`](50-deployment/README.md) | 配置（env）、插件安装、烧录入口、部署形态 | 装起来、配起来 |
| [`60-operations`](60-operations/README.md) | launchd 托管、管理命令、健康检查 | 日常运行 daemon |
| [`70-troubleshooting`](70-troubleshooting/README.md) | 常见故障定位与处理 | 出问题了 |
| [`80-decisions`](80-decisions/README.md) | 架构决策记录（ADR） | 想知道"为什么这么选" |
| [`90-appendix`](90-appendix/README.md) | 术语、历史包袱、外部参考 | 查词 / 溯源 |

## 文档治理规则

为保证追加业务功能时文档不退化，约定如下：

1. **编号约定**：顶层目录用两位数字前缀，主区段 `00/20/25/30/…/90`。需要在两个区段间插入新区段
   时用 `15-*`、`35-*` 这类中间号。每个顶层目录必须有 `README.md`。目录 / 文件用 `kebab-case`。
2. **新业务功能往哪写**：
   - 影响数据流 / 分层 → [`20-architecture`](20-architecture/README.md)
   - 模块设计 / 状态机 / 动画 / 错误模型 → [`30-design`](30-design/README.md)（可新增子文档 `30-design/<feature>.md`）
   - 改请求/响应/事件/字节契约 → [`40-api`](40-api/README.md)
   - 新增 env / 配置 / 安装步骤 → [`50-deployment`](50-deployment/README.md)
   - 新增运行 / 监控 / 故障处理 → [`60-operations`](60-operations/README.md) / [`70-troubleshooting`](70-troubleshooting/README.md)
   - 有真实取舍的架构决策 → 在 [`80-decisions`](80-decisions/README.md) 加一篇 ADR（`NNNN-标题.md`）
3. **线协议是跨进程契约**：改状态名 / 字节值 / UUID 必须**同步三处**——
   [`40-api`](40-api/README.md)、`daemon/src/config.ts`(及 `transports/ble.ts`)、`firmware/claudePets.ino`。
4. **布局 / 动画描述符是跨端契约**：`tools/preview/` 与固件两端镜像同一张表（见 [`30-design`](30-design/README.md)）。
5. **改代码就改文档**：行为 / 契约 / 配置变化时，同一次改动里更新对应文档；没有合适落位时先在
   本表里加区段，别新建零散顶层文件。
