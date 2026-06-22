// claudePets HUD layout — the single source of truth for the screen.
//
// "Pet hero + thin bars" (400x300, landscape, 1-bit). Zones:
//   top bar    : clock (RTC) · BLE link · battery
//   center     : pet sprite slot (importable 8-bit art) + state badge column
//   bottom bar : temperature · humidity (SHTC3)
//
// drawHud(fb, ctx) renders one frame. The firmware renderFace() mirrors these
// exact zones/coordinates with U8g2 calls. Keep this and claudePets.ino in sync.

import { drawStr, drawStrCentered, drawStrRight, strWidth } from './font.js';
import { SPRITES } from './sprites.js';

export const W = 400;
export const H = 300;

// zone geometry (logical px)
const TOP_H = 34;           // top bar height
const BOT_H = 34;           // bottom bar height
const PAD = 8;

// horizontal split of the mid band: pet pen (left) | state badge (right).
// Pulled in from the edges so neither side is a lone island with a void.
const PET_X = 16, PET_W = 196;   // pet pen zone
const COL_X = 224;               // state column left edge

const STATE_META = {
  IDLE:    { label: 'IDLE',    icon: 'moon' },
  RUNNING: { label: 'RUNNING', icon: 'bolt' },
  WAITING: { label: 'WAITING', icon: 'quest' },
  OFFLINE: { label: 'OFFLINE', icon: 'cross' },
};

// lightning bolt mini-sprite (7 wide x 9 tall)
const BOLT = [
  '...##',
  '..##.',
  '.##..',
  '#####',
  '..##.',
  '.##..',
  '##...',
];

export function drawHud(fb, ctx) {
  const {
    state = 'IDLE',
    toolName = '',
    battery = 78,
    temp = 24.3,
    humidity = 48,
    clock = '09:42',
    uptime = '',
    bleConnected = true,
    frame = 0,
  } = ctx;

  fb.clearBuffer();
  fb.setDrawColor(1);
  fb.drawFrame(0, 0, W, H);            // outer bezel

  drawTopBar(fb, { clock, battery, bleConnected });
  drawBottomBar(fb, { temp, humidity });
  drawSprite(fb, state, frame, ctx.customSprite);
  drawStateColumn(fb, { state, toolName, uptime });
}

// --- top bar --------------------------------------------------------------
// BLE link (far left) · clock (centered) · battery + pct (right)
function drawTopBar(fb, { clock, battery, bleConnected }) {
  fb.drawHLine(1, TOP_H, W - 2);
  drawBleIcon(fb, PAD, 9, bleConnected);         // link rune, far left
  drawStrCentered(fb, W / 2, 9, clock, 2);       // clock, centered

  // right cluster: battery · pct (right-aligned)
  let xr = W - PAD;
  const pct = `${Math.round(battery)}%`;
  drawStrRight(fb, xr, 9, pct, 2);
  xr -= strWidth(pct, 2) + 8;
  drawBattery(fb, xr, 8, Math.round(battery));
}

// battery glyph drawn right-aligned ending at xRight; returns its left x.
function drawBattery(fb, xRight, y, pct) {
  const bw = 30, bh = 16, nub = 3;
  const x = xRight - (bw + nub);
  fb.drawFrame(x, y, bw, bh);
  fb.drawBox(x + bw, y + 4, nub, bh - 8);        // terminal nub
  const innerW = bw - 6;
  const fillW = Math.max(0, Math.round((innerW * pct) / 100));
  fb.drawBox(x + 3, y + 3, fillW, bh - 6);
  return x;
}

// bluetooth-ish rune; filled = connected, outline-only = disconnected.
function drawBleIcon(fb, x, y, on) {
  const cx = x + 5, top = y, bot = y + 14, mid = y + 7;
  fb.drawVLine(cx, top, 15);
  fb.drawLine(cx, top, cx + 5, mid - 3);         // upper right diagonal
  fb.drawLine(cx + 5, mid - 3, cx - 4, mid + 4);
  fb.drawLine(cx, bot, cx + 5, mid + 3);         // lower right diagonal
  fb.drawLine(cx + 5, mid + 3, cx - 4, mid - 4);
  if (!on) {                                     // strike-through when offline
    fb.setDrawColor(1);
    fb.drawLine(x - 2, bot + 2, x + 12, top - 2);
  }
}

