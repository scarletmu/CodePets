/*
 * claudePets ESP32 固件（NimBLE peripheral）
 *
 * 角色：BLE 外设，广播名 "claudePets"，暴露一个 State 特征。
 * daemon 作为 central 连接并写入单字节状态（见 docs/40-api/README.md）：
 *   0x00 IDLE / 0x01 RUNNING / 0x02 WAITING / 0xFF OFFLINE
 *
 * 收到状态后在反射屏(ST7305, SPI, 400x300 横屏) 渲染 HUD。
 * HUD 布局是 tools/preview/layout.js 的逐像素移植（"宠物主角 + 薄边栏"）：
 *   顶栏 : 时钟(RTC) · BLE 连接 · 电池
 *   中部 : 宠物精灵槽（导入的 8-bit 像素形象）+ 右侧面板
 *          （状态图标/名字头 + 5H LIMIT/WEEKLY 用量血条）
 *   底栏 : 温度 · 湿度(SHTC3)
 * layout.js 是布局的唯一真源；改布局先改它、预览满意后再同步到此文件。
 *
 * 目标板：Waveshare ESP32-S3-RLCD-4.2（引脚/工具链/烧录见 docs/25-hardware/README.md）。
 *
 * 依赖库（Arduino 库管理器安装）：NimBLE-Arduino(2.x)、U8g2。
 * 屏驱动 ST7305_U8g2.{h,cpp} 随固件一同编译（来自 Waveshare 官方示例）。
 * 精灵位图 sprite_data.h 由 tools/preview/export-firmware.js 生成。
 *
 * 开发板：ESP32S3 Dev Module / FQBN esp32:esp32:esp32s3:USBMode=hwcdc,CDCOnBoot=cdc
 */

#include <NimBLEDevice.h>
#include <Wire.h>
#include "ST7305_U8g2.h"
#include "sprite_data.h"

// ---- 板载传感器（引脚/地址来自官方示例，见 docs/25-hardware/README.md）----
#define I2C_SDA_PIN   13
#define I2C_SCL_PIN   14
#define BAT_ADC_PIN   4          // ADC1_CH3，外部 1/3 分压
#define SHTC3_ADDR    0x70
#define PCF85063_ADDR 0x51

// ---- 协议契约：须与 docs/40-api/README.md / daemon config.js 一致 ----
static const char* SERVICE_UUID    = "6b9a0001-7e4c-4a5b-9c2d-1f3e5a7c9b00";
static const char* STATE_CHAR_UUID = "6b9a0002-7e4c-4a5b-9c2d-1f3e5a7c9b00";
static const char* DEVICE_NAME     = "claudePets";

enum PetState : uint8_t {
  ST_IDLE    = 0x00,
  ST_RUNNING = 0x01,
  ST_WAITING = 0x02,
  ST_OFFLINE = 0xFF,
};

// ---- 反射屏 ST7305（SPI 引脚见 docs/25-hardware/README.md / RLCD 丝印）----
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
volatile bool g_connected = false;

struct UsageGaugeState { bool valid; int pct; uint16_t resetMinutes; };
static const uint16_t USAGE_RESET_UNKNOWN = 0xFFFF;
UsageGaugeState g_usage5h = { false, 0, USAGE_RESET_UNKNOWN };
UsageGaugeState g_usageWeekly = { false, 0, USAGE_RESET_UNKNOWN };

// 传感器快照（由 readSensors() 刷新；哨兵值表示读取失败/未知）
int   g_batt = -1;          // 电量 0..100，-1=未知
float g_temp = NAN;         // °C
float g_humi = NAN;         // %RH
char  g_clock[6] = "--:--"; // HH:MM

// ====== HUD 几何（与 tools/preview/layout.js 同步）======
static const int W = LCD_W, H = LCD_H;
static const int TOP_H = 34, BOT_H = 34, PAD = 8;
// 中部横向二分：宠物围栏（左）| 状态徽标（右）——两侧都往里收，避免一边孤岛留空
static const int PET_X = 16, PET_W = 196;  // 宠物围栏区
static const int COL_X = 224;              // 状态列左界

// 宠物围栏矩形（在顶部声明，避免 Arduino 自动原型插到结构体定义之前）
struct PenRect { int x, y, w, h, scale, vpad; };

// U8g2 内置字体（顶/底栏正文、状态名大字、活动小字、问号）
#define FONT_BAR    u8g2_font_helvB12_tr
#define FONT_LABEL  u8g2_font_helvB18_tr
#define FONT_SMALL  u8g2_font_6x10_tr
#define FONT_QUEST  u8g2_font_fub20_tr

