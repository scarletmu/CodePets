# claudePets — 运行手册

本文记录 daemon 的日常运行、macOS `launchd` 托管、状态检查和排障。架构设计见
[`ARCHITECTURE.md`](ARCHITECTURE.md)，硬件与烧录见 [`HARDWARE.md`](HARDWARE.md)。

## 运行模式

| 模式 | 命令 | 用途 |
|---|---|---|
| mock 前台 | `cd daemon && npm run dev` | 无硬件开发，终端渲染状态 |
| BLE 前台 | `cd daemon && CLAUDE_PETS_TRANSPORT=ble npm run dev` | 真机调试，日志直接看终端 |
| BLE 托管 | `cd daemon && npm run service:install` | 日常使用，交给当前用户的 `launchd` |

## 首次安装

1. 安装依赖并确认 `@abandonware/noble` 构建成功：

   ```bash
   cd daemon
   npm install
   ```

2. 安装并启动用户级 LaunchAgent：

   ```bash
   npm run service:install
   ```

安装脚本会执行 `npm run build`，生成 `~/Library/LaunchAgents/com.claudepets.daemon.plist`，
并直接运行 `node dist/index.js`。默认环境变量为 `CLAUDE_PETS_TRANSPORT=ble`。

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

## 管理命令

```bash
cd daemon
npm run service:status     # launchd 状态 + daemon /health
npm run service:install    # 重新编译、更新 plist、重启服务
npm run service:uninstall  # 停止服务并删除 plist
```

常用路径：

| 项 | 路径 |
|---|---|
| LaunchAgent | `~/Library/LaunchAgents/com.claudepets.daemon.plist` |
| 标准输出日志 | `~/Library/Logs/claudePets/daemon.out.log` |
| 错误日志 | `~/Library/Logs/claudePets/daemon.err.log` |

## 配置

安装时可以用环境变量覆盖默认值；脚本会把当前值写进 plist。

| 变量 | 默认 | 说明 |
|---|---|---|
| `CLAUDE_PETS_HOST` | `127.0.0.1` | daemon HTTP 监听地址 |
| `CLAUDE_PETS_PORT` | `41973` | daemon HTTP 端口，hook 必须一致 |
| `CLAUDE_PETS_TRANSPORT` | `ble` | launchd 安装默认用 BLE；前台运行默认仍是 `mock` |
| `CLAUDE_PETS_DEVICE` | `claudePets` | BLE 设备名过滤 |
| `CLAUDE_PETS_DEBOUNCE_MS` | `120` | 状态跃迁防抖窗口 |
| `CLAUDE_PETS_CLAUDE_HISTORY` | `~/Library/Application Support/com.steipete.codexbar/history/claude.json` | CodexBar 的 Claude usage history 路径 |
| `CLAUDE_PETS_USAGE_POLL_MS` | `60000` | 本地 usage 快照轮询周期；只读文件，不访问网络 |

示例：

```bash
cd daemon
CLAUDE_PETS_DEVICE=claudePets CLAUDE_PETS_PORT=41973 npm run service:install
```

## 健康检查

查看托管状态：

```bash
cd daemon
npm run service:status
```

期望看到：

```text
launchd: loaded
state = running
health: {"ok":true,"state":"IDLE","transport":"ble"}
```

查看 BLE 连接日志：

```bash
tail -n 80 ~/Library/Logs/claudePets/daemon.out.log
```

正常启动会出现：

```text
[daemon] 监听 http://127.0.0.1:41973  transport=ble
[ble] 适配器就绪，开始扫描…
[ble] 发现设备：claudePets，连接中…
[ble] 已连接，State 特征就绪
```

手动投递状态：

```bash
curl -s -XPOST http://127.0.0.1:41973/state -d '{"state":"RUNNING","toolName":"manual"}'
curl -s -XPOST http://127.0.0.1:41973/state -d '{"state":"WAITING"}'
curl -s -XPOST http://127.0.0.1:41973/state -d '{"state":"IDLE"}'
```

## 更新代码后

daemon 源码或依赖变化后，直接重新安装服务：

```bash
cd daemon
npm run service:install
```

它会重新编译 `dist/`、覆盖 plist，并 `kickstart` 当前服务。插件或固件变化不需要重装 LaunchAgent，
除非 daemon 的环境变量或运行路径也变了。

## 排障

- `service:status` 里 `health` 失败：先看 `daemon.err.log`；再确认 41973 端口没有被别的进程占用。
- 日志显示回退到 `mock`：通常是 `@abandonware/noble` 未安装或构建失败，在 `daemon/` 重新 `npm install`。
- 一直停在“开始扫描”：确认 ESP32 已上电、固件在广播 `claudePets`，以及 `CLAUDE_PETS_DEVICE` 没写错。
- macOS 首次弹 Bluetooth 权限：允许当前终端/Node 访问蓝牙；拒绝后需到系统设置里重新授权。
- 想临时前台调试：先 `npm run service:uninstall`，再用 `CLAUDE_PETS_TRANSPORT=ble npm run dev`。
- **一直停在 RUNNING 不回 IDLE**：daemon 按多会话聚合，`deriveState` 只要有任一会话是
  RUNNING 就整体 RUNNING。某个会话发了 RUNNING 却没发 `Stop`/`SessionEnd`（例如手动
  `curl` 测试、或 Claude 异常退出），就会变成孤儿会话把整体钉死，要等 `activeTtlMs`（默认
  10 分钟）TTL 兜底才清。手动清掉指定会话：
  ```bash
  curl -s -XPOST localhost:41973/state -d '{"state":"OFFLINE","sessionId":"<那个会话ID>"}'
  ```
  `/health` 的 `sessions` 字段可看当前 active/running/waiting/idle 计数来定位孤儿。
