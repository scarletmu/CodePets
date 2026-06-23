# 70 · 排障

daemon 运行期的常见故障与处理。日常运行命令见 [`60-operations`](../60-operations/README.md)；
**硬件 / 烧录相关的坑**（串口全空、上电全白屏、NimBLE 2.x API、BLE 沙箱误报）集中在
[`25-hardware`](../25-hardware/README.md)。

## daemon / BLE 运行期

- `service:status` 里 `health` 失败：先看 `daemon.err.log`；再确认 41973 端口没有被别的进程占用。
- 日志显示回退到 `mock`：通常是 `@abandonware/noble` 未安装或构建失败，在 `daemon/` 重新 `npm install`。
- 一直停在“开始扫描”：确认 ESP32 已上电、固件在广播 `claudePets`，以及 `CLAUDE_PETS_DEVICE` 没写错。
- macOS 首次弹 Bluetooth 权限：允许当前终端/Node 访问蓝牙；拒绝后需到系统设置里重新授权。
- 想临时前台调试：先 `npm run service:uninstall`，再用 `CLAUDE_PETS_TRANSPORT=ble npm run dev`。

## 一直停在 RUNNING 不回 IDLE（孤儿会话）

daemon 按多会话聚合，`deriveState` 只要有任一会话是 RUNNING 就整体 RUNNING。某个会话发了
RUNNING 却没发 `Stop`/`SessionEnd`（例如手动 `curl` 测试、或 Claude 异常退出），就会变成孤儿会话
把整体钉死，要等 `activeTtlMs`（默认 10 分钟）TTL 兜底才清。手动清掉指定会话：

```bash
curl -s -XPOST localhost:41973/state -d '{"state":"OFFLINE","sessionId":"<那个会话ID>"}'
```

`/health` 的 `sessions` 字段可看当前 active/running/waiting/idle 计数来定位孤儿。