// 状态徽标里用的闪电小图（5x7，1 字节/行，MSB 在前）—— 移植自 layout.js BOLT
static const unsigned char BOLT[] = { 0x18, 0x30, 0x60, 0xF8, 0x30, 0x60, 0xC0 };

// ---- 文字定位辅助：preview 用"左上角 y"，U8g2 用基线，故 +ascent ----
static void textTop(int x, int yTop, const char* s) {
  u8g2->drawStr(x, yTop + u8g2->getAscent(), s);
}
static void textTopCentered(int cx, int yTop, const char* s) {
  u8g2->drawStr(cx - u8g2->getStrWidth(s) / 2, yTop + u8g2->getAscent(), s);
}
static void textTopRight(int xRight, int yTop, const char* s) {
  u8g2->drawStr(xRight - u8g2->getStrWidth(s), yTop + u8g2->getAscent(), s);
}

// 把打包位图按整数倍放大绘制（移植自 framebuffer.js drawSprite）
static void drawSpriteScaled(const unsigned char* data, int w, int h, int stride,
                             int x, int y, int scale) {
  for (int row = 0; row < h; row++) {
    for (int col = 0; col < w; col++) {
      unsigned char byte = data[row * stride + (col >> 3)];
      if (byte & (0x80 >> (col & 7)))
        u8g2->drawBox(x + col * scale, y + row * scale, scale, scale);
    }
  }
}

// ---- 顶栏：时钟 · BLE · 电池 ------------------------------------------------
static int drawBattery(int xRight, int y, int pct) {        // 返回左 x
  const int bw = 30, bh = 16, nub = 3;
  int x = xRight - (bw + nub);
  u8g2->drawFrame(x, y, bw, bh);
  u8g2->drawBox(x + bw, y + 4, nub, bh - 8);                 // 电极
  int innerW = bw - 6;
  int fillW = (innerW * pct + 50) / 100; if (fillW < 0) fillW = 0;
  u8g2->drawBox(x + 3, y + 3, fillW, bh - 6);
  return x;
}

static void drawBleIcon(int x, int y, bool on) {            // 蓝牙符文，断开时加斜杠
  int cx = x + 5, top = y, bot = y + 14, mid = y + 7;
  u8g2->drawVLine(cx, top, 15);
  u8g2->drawLine(cx, top, cx + 5, mid - 3);
  u8g2->drawLine(cx + 5, mid - 3, cx - 4, mid + 4);
  u8g2->drawLine(cx, bot, cx + 5, mid + 3);
  u8g2->drawLine(cx + 5, mid + 3, cx - 4, mid - 4);
  if (!on) u8g2->drawLine(x - 2, bot + 2, x + 12, top - 2);
}

static void drawTopBar(const char* clock, int battery, bool ble) {
  u8g2->drawHLine(1, TOP_H, W - 2);
  u8g2->setFont(FONT_BAR);
  drawBleIcon(PAD, 9, ble);                                  // BLE，最左
  textTopCentered(W / 2, 9, clock);                          // 时钟，居中

  char pct[8];                                               // 右簇：电池 · 百分比
  if (battery < 0) strcpy(pct, "--%");
  else             snprintf(pct, sizeof pct, "%d%%", battery);
  int xr = W - PAD;
  textTopRight(xr, 9, pct);
  xr -= u8g2->getStrWidth(pct) + 8;
  drawBattery(xr, 8, battery);
}

// ---- 底栏：温度 · 湿度 ------------------------------------------------------
static void drawThermo(int x, int y) {
  u8g2->drawVLine(x + 1, y, 12);
  u8g2->drawVLine(x + 4, y, 12);
  u8g2->drawHLine(x + 1, y, 4);
  u8g2->drawDisc(x + 2, y + 15, 4);
  u8g2->drawBox(x + 2, y + 6, 2, 9);
}

static void drawDrop(int x, int y) {
  u8g2->drawDisc(x + 5, y + 12, 5);
  u8g2->drawLine(x + 5, y, x, y + 9);
  u8g2->drawLine(x + 5, y, x + 10, y + 9);
}

