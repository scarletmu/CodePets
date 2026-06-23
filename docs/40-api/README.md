# claudePets — 协议契约

两段接口：**hook → daemon 的状态投递协议**，以及 **daemon → ESP32 的 BLE GATT 契约**。
任何一方改动都必须同步本文件。

## 1. 状态枚举

整条链路只流转这几个高层状态。BLE 上用 1 字节编码。

| 名称 | 字节值 | 含义 |
|---|---|---|
| `IDLE` | `0x00` | 空闲，等待下一条用户输入 |
| `RUNNING` | `0x01` | 正在处理 / 跑工具 |
| `WAITING` | `0x02` | 等待权限确认或用户回应 |
| `OFFLINE` | `0xFF` | 无活跃会话 / daemon 退出，设备可休眠 |

## 2. hook → daemon（HTTP）

- 方法/路径：`POST /state`
- Host：`http://127.0.0.1:41973`（见 [`50-deployment`](../50-deployment/README.md) 配置）
- Body：JSON

```json
{
  "state": "RUNNING",
  "event": "PreToolUse",
  "sessionId": "abc123",
  "toolName": "Bash",
  "ts": 1718409600000
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `state` | 是 | 上表名称之一 |
| `event` | 否 | 原始 hook 事件名，便于调试 |
| `sessionId` | 否 | Claude 会话 id；daemon 用它按会话聚合状态，缺省时归入默认会话 |
| `toolName` | 否 | RUNNING 时正在跑的工具名，可驱动更细的动画 |
| `ts` | 否 | 毫秒时间戳 |

- 响应：`200 {"ok":true}`。
- **错误处理**：hook 端对任何失败（daemon 未启动、超时）一律静默忽略，**绝不阻塞 Claude**。
  hook 进程必须以 0 退出码快速结束。

健康检查：`GET /health` → `200 {"ok":true,"state":"<聚合状态>","sessions":{"active":0,"waiting":0,"running":0,"idle":0},"transport":"mock","usage":null}`。

## 3. daemon → ESP32（BLE GATT）

daemon 作为 **central**，ESP32 作为 **peripheral**，广播以下服务。
UUID 为本项目固定采用的合法 128-bit 值，daemon 与固件两端硬编码一致：

```
Service UUID:                6b9a0001-7e4c-4a5b-9c2d-1f3e5a7c9b00
State Characteristic UUID:   6b9a0002-7e4c-4a5b-9c2d-1f3e5a7c9b00
```

- **State Characteristic**
  - 属性：`Write`（daemon 主动写）+ `Notify`（设备可回报，预留）。
  - 值：兼容旧版的状态帧；byte 0 始终是上表"字节值"。
  - 写入时机：状态**跃迁**时写；CodexBar Claude usage 快照变化时也会补发当前状态帧。
  - **动画节拍不上线**：线协议只传*状态*，不传帧。设备收到状态后按本地动画描述符自行播放
    （帧时钟在固件，见 [`30-design`](../30-design/README.md) 动画与图层机制）；BLE 维持「仅跃迁时下推」的低频特性。
- 设备名广播：`claudePets`（ble transport 默认按此名过滤；可用 `CLAUDE_PETS_DEVICE` 覆盖）。

### 状态帧格式

设备必须同时兼容旧版 1 字节帧和带 payload 的新版帧：

```
byte 0      : state (0x00/0x01/0x02/0xFF)
byte 1      : payload 长度 N（可省略；省略时表示没有 payload）
byte 2..N+1 : payload
```

当前 payload 只有 usage v1，来自本机 CodexBar 已落盘的 Claude history：
`~/Library/Application Support/com.steipete.codexbar/history/claude.json`，daemon 不自行发起网络查询。
为控制 BLE 写入大小，payload 是固定二进制格式，不是 JSON：

```
payload byte 0 : type = 0x01 (usage v1)
payload byte 1 : flags, bit0=5H LIMIT 有效, bit1=WEEKLY 有效
payload byte 2 : 5H LIMIT usedPercent (0..100, 0xFF=unknown)
payload byte 3 : WEEKLY usedPercent   (0..100, 0xFF=unknown)
payload byte 4 : 5H LIMIT reset 剩余分钟，uint16 little-endian low byte
payload byte 5 : 5H LIMIT reset 剩余分钟，uint16 little-endian high byte
payload byte 6 : WEEKLY reset 剩余分钟，uint16 little-endian low byte
payload byte 7 : WEEKLY reset 剩余分钟，uint16 little-endian high byte
```

`reset` 的 `0xFFFF` 表示未知。屏幕标签由固件固定渲染为 `5H LIMIT` 和 `WEEKLY`，不使用 CodexBar Claude history
里的窗口名；其中 5 小时窗口的内部 `name` 可能仍是 `session`。

## 4. 兼容性约定

- 新增状态值往枚举尾部追加，**不复用旧字节值**。
- 字节值是 daemon 与固件的硬契约，改动需同时改三处：本文件、`daemon/src/transports/ble.ts`、`firmware/claudePets.ino`。
