# 90 · 附录

非主线、但值得集中存放的材料：术语、历史包袱、外部参考。

## 术语

| 术语 | 含义 |
|---|---|
| 高层状态 | 整条链路只流转的四个状态：`IDLE` / `RUNNING` / `WAITING` / `OFFLINE`（字节编码见 [`40-api`](../40-api/README.md)） |
| transport | daemon 把状态送达设备的可插拔后端：`mock`（终端）/ `ble`（ESP32） |
| central / peripheral | BLE 角色：daemon 是 central（主动连/写），ESP32 是 peripheral（广播 `claudePets`） |
| 会话聚合 | daemon 按 `sessionId` 维护各会话状态，再 `deriveState` 派生单一设备状态 |
| 孤儿会话 | 发了 RUNNING 却没发 `Stop`/`SessionEnd` 的会话，会把整体钉死直到 TTL 兜底（见 [`70-troubleshooting`](../70-troubleshooting/README.md)） |
| 低频原则 | 屏上只显示"跃迁即定 / 慢变化"的信息，不显示每次工具调用的细节（见 [`30-design`](../30-design/README.md)） |
| HUD | 设备屏布局：左主角区 + 右状态字头 / 用量血条；真源在 `tools/preview/layout.js` |
| usage v1 | BLE 状态帧里携带的用量 payload（5H LIMIT / WEEKLY），来自本机 CodexBar history |

## 历史包袱

- **SSD1306 → ST7305 误判**：早期固件/文档曾假设 I2C 的 SSD1306 OLED（128×64），与真实硬件
  毫无关系（症状：上电屏幕全白）。真实是 SPI 的 **ST7305 反射屏**（300×400，经 U8g2 驱动），
  已移植并真机验证。细节见 [`25-hardware`](../25-hardware/README.md)。

## 外部参考

| 资源 | 链接 |
|---|---|
| 参考板产品页 | `waveshare.com/esp32-s3-rlcd-4.2.htm` |
| 官方示例仓库 | `github.com/waveshareteam/ESP32-S3-RLCD-4.2` |
| 原理图 PDF | `files.waveshare.com/wiki/ESP32-S3-RLCD-4.2/ESP32-S3-RLCD-4.2-schematic.pdf` |
| arduino-esp32 板支持 | `espressif.github.io/arduino-esp32/package_esp32_index.json` |