static void drawBottomBar(float temp, float humidity) {
  int y = H - BOT_H;
  u8g2->drawHLine(1, y, W - 2);
  int ty = y + 9;
  u8g2->setFont(FONT_BAR);

  drawThermo(PAD + 2, y + 6);                                // 温度，左
  char tval[8];
  if (isnan(temp)) strcpy(tval, "--.-");
  else             snprintf(tval, sizeof tval, "%.1f", temp);
  int tx = PAD + 14;
  textTop(tx, ty, tval);
  int after = tx + u8g2->getStrWidth(tval);
  u8g2->drawCircle(after + 3, ty + u8g2->getAscent() - 9, 2); // 度数圈
  textTop(after + 8, ty, "C");

  char hStr[8];                                               // 湿度，右
  if (isnan(humidity)) strcpy(hStr, "--%");
  else                 snprintf(hStr, sizeof hStr, "%d%%", (int)(humidity + 0.5f));
  textTopRight(W - PAD, ty, hStr);
  drawDrop(W - PAD - u8g2->getStrWidth(hStr) - 16, y + 6);
}

// ---- 宠物围栏几何（精灵渲染与右侧面板共用，以便血条对齐围栏边）------------
// 与 tools/preview/layout.js petPenRect() 同步。
static PenRect petPenRect() {
  const int vpad = 14, margin = 16;              // vpad=精灵↔围栏间隙；margin=离上下栏留白
  int bandTop = TOP_H, bandBot = H - BOT_H;
  int maxSpriteH = (bandBot - bandTop) - 2 * (vpad + margin);
  int scale = maxSpriteH / PET_SPRITE_H; if (scale < 1) scale = 1;
  int boxH = PET_SPRITE_H * scale + 2 * vpad;
  int boxY = bandTop + (bandBot - bandTop - boxH) / 2;
  return { PET_X, boxY, PET_W, boxH, scale, vpad };
}

// 围栏填满左区→有存在感；上下留白避开横栏；精灵居中。
static void drawPet() {
  PenRect p = petPenRect();
  u8g2->drawRFrame(p.x, p.y, p.w, p.h, 14);
  int px = p.x + (p.w - PET_SPRITE_W * p.scale) / 2;   // 精灵在围栏内居中
  drawSpriteScaled(PET_SPRITE, PET_SPRITE_W, PET_SPRITE_H, PET_SPRITE_STRIDE,
                   px, p.y + p.vpad, p.scale);
}

// ---- 状态徽标列（右）-------------------------------------------------------
static void drawStateIcon(int cx, int cy, uint8_t st) {
  switch (st) {
    case ST_RUNNING:                                         // bolt
      drawSpriteScaled(BOLT, 5, 7, 1, cx - (5 * 4) / 2, cy - 14, 4);
      break;
    case ST_IDLE: {                                          // moon（咬掉一块的圆）
      u8g2->drawDisc(cx, cy, 14);
      u8g2->setDrawColor(0);
      u8g2->drawDisc(cx + 7, cy - 3, 13);
      u8g2->setDrawColor(1);
      break;
    }
    case ST_WAITING:                                         // 问号
      u8g2->setFont(FONT_QUEST);
      textTopCentered(cx, cy - 14, "?");
      break;
    case ST_OFFLINE:                                         // 粗 X
      u8g2->drawLine(cx - 12, cy - 12, cx + 12, cy + 12);
      u8g2->drawLine(cx - 11, cy - 12, cx + 13, cy + 12);
      u8g2->drawLine(cx + 12, cy - 12, cx - 12, cy + 12);
      u8g2->drawLine(cx + 11, cy - 12, cx - 13, cy + 12);
      break;
  }
}

// 复古分段血条：实心填充到 pct，每 10% 用背景色凿一道缺口 → 读作 10 格。
static void drawGauge(int x, int y, int w, int h, int pct) {
  u8g2->drawFrame(x, y, w, h);
  int ix = x + 2, iy = y + 2, iw = w - 4, ih = h - 4;
  int p = pct < 0 ? 0 : (pct > 100 ? 100 : pct);
  u8g2->drawBox(ix, iy, (iw * p + 50) / 100, ih);
  u8g2->setDrawColor(0);
  for (int i = 1; i < 10; i++) u8g2->drawVLine(ix + (iw * i + 5) / 10, iy, ih);
  u8g2->setDrawColor(1);
}

static void formatReset(char* out, size_t outSize, uint16_t minutes) {
  if (minutes == USAGE_RESET_UNKNOWN) {
    out[0] = '\0';
    return;
  }
  if (minutes >= 24 * 60) {
    uint16_t days = minutes / (24 * 60);
    uint16_t hours = (minutes % (24 * 60)) / 60;
    snprintf(out, outSize, "%uD%uH", days, hours);
    return;
  }
  snprintf(out, outSize, "%uH%uM", minutes / 60, minutes % 60);
}

