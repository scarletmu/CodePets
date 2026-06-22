/*
 * claudePets ESP32 固件（NimBLE peripheral）
 *
 * 角色：BLE 外设，广播名 "claudePets"，暴露一个 State 特征。
 * daemon 作为 central 连接并写入单字节状态（见 docs/PROTOCOL.md）：
 *   0x00 IDLE / 0x01 RUNNING / 0x02 WAITING / 0xFF OFFLINE
 *
 * 收到状态后：
 *   - 反射屏(ST7305, SPI, 300x400) 显示对应表情
 *
 * 目标板：Waveshare ESP32-S3-RLCD-4.2（引脚/工具链/烧录见 docs/HARDWARE.md）。
 *
 * 依赖库（Arduino 库管理器安装）：
 *   - NimBLE-Arduino（2.x）
 *   - U8g2
 * 屏驱动 ST7305_U8g2.{h,cpp} 随固件一同编译（来自 Waveshare 官方示例）。
 *
 * 开发板：ESP32S3 Dev Module / FQBN esp32:esp32:esp32s3:USBMode=hwcdc,CDCOnBoot=cdc
 */

#include <NimBLEDevice.h>
#include "ST7305_U8g2.h"

// ---- 协议契约：须与 docs/PROTOCOL.md / daemon config.js 一致 ----
static const char* SERVICE_UUID    = "6b9a0001-7e4c-4a5b-9c2d-1f3e5a7c9b00";
static const char* STATE_CHAR_UUID = "6b9a0002-7e4c-4a5b-9c2d-1f3e5a7c9b00";
static const char* DEVICE_NAME     = "claudePets";

enum PetState : uint8_t {
  ST_IDLE    = 0x00,
  ST_RUNNING = 0x01,
  ST_WAITING = 0x02,
  ST_OFFLINE = 0xFF,
};

// ---- 反射屏 ST7305（SPI 引脚见 docs/HARDWARE.md / RLCD 丝印）----
#define RLCD_SCK_PIN  11
#define RLCD_MOSI_PIN 12
#define RLCD_DC_PIN   5
#define RLCD_CS_PIN   40
#define RLCD_RST_PIN  41

// R1 旋转后逻辑分辨率（横屏）
#define LCD_W 400
#define LCD_H 300

ST7305_U8g2 lcd(RLCD_SCK_PIN, RLCD_MOSI_PIN, RLCD_DC_PIN, RLCD_CS_PIN, RLCD_RST_PIN);
U8G2* u8g2 = nullptr;

volatile uint8_t g_state = ST_IDLE;
volatile bool g_dirty = true;

// 在 y 基线处水平居中绘制一行
static void drawCentered(const char* s, int y) {
  int w = u8g2->getStrWidth(s);
  int x = (LCD_W - w) / 2;
  if (x < 0) x = 0;
  u8g2->drawStr(x, y, s);
}

void renderFace(uint8_t st) {
  if (!u8g2) return;
  const char* label;
  const char* face;
  switch (st) {
    case ST_RUNNING: label = "RUNNING"; face = ">_<"; break;
    case ST_WAITING: label = "WAITING"; face = "O_O ?"; break;
    case ST_OFFLINE: label = "OFFLINE"; face = "x_x"; break;
    case ST_IDLE:
    default:         label = "IDLE";    face = "-_- z"; break;
  }
  u8g2->clearBuffer();
  u8g2->setDrawColor(1);
  u8g2->drawFrame(6, 6, LCD_W - 12, LCD_H - 12);
  u8g2->setFont(u8g2_font_fub35_tr);   // 表情，大号
  drawCentered(face, 150);
  u8g2->setFont(u8g2_font_fub20_tr);   // 状态名
  drawCentered(label, 230);
  u8g2->sendBuffer();
}

void applyState(uint8_t st) {
  g_state = st;
  g_dirty = true;
}

// ---- BLE 写回调 ----
class StateCallbacks : public NimBLECharacteristicCallbacks {
  // NimBLE 2.x：onWrite 签名新增 NimBLEConnInfo& 参数
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo& connInfo) override {
    NimBLEAttValue v = c->getValue();
    if (v.size() >= 1) {
      applyState((uint8_t)v[0]); // 第一版只读 byte 0；TLV 扩展见 PROTOCOL.md §3
    }
  }
};

void setup() {
  Serial.begin(115200);
  delay(300);

  lcd.begin(0, U8G2_R1);          // 全缓冲，R1 旋转 → 400x300 横屏
  u8g2 = lcd.getU8g2();
  applyState(ST_IDLE);

  NimBLEDevice::init(DEVICE_NAME);
  NimBLEServer* server = NimBLEDevice::createServer();
  NimBLEService* svc = server->createService(SERVICE_UUID);
  NimBLECharacteristic* stateChar = svc->createCharacteristic(
    STATE_CHAR_UUID,
    NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::NOTIFY
  );
  stateChar->setCallbacks(new StateCallbacks());
  uint8_t initState = g_state;            // 拷出 volatile，避免传 volatile 指针（NimBLE 2.x setValue 要 const uint8_t*）
  stateChar->setValue(&initState, 1);
  svc->start();

  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  adv->addServiceUUID(SERVICE_UUID);
  adv->setName(DEVICE_NAME);
  adv->start();
  Serial.println("claudePets advertising…");
}

void loop() {
  if (g_dirty) {
    g_dirty = false;
    uint8_t st = g_state;
    renderFace(st);
    Serial.printf("state -> 0x%02X\n", st);
  }
  delay(20);
}
