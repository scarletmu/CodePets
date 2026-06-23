# 60 · 运行手册

daemon 装好、配好之后的**日常运行**：macOS `launchd` 托管、管理命令、状态检查。
安装前的配置与插件安装见 [`50-deployment`](../50-deployment/README.md)，故障定位见
[`70-troubleshooting`](../70-troubleshooting/README.md)，架构见 [`20-architecture`](../20-architecture/README.md)。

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
并直接运行 `node dist/index.js`。默认环境变量为 `CLAUDE_PETS_TRANSPORT=ble`（其余可覆盖的变量见
[`50-deployment`](../50-deployment/README.md) 配置）。

> 接收端（daemon）装好后，发送端（Claude Code 插件）的安装见 [`50-deployment`](../50-deployment/README.md)。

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

安装时可用环境变量覆盖默认值（脚本写进 plist），例如：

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

## 出问题了？

常见故障（health 失败、回退 mock、一直扫描、Bluetooth 权限、卡 RUNNING 等）的定位与处理见
[`70-troubleshooting`](../70-troubleshooting/README.md)。