// 一个血条组：名字(左) · reset 倒计时(右) / 条 / 用量 %(右)。与 layout.js drawGaugeGroup 同步。
static void drawGaugeGroup(int x, int y, int w, const char* name, const UsageGaugeState& gauge) {
  u8g2->setFont(FONT_SMALL);
  textTop(x, y, name);
  char reset[12];
  formatReset(reset, sizeof reset, gauge.valid ? gauge.resetMinutes : USAGE_RESET_UNKNOWN);
  if (reset[0]) textTopRight(x + w, y, reset);
  drawGauge(x, y + 10, w, 12, gauge.valid ? gauge.pct : 0);
  char pctStr[8];
  if (gauge.valid) snprintf(pctStr, sizeof pctStr, "%d%%", gauge.pct);
  else             strcpy(pctStr, "--%");
  textTopRight(x + w, y + 26, pctStr);
}

// 右侧面板：状态字头（图标+名字）在上，5H LIMIT/WEEKLY 用量血条在下；血条从底部
// 对齐——最后一组的 %-行底边与围栏底边齐平。用量由 daemon 从 CodexBar 本地 Claude history 下发。
static void drawRightPanel(uint8_t st) {
  const char* label;
  switch (st) {
    case ST_RUNNING: label = "RUNNING"; break;
    case ST_WAITING: label = "WAITING"; break;
    case ST_OFFLINE: label = "OFFLINE"; break;
    default:         label = "IDLE";    break;
  }
  int colX = COL_X, colW = W - colX - PAD, cx = colX + colW / 2;
  int penBottom = petPenRect().y + petPenRect().h;

  const int PITCH = 46, GROUP_BOTTOM = 33;       // %-行底边在组内的偏移
  int lastY  = penBottom - GROUP_BOTTOM;         // WEEKLY
  int firstY = lastY - PITCH;                    // 5H LIMIT

  const int ICON = 24, WORD = 14;                // 字头在血条上方剩余空间里居中
  int headTop = TOP_H + (firstY - TOP_H - (ICON + 6 + WORD)) / 2;
  drawStateIcon(cx, headTop + 12, st);
  u8g2->setFont(FONT_LABEL);
  textTopCentered(cx, headTop + ICON + 6, label);

  drawGaugeGroup(colX, firstY, colW, "5H LIMIT", g_usage5h);
  drawGaugeGroup(colX, lastY,  colW, "WEEKLY",   g_usageWeekly);
}

// ====== 板载传感器读取（Arduino Wire / ADC）======
static uint8_t bcd2dec(uint8_t v) { return (v >> 4) * 10 + (v & 0x0F); }
static uint8_t dec2bcd(uint8_t v) { return ((v / 10) << 4) | (v % 10); }

// SHTC3：唤醒 → 测量(先温后湿, 轮询) → 读6字节 → 休眠。温度含厂商 -4°C 自热补偿。
static bool shtc3Read(float* t, float* h) {
  Wire.beginTransmission(SHTC3_ADDR); Wire.write(0x35); Wire.write(0x17);  // WAKEUP
  if (Wire.endTransmission() != 0) return false;
  delay(1);
  Wire.beginTransmission(SHTC3_ADDR); Wire.write(0x78); Wire.write(0x66);  // MEAS_T_RH_POLLING
  if (Wire.endTransmission() != 0) return false;
  delay(20);
  if (Wire.requestFrom(SHTC3_ADDR, 6) != 6) return false;
  uint8_t b[6];
  for (int i = 0; i < 6; i++) b[i] = Wire.read();
  uint16_t rt = (b[0] << 8) | b[1];
  uint16_t rh = (b[3] << 8) | b[4];
  *t = 175.0f * rt / 65536.0f - 45.0f - 4.0f;
  *h = 100.0f * rh / 65536.0f;
  Wire.beginTransmission(SHTC3_ADDR); Wire.write(0xB0); Wire.write(0x98);  // SLEEP
  Wire.endTransmission();
  return true;
}

