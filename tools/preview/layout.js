// claudePets HUD layout — the single source of truth for the screen.
//
// "Pet hero + thin bars" (400x300, landscape, 1-bit). Zones:
//   top bar    : clock (RTC) · BLE link · battery
//   center     : pet sprite slot (importable 8-bit art) + right panel
//                 (state icon/word header above 5H LIMIT/WEEKLY usage gauges)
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
  drawRightPanel(fb, { ...ctx, state });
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
// Geometry of the pet "pen" (left enclosure). Shared so the right panel can
// align its gauges to the pen's edges. The pet is scaled to the largest integer
// multiple that fits while keeping vertical breathing room from both bars.
const PEN_VPAD = 14;                                // sprite↔frame gap, top/bottom (hug)
const PEN_MARGIN = 16;                              // clearance from top/bottom bars
function petPenRect(customSprite) {
  const gw = customSprite ? customSprite.w : 16;
  const gh = customSprite ? customSprite.h : 16;
  const bandTop = TOP_H, bandBot = H - BOT_H;
  const maxSpriteH = (bandBot - bandTop) - 2 * (PEN_VPAD + PEN_MARGIN);
  const scale = Math.max(1, Math.floor(maxSpriteH / gh));
  const boxH = gh * scale + 2 * PEN_VPAD;
  const boxY = bandTop + Math.round((bandBot - bandTop - boxH) / 2);
  return { x: PET_X, y: boxY, w: PET_W, h: boxH, scale, gw, vpad: PEN_VPAD };
}

function drawSprite(fb, state, frame, customSprite) {
  let grid;
  if (customSprite) {
    grid = customSprite.grid;
  } else {
    const alt = frame % 2 === 1;
    const key = alt && SPRITES[`${state}_ALT`] ? `${state}_ALT` : state;
    grid = SPRITES[key] ?? SPRITES.IDLE;
  }
  const { x, y, w, h, scale, gw, vpad } = petPenRect(customSprite);
  fb.drawRFrame(x, y, w, h, 14);                    // enclosure ("pen")
  const px = x + Math.round((w - gw * scale) / 2);
  fb.drawSprite(grid, px, y + vpad, scale);         // pet centered in the pen
}

// --- right panel: state header + usage gauges -----------------------------
// State is conveyed mainly by the pet; here it's a compact header (icon + word)
// above an RPG-style resource HUD: 5H LIMIT and WEEKLY usage,
// each a retro segmented "health bar" + used % + reset countdown. Usage is
// session-global and slow-moving, so it costs at most a trickle of BLE traffic
// and never forces a periodic redraw.
function drawRightPanel(fb, ctx) {
  const meta = STATE_META[ctx.state] ?? STATE_META.IDLE;
  const colX = COL_X, colW = W - colX - PAD;
  const cx = colX + Math.round(colW / 2);
  const gauges = usageGauges(ctx);

  // Gauges are bottom-anchored: the LAST group's %-line bottom sits level with
  // the pet pen's bottom edge (visual centre of gravity reads better aligned to
  // the number than to the bar).
  const PITCH = 46, GROUP_BOTTOM = 33;   // %-line bottom offset within a group
  const penBottom = (() => { const p = petPenRect(ctx.customSprite); return p.y + p.h; })();
  const lastY = penBottom - GROUP_BOTTOM;
  const firstY = lastY - Math.max(0, gauges.length - 1) * PITCH;

  // header (state icon + word) centered in the space above the first gauge
  const ICON = 24, WORD = 7 * 2;
  const headTop = TOP_H + Math.round((firstY - TOP_H - (ICON + 6 + WORD)) / 2);
  drawStateIcon(fb, cx, headTop + 12, meta.icon);
  drawStrCentered(fb, cx, headTop + ICON + 6, meta.label, 2);

  let y = firstY;
  for (const g of gauges) { drawGaugeGroup(fb, colX, y, colW, g); y += PITCH; }
}

// usage gauges to show, in order. Host-global (not per-state) — pulled from
// ctx.fiveHour / ctx.weekly (read from CodexBar's Claude history by render.js when available).
function usageGauges(ctx) {
  const out = [];
  if (ctx.fiveHour) out.push({ name: '5H LIMIT', ...ctx.fiveHour });
  else if (ctx.session) out.push({ name: '5H LIMIT', ...ctx.session });
  if (ctx.weekly) out.push({ name: 'WEEKLY', ...ctx.weekly });
  return out;
}

// one gauge block: name (left) · reset countdown (right) / bar / used %.
function drawGaugeGroup(fb, x, y, w, g) {
  drawStr(fb, x, y, g.name, 1);
  if (g.reset) drawStrRight(fb, x + w, y, g.reset, 1);
  drawGauge(fb, x, y + 10, w, 12, g.pct);
  drawStrRight(fb, x + w, y + 26, `${Math.round(g.pct)}%`, 1);
}

// retro segmented health bar: solid fill to pct, with a 1px notch every 10%
// (drawn in bg color) so it reads as 10 discrete cells — the "bit-game" look.
function drawGauge(fb, x, y, w, h, pct) {
  fb.drawFrame(x, y, w, h);
  const ix = x + 2, iy = y + 2, iw = w - 4, ih = h - 4;
  const p = Math.max(0, Math.min(100, pct ?? 0));
  fb.drawBox(ix, iy, Math.round((iw * p) / 100), ih);
  fb.setDrawColor(0);
  for (let i = 1; i < 10; i++) fb.drawVLine(ix + Math.round((iw * i) / 10), iy, ih);
  fb.setDrawColor(1);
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
