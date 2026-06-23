# claudePets 🐾

一个会随 Claude Code 工作状态做出反应的实体"宠物"。

Claude 在 **空闲 / 运行中 / 等待确认** 之间切换时，通过 Claude Code 的 hook 感知状态，
经本地桥接守护进程（daemon），通过 **BLE** 推送给 **ESP32** 硬件，在屏上渲染对应表情。
设备契约与具体型号无关——板子/屏/引脚都在 [`docs/25-hardware`](docs/25-hardware/README.md)。

```
Claude Code ──hooks──▶ emit-state.js ──HTTP:41973──▶ daemon ──▶ transport ──▶ 宠物
                                                     (状态机)    ├─ mock: 终端渲染
                                                                 └─ ble:  ESP32(屏幕)
```

完整文档地图见 [`docs/`](docs/README.md)：架构 [`20-architecture`](docs/20-architecture/README.md)、
协议契约 [`40-api`](docs/40-api/README.md)、硬件/烧录 [`docs/25-hardware`](docs/25-hardware/README.md)、
日常运行 [`60-operations`](docs/60-operations/README.md)。

## 组成

| 目录 | 说明 |
|---|---|
| `plugin/` | Claude Code 插件：注册 hook，把事件派生成高层状态并 POST 给 daemon |
| `daemon/` | Node 常驻进程（**TypeScript**）：收状态、去重防抖、经 transport 推送（`mock` / `ble`） |
| `firmware/` | ESP32 Arduino 固件（NimBLE peripheral，屏上渲染表情；板级细节见 `docs/25-hardware`） |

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

   持久安装（走 Claude Code 插件系统，跨会话生效、可在 `/plugin` 里开关）。
   仓库根已带本地 marketplace 清单 `.claude-plugin/marketplace.json`，在 Claude Code 里执行：

   ```
   /plugin marketplace add /Users/wang/Documents/Dev/scm/CodePets
   /plugin install claude-pets@codepets
   ```

   安装后重启 Claude Code 生效。

   开发期临时跑（仅当前会话，退出即失效）：

   ```bash
   claude --plugin-dir ./plugin
   ```

   之后 Claude 干活/等确认/空闲时，daemon 会实时收到状态。

## 测试

```bash
cd daemon  && npm test    # 51 例：状态机/HTTP 层/mock 与 ble transport/config/usage 契约/类型守卫
cd plugin  && npm test    # 12 例：hook 事件→状态映射 + 子进程集成（含 daemon 离线故障安全）
```

均为零额外依赖：内置 `node:test`，daemon 经 `tsx` 加载 TS，plugin 为纯 JS 直跑。
`ble` transport 用注入的 fake noble 测试，无需真实硬件。

## 真机（切换到 BLE）

板子、屏、引脚、工具链与烧录命令都在 [`docs/25-hardware`](docs/25-hardware/README.md)（当前参考板：Waveshare ESP32-S3-RLCD-4.2）。概览：

1. 按 `docs/25-hardware` 装 arduino-cli + 板支持包 + 库，编译烧录 `firmware/`。
2. 在 `daemon/` 下 `npm install` 构建 `@abandonware/noble`。
3. 以 ble 模式启动 daemon：

   ```bash
   cd daemon && CLAUDE_PETS_TRANSPORT=ble npm run dev
   ```

## 日常运行（macOS launchd）

真机链路确认后，建议把 daemon 交给当前用户的 `launchd` 托管，而不是长期占一个终端窗口。

```bash
cd daemon
npm run service:install    # 安装/更新并立即启动
npm run service:status     # 查看 launchd 状态 + /health
npm run service:uninstall  # 停止并移除 LaunchAgent
```

安装细节与日志路径见 [`docs/60-operations`](docs/60-operations/README.md)，配置与插件安装见
[`docs/50-deployment`](docs/50-deployment/README.md)，排障见 [`docs/70-troubleshooting`](docs/70-troubleshooting/README.md)。

## 配置

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `CLAUDE_PETS_PORT` | `41973` | daemon HTTP 端口（hook 与 daemon 必须一致） |
| `CLAUDE_PETS_TRANSPORT` | `mock` | `mock` 或 `ble` |
| `CLAUDE_PETS_DEVICE` | `claudePets` | ble 模式下按设备名过滤 |
| `CLAUDE_PETS_DEBOUNCE_MS` | `120` | 状态跃迁防抖窗口 |
| `CLAUDE_PETS_ACTIVE_TTL_MS` | `600000` | `RUNNING`/`WAITING` 会话无更新过期时间 |
| `CLAUDE_PETS_IDLE_TTL_MS` | `3600000` | `IDLE` 会话无更新过期时间 |
| `CLAUDE_PETS_CLAUDE_HISTORY` | `~/Library/Application Support/com.steipete.codexbar/history/claude.json` | CodexBar 的 Claude usage history 路径 |
| `CLAUDE_PETS_USAGE_POLL_MS` | `60000` | 本地 usage 快照轮询周期；只读文件，不访问网络 |

## 状态

- [x] 架构 / 协议 / 运维文档
- [x] 插件 hook → daemon 投递（含单测 + 子进程集成测试）
- [x] daemon 状态机 + mock 终端宠物（全链路可验证，状态机 + HTTP 层含单测 `npm test`）
- [x] ESP32-S3 固件烧录 + BLE 广播/GATT/状态字节接收（真机已验证，见 `docs/25-hardware`）
- [x] 屏幕渲染（ST7305 反射屏，四状态表情真机随 BLE 正确切换）
- [x] daemon `ble` transport（`@abandonware/noble`）真机联调（`plugin → daemon → noble BLE → ESP32 → ST7305` 已验证）
- [x] ble transport 逻辑（已写，注入 fake noble 单测）
- [x] Claude usage：复用本机 CodexBar 的 Claude history，显示 `5H LIMIT` / `WEEKLY`
- [x] macOS 用户级 launchd 托管脚本（登录启动、崩溃重启、日志落盘）