// PCF85063：从寄存器 0x04 读 时/分/秒（BCD，24h 模式）。秒寄存器 bit7=OS 振荡停止标志。
static bool rtcRead(int* hh, int* mm) {
  Wire.beginTransmission(PCF85063_ADDR); Wire.write(0x04);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(PCF85063_ADDR, 3) != 3) return false;
  uint8_t sec = Wire.read(), mn = Wire.read(), hr = Wire.read();
  if (sec & 0x80) return false;                 // 振荡器停过 → 时间无效
  *mm = bcd2dec(mn & 0x7F);
  *hh = bcd2dec(hr & 0x3F);
  return true;
}

static uint8_t rtcReadReg(uint8_t reg) {
  Wire.beginTransmission(PCF85063_ADDR); Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return 0;
  if (Wire.requestFrom(PCF85063_ADDR, 1) != 1) return 0;
  return Wire.read();
}
static void rtcWriteReg(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(PCF85063_ADDR); Wire.write(reg); Wire.write(val);
  Wire.endTransmission();
}

static void rtcSetTime(int y, int mo, int d, int h, int mi, int s) {
  Wire.beginTransmission(PCF85063_ADDR);
  Wire.write(0x04);
  Wire.write(dec2bcd(s));                         // 写秒同时清 OS 标志
  Wire.write(dec2bcd(mi));
  Wire.write(dec2bcd(h));
  Wire.write(dec2bcd(d));
  Wire.write(0x00);                              // weekday（不显示）
  Wire.write(dec2bcd(mo));
  Wire.write(dec2bcd(y % 100));
  Wire.endTransmission();
}

// 用 __DATE__/__TIME__（编译时刻）兜底种一次——仅在没有 BUILD_* flag 时用。
static void rtcSeedFromCompile() {
  static const char* MON = "JanFebMarAprMayJunJulAugSepOctNovDec";
  char mon[4] = {0}; int day = 1, year = 2026, hh = 0, mi = 0, ss = 0;
  sscanf(__DATE__, "%3s %d %d", mon, &day, &year);
  sscanf(__TIME__, "%d:%d:%d", &hh, &mi, &ss);
  int month = 1;
  for (int i = 0; i < 12; i++) if (!strncmp(MON + i * 3, mon, 3)) { month = i + 1; break; }
  rtcSetTime(year, month, day, hh, mi, ss);
}

// 校准时钟。烧录时由编译参数注入宿主当前时间（BUILD_* / BUILD_TAG，见 docs/25-hardware/README.md）。
// RTC 的 0x03 RAM 字节存「烧录标记」：标记变化（=新固件）或振荡器停过 → 重新校准；
// 否则保持 RTC 自走，普通重启不会丢时间。
static void rtcCalibrate() {
  bool osStopped = rtcReadReg(0x04) & 0x80;
#ifdef BUILD_TAG
  uint8_t tag = rtcReadReg(0x03);
  if (tag != (uint8_t)BUILD_TAG || osStopped) {
    rtcSetTime(BUILD_Y, BUILD_MO, BUILD_D, BUILD_H, BUILD_MI, BUILD_S);
    rtcWriteReg(0x03, (uint8_t)BUILD_TAG);
  }
#else
  if (osStopped) rtcSeedFromCompile();           // 没注入时间 → 退回编译时刻
#endif
}

// 电池：分压后 mV ×3 → 电压；按厂商曲线映射 0..100%。
static int batteryLevel() {
  float v = analogReadMilliVolts(BAT_ADC_PIN) / 1000.0f * 3.0f;
  if (v < 3.0f) return 0;
  if (v > 4.12f) return 100;
  return (int)((v - 3.0f) / 1.12f * 100.0f);
}

static void readSensors() {
  int hh, mm;
  if (rtcRead(&hh, &mm)) snprintf(g_clock, sizeof g_clock, "%02d:%02d", hh, mm);
  else                   strcpy(g_clock, "--:--");

  float t, h;
  if (shtc3Read(&t, &h)) { g_temp = t; g_humi = h; }
  else                   { g_temp = NAN; g_humi = NAN; }

  g_batt = batteryLevel();
}

void renderHud(uint8_t st) {
  if (!u8g2) return;

  u8g2->clearBuffer();
  u8g2->setDrawColor(1);
  u8g2->drawFrame(0, 0, W, H);                               // 外框

  drawTopBar(g_clock, g_batt, g_connected);
  drawBottomBar(g_temp, g_humi);
  drawPet();
  drawRightPanel(st);

  u8g2->sendBuffer();
}

void applyState(uint8_t st) {
  g_state = st;
  g_dirty = true;
}

