# 00 · 总览

claudePets 是一个会随 Claude Code 工作状态做出反应的实体"宠物"（ESP32 + 一块屏）。Claude 在
**空闲 / 运行中 / 等待确认**之间切换时，通过 Claude Code 的 hook 感知状态，经本地桥接守护进程
（daemon），通过 **BLE** 推送给 **ESP32** 硬件，在屏上渲染对应表情。设备契约与具体型号无关——
板子/屏/引脚都集中在 [`25-hardware`](../25-hardware/README.md)。

```
Claude Code ──hooks──▶ emit-state.js ──HTTP:41973──▶ daemon ──▶ transport ──▶ 宠物
                                                     (状态机)    ├─ mock: 终端渲染
                                                                 └─ ble:  ESP32(屏幕)
```

三段式动机与分层见 [`20-architecture`](../20-architecture/README.md)。本节是阅读入口，文档地图见
[`docs/README.md`](../README.md)。

## 组成

| 目录 | 说明 |
|---|---|
| `plugin/` | Claude Code 插件：注册 hook，把事件派生成高层状态并 POST 给 daemon（纯 JS，零依赖） |
| `daemon/` | Node 常驻进程（**TypeScript**）：收状态、去重防抖、经 transport 推送（`mock` / `ble`） |
| `firmware/` | ESP32 Arduino 固件（NimBLE peripheral，屏上渲染表情；板级细节见 [`25-hardware`](../25-hardware/README.md)） |

## 目录结构

```
claudePets/
├── docs/                    # 工程文档（编号化，见 docs/README.md 导航）
│   ├── 00-overview/         # 总览 / 阅读入口（本文件）
│   ├── 20-architecture/     # 数据流与系统分层
│   ├── 25-hardware/         # 参考板 / 屏 / 引脚 / 工具链 / 烧录（设备专属）
│   ├── 30-design/           # 状态机 / 低频原则 / 动画与图层机制
│   ├── 40-api/              # 状态事件协议 + BLE GATT 契约（线契约单一真源）
│   ├── 50-deployment/       # 配置（env）/ 插件安装 / 部署
│   ├── 60-operations/       # daemon 运行托管 / launchd / 日志
│   ├── 70-troubleshooting/  # 排障 / 常见故障
│   ├── 80-decisions/        # 架构决策记录（ADR）
│   └── 90-appendix/         # 术语 / 历史包袱 / 参考链接
├── plugin/                  # Claude Code 插件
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

## 当前阶段

**plugin → daemon → mock 终端宠物** 整条链路已跑通并验证状态映射。硬件已到（ESP32-S3 参考板）：
固件烧录、BLE 广播/GATT/状态字节接收、daemon `ble` transport（`@abandonware/noble`）以及
**ST7305 屏幕渲染**均**真机验证通过**；`plugin → daemon → noble BLE → ESP32 → ST7305` 端到端链路已确认生效。
早期固件曾误按 I2C SSD1306 OLED 写，
实际是 SPI **ST7305** 反射屏（300×400，经 U8g2 驱动），已移植并工作。板级细节与联调状态见 [`25-hardware`](../25-hardware/README.md)。

HUD 右侧面板已从早期的"状态徽标列"改为"状态字头 + 5H LIMIT/WEEKLY 用量血条"；usage 已接入本机
CodexBar Claude history，经 BLE 紧凑 payload 下发，避免 claudePets 侧重复查询网络。