// --- bottom bar -----------------------------------------------------------
function drawBottomBar(fb, { temp, humidity }) {
  const y = H - BOT_H;
  fb.drawHLine(1, y, W - 2);
  const ty = y + 9;

  // thermometer icon + temp (left)
  drawThermo(fb, PAD + 2, y + 6);
  drawStr(fb, PAD + 14, ty, `${temp.toFixed(1)}°C`, 2);

  // humidity drop + value (right)
  const hStr = `${Math.round(humidity)}%`;
  drawStrRight(fb, W - PAD, ty, hStr, 2);
  drawDrop(fb, W - PAD - strWidth(hStr, 2) - 16, y + 6);
}

function drawThermo(fb, x, y) {
  fb.drawVLine(x + 1, y, 12);
  fb.drawVLine(x + 4, y, 12);
  fb.drawHLine(x + 1, y, 4);                      // top cap
  fb.drawDisc(x + 2, y + 15, 4);                  // bulb
  fb.drawBox(x + 2, y + 6, 2, 9);                 // mercury
}

function drawDrop(fb, x, y) {
  fb.drawDisc(x + 5, y + 12, 5);                  // round bottom
  fb.drawLine(x + 5, y, x, y + 9);                // left slope to apex
  fb.drawLine(x + 5, y, x + 10, y + 9);           // right slope
}

// --- pet sprite slot ------------------------------------------------------
// The pen fills the left zone (horizontal presence) and clears both bars
// (vertical breathing room); the pet is scaled to the largest integer multiple
// that fits and centered in it.
function drawSprite(fb, state, frame, customSprite) {
  let grid, gw, gh;
  if (customSprite) {
    grid = customSprite.grid; gw = customSprite.w; gh = customSprite.h;
  } else {
    const alt = frame % 2 === 1;
    const key = alt && SPRITES[`${state}_ALT`] ? `${state}_ALT` : state;
    grid = SPRITES[key] ?? SPRITES.IDLE; gw = gh = 16;
  }

  const vpad = 14;                                  // sprite↔frame gap, top/bottom (hug)
  const margin = 16;                                // clearance from top/bottom bars
  const bandTop = TOP_H, bandBot = H - BOT_H;

  // largest integer scale that keeps the pen clear of the bars
  const maxSpriteH = (bandBot - bandTop) - 2 * (vpad + margin);
  const scale = Math.max(1, Math.floor(maxSpriteH / gh));

  const spriteW = gw * scale, spriteH = gh * scale;
  const boxH = spriteH + 2 * vpad;
  const boxW = PET_W;                               // pen fills its zone → presence, not a slot
  const boxX = PET_X;
  const boxY = bandTop + Math.round((bandBot - bandTop - boxH) / 2);

  fb.drawRFrame(boxX, boxY, boxW, boxH, 14);        // enclosure ("pen")
  const px = boxX + Math.round((boxW - spriteW) / 2);
  fb.drawSprite(grid, px, boxY + vpad, scale);      // pet centered in the pen
}

// --- state badge column (right) -------------------------------------------
function drawStateColumn(fb, { state, toolName, uptime }) {
  const meta = STATE_META[state] ?? STATE_META.IDLE;
  const colX = COL_X;
  const colW = W - colX - PAD;
  const cx = colX + colW / 2;

  // icon
  const iconCy = TOP_H + 72;
  drawStateIcon(fb, cx, iconCy, meta.icon);

  // label
  drawStrCentered(fb, cx, iconCy + 34, meta.label, 2);

  // activity (toolName) — small, uppercased to suit the font
  if (toolName) {
    drawStrCentered(fb, cx, iconCy + 64, toolName.toUpperCase(), 1);
  }
  if (uptime) {
    drawStrCentered(fb, cx, iconCy + 86, `UP ${uptime}`, 1);
  }
}

function drawStateIcon(fb, cx, cy, icon) {
  if (icon === 'bolt') {
    fb.drawSprite(BOLT, Math.round(cx - (5 * 4) / 2), cy - 14, 4);
  } else if (icon === 'moon') {
    fb.drawDisc(cx, cy, 14);
    fb.setDrawColor(0);
    fb.drawDisc(cx + 7, cy - 3, 13);
    fb.setDrawColor(1);
  } else if (icon === 'quest') {
    drawStrCentered(fb, cx, cy - 14, '?', 4);
  } else if (icon === 'cross') {
    fb.drawLine(cx - 12, cy - 12, cx + 12, cy + 12);
    fb.drawLine(cx - 11, cy - 12, cx + 13, cy + 12);
    fb.drawLine(cx + 12, cy - 12, cx - 12, cy + 12);
    fb.drawLine(cx + 11, cy - 12, cx - 13, cy + 12);
  }
}