static uint8_t frameByte(const NimBLEAttValue& v, size_t i) {
  return (uint8_t)v[i];
}

static uint16_t frameLe16(const NimBLEAttValue& v, size_t i) {
  return (uint16_t)frameByte(v, i) | ((uint16_t)frameByte(v, i + 1) << 8);
}

static void setUsageGauge(UsageGaugeState* gauge, bool present, uint8_t pct, uint16_t resetMinutes) {
  if (!present || pct == 0xFF) {
    gauge->valid = false;
    gauge->pct = 0;
    gauge->resetMinutes = USAGE_RESET_UNKNOWN;
    return;
  }
  gauge->valid = true;
  gauge->pct = pct > 100 ? 100 : pct;
  gauge->resetMinutes = resetMinutes;
}

static void applyUsagePayloadV1(const NimBLEAttValue& v, size_t offset, size_t len) {
  if (len < 8) return;
  uint8_t flags = frameByte(v, offset + 1);
  setUsageGauge(&g_usage5h,     flags & 0x01, frameByte(v, offset + 2), frameLe16(v, offset + 4));
  setUsageGauge(&g_usageWeekly, flags & 0x02, frameByte(v, offset + 3), frameLe16(v, offset + 6));
}

static void applyPayload(const NimBLEAttValue& v, size_t offset, size_t len) {
  if (len == 0) return;
  uint8_t type = frameByte(v, offset);
  if (type == 0x01) applyUsagePayloadV1(v, offset, len);
}

static void applyFrame(const NimBLEAttValue& v) {
  size_t len = v.size();
  if (len < 1) return;

  g_state = frameByte(v, 0);          // byte 0 remains the legacy state byte
  if (len >= 2) {
    size_t payloadLen = frameByte(v, 1);
    if (payloadLen <= len - 2) applyPayload(v, 2, payloadLen);
  }
  g_dirty = true;
}

// ---- BLE 回调 ----
class StateCallbacks : public NimBLECharacteristicCallbacks {
  // NimBLE 2.x：onWrite 签名新增 NimBLEConnInfo& 参数
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo& connInfo) override {
    NimBLEAttValue v = c->getValue();
    applyFrame(v);
  }
};

class ServerCallbacks : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer* s, NimBLEConnInfo& info) override {
    g_connected = true; g_dirty = true;
  }
  void onDisconnect(NimBLEServer* s, NimBLEConnInfo& info, int reason) override {
    g_connected = false; g_dirty = true;
    NimBLEDevice::getAdvertising()->start();                 // 继续广播以便重连
  }
};

void setup() {
  Serial.begin(115200);
  delay(300);

  lcd.begin(0, U8G2_R1);          // 全缓冲，R1 旋转 → 400x300 横屏
  u8g2 = lcd.getU8g2();

  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);                 // SHTC3 + PCF85063 共用 I2C
  analogSetPinAttenuation(BAT_ADC_PIN, ADC_11db);       // 电池分压满量程 ~3.1V
  rtcCalibrate();
  readSensors();
  applyState(ST_IDLE);

  NimBLEDevice::init(DEVICE_NAME);
  NimBLEServer* server = NimBLEDevice::createServer();
  server->setCallbacks(new ServerCallbacks());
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
  static uint32_t lastRead = 0;

  // 每 2s 刷新传感器；仅当显示值（时钟/电量/温湿度）变化时才标记重绘，省去无谓的整屏刷新。
  uint32_t now = millis();
  if (now - lastRead >= 2000) {
    lastRead = now;
    char prevClock[6]; strcpy(prevClock, g_clock);
    int   prevBatt = g_batt;
    int   prevTx   = isnan(g_temp) ? -999 : (int)(g_temp * 10);
    int   prevHx   = isnan(g_humi) ? -999 : (int)(g_humi + 0.5f);
    readSensors();
    int tx = isnan(g_temp) ? -999 : (int)(g_temp * 10);
    int hx = isnan(g_humi) ? -999 : (int)(g_humi + 0.5f);
    if (strcmp(prevClock, g_clock) || prevBatt != g_batt || prevTx != tx || prevHx != hx)
      g_dirty = true;
  }

  if (g_dirty) {
    g_dirty = false;
    uint8_t st = g_state;
    renderHud(st);
    Serial.printf("state -> 0x%02X (ble=%d batt=%d t=%.1f h=%.0f clk=%s)\n",
                  st, g_connected ? 1 : 0, g_batt, g_temp, g_humi, g_clock);
  }
  delay(20);
}
