# 50 · 部署与配置

把这套东西**装起来、配起来**：环境变量、Claude Code 插件安装、固件烧录入口。
装好之后的日常运行、托管与健康检查见 [`60-operations`](../60-operations/README.md)。

## 配置（环境变量）

下表是配置的**单一真源**；其他文档只引用本表。安装 launchd 服务时可用环境变量覆盖默认值，
脚本会把当前值写进 plist（见 [`60-operations`](../60-operations/README.md)）。

| 变量 | 默认 | 说明 |
|---|---|---|
| `CLAUDE_PETS_PORT` | `41973` | daemon HTTP 监听端口，hook 与 daemon 必须一致 |
| `CLAUDE_PETS_HOST` | `127.0.0.1` | 监听地址 |
| `CLAUDE_PETS_TRANSPORT` | `mock` | `mock` 或 `ble`；**launchd 安装脚本默认置为 `ble`**，前台 `npm run dev` 默认仍是 `mock` |
| `CLAUDE_PETS_DEVICE` | `claudePets` | ble 模式下要连接的设备名/地址过滤 |
| `CLAUDE_PETS_DEBOUNCE_MS` | `120` | 聚合状态跃迁防抖窗口 |
| `CLAUDE_PETS_ACTIVE_TTL_MS` | `600000` | `RUNNING`/`WAITING` 会话无更新过期时间 |
| `CLAUDE_PETS_IDLE_TTL_MS` | `3600000` | `IDLE` 会话无更新过期时间 |
| `CLAUDE_PETS_CLAUDE_HISTORY` | `~/Library/Application Support/com.steipete.codexbar/history/claude.json` | CodexBar 的 Claude usage history 路径 |
| `CLAUDE_PETS_USAGE_POLL_MS` | `60000` | 本地 usage 快照轮询周期；只读文件，不访问网络 |

## Claude Code 插件安装

daemon 是接收端，插件是发送端：插件用 hook 感知 Claude Code 状态并 POST 给 daemon。
仓库根带本地 marketplace 清单 `.claude-plugin/marketplace.json`（marketplace 名 `codepets`，
插件名 `claude-pets`，source 指向 `./plugin`）。在 Claude Code 里持久安装：

```
/plugin marketplace add /Users/wang/Documents/Dev/scm/CodePets
/plugin install claude-pets@codepets
/reload-plugins        # 或重启 Claude Code
```

安装后插件落在 `~/.claude/plugins/cache/codepets/claude-pets/<version>/`，注册进
`~/.claude/plugins/installed_plugins.json`。7 个 hook（SessionStart / UserPromptSubmit /
PreToolUse / PostToolUse / Notification / Stop / SessionEnd）会调用
`${CLAUDE_PLUGIN_ROOT}/hooks/emit-state.js`，fail-silent，daemon 没起也不阻塞 Claude。

验证端到端：让 Claude 跑个工具，`/health` 应显示对应会话翻转。

```bash
curl -s localhost:41973/health   # 干活时 RUNNING、停下时 IDLE、等批准时 WAITING
```

开发期临时跑（仅当前会话）：`claude --plugin-dir ./plugin`。

## 固件烧录

设备端固件（编译、烧录、FQBN、RTC 时间注入）集中在 [`25-hardware`](../25-hardware/README.md)
「工具链与烧录」一节——板级细节随板子走，不在通用部署里展开。

## daemon 部署形态

| 形态 | 适用 | 入口 |
|---|---|---|
| 前台运行 | 开发调试 | `cd daemon && npm run dev`（或 `npm run build && npm start`） |
| launchd 托管 | 真机日常 | `cd daemon && npm run service:install`（macOS 用户级 LaunchAgent） |

托管的首次安装、管理命令、日志路径见 [`60-operations`](../60-operations/README.md)。
