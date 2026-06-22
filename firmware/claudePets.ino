/*
 * claudePets ESP32 固件（NimBLE peripheral）
 *
 * 角色：BLE 外设，广播名 "claudePets"，暴露一个 State 特征。
 * daemon 作为 central 连接并写入单字节状态（见 docs/PROTOCOL.md）：
 *   0x00 IDLE / 0x01 RUNNING / 0x02 WAITING / 0xFF OFFLINE
 *
 * 收到状态后：
 *   - OLED(SSD1306, I2C) 显示对应表情/动画
 *   - 舵机(servo) 做对应动作
 *
 * ⚠️ 硬件未到，本固件尚未在真机验证；引脚/库为常见默认值，到货后按实物校准。
 *
 * 依赖库（Arduino 库管理器安装）：
 *   - NimBLE-Arduino
 *   - Adafruit SSD1306 + Adafruit GFX
 *   - ESP32Servo
 *
 * 开发板：ESP32 Dev Module
 */

#include <NimBLEDevice.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <ESP32Servo.h>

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

// ---- 引脚 / 外设（按实物调整）----
#define OLED_W 128
#define OLED_H 64
#define OLED_ADDR 0x3C
#define SERVO_PIN 13

Adafruit_SSD1306 display(OLED_W, OLED_H, &Wire, -1);
Servo petServo;

volatile uint8_t g_state = ST_IDLE;
volatile bool g_dirty = true;

void renderFace(uint8_t st) {
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(2);
  display.setCursor(0, 0);
  const char* label;
  const char* face;
  switch (st) {
    case ST_RUNNING: label = "RUNNING"; face = ">_<  ~"; break;
    case ST_WAITING: label = "WAITING"; face = "O_O  ?"; break;
    case ST_OFFLINE: label = "OFFLINE"; face = "x_x";    break;
    case ST_IDLE:
    default:         label = "IDLE";    face = "-_-  z"; break;
  }
  display.println(label);
  display.setTextSize(3);
  display.setCursor(0, 28);
  display.println(face);
  display.display();
}

void driveServo(uint8_t st) {
  switch (st) {
    case ST_RUNNING: petServo.write(120); break; // 摆动/点头位
    case ST_WAITING: petServo.write(60);  break; // 招手位
    case ST_OFFLINE: petServo.write(0);   break; // 收起
    case ST_IDLE:
    default:         petServo.write(90);  break; // 居中
  }
}

void applyState(uint8_t st) {
  g_state = st;
  g_dirty = true;
}

// ---- BLE 写回调 ----
class StateCallbacks : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* c) override {
    std::string v = c->getValue();
    if (v.size() >= 1) {
      applyState((uint8_t)v[0]); // 第一版只读 byte 0；TLV 扩展见 PROTOCOL.md §3
    }
  }
};

void setup() {
  Serial.begin(115200);

  Wire.begin();
  if (!display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR)) {
    Serial.println("SSD1306 init failed");
  }
  petServo.attach(SERVO_PIN);
  applyState(ST_IDLE);

  NimBLEDevice::init(DEVICE_NAME);
  NimBLEServer* server = NimBLEDevice::createServer();
  NimBLEService* svc = server->createService(SERVICE_UUID);
  NimBLECharacteristic* stateChar = svc->createCharacteristic(
    STATE_CHAR_UUID,
    NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::NOTIFY
  );
  stateChar->setCallbacks(new StateCallbacks());
  stateChar->setValue(&g_state, 1);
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
    driveServo(st);
    Serial.printf("state -> 0x%02X\n", st);
  }
  delay(20);
}
