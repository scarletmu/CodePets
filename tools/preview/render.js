// Render the HUD for each state to a PNG, for visual iteration without flashing.
//
//   node tools/preview/render.js            # all states, frame 0
//   node tools/preview/render.js --frame 1  # animation alt frame
//
// Output: tools/preview/out/<state>.png  (+ contact-sheet all.png)

import { FrameBuffer } from './framebuffer.js';
import { drawHud, W, H } from './layout.js';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
mkdirSync(OUT, { recursive: true });

const frameArg = process.argv.indexOf('--frame');
const frame = frameArg >= 0 ? Number(process.argv[frameArg + 1]) : 0;

// optional imported custom sprite (see import-sprite.js). --placeholder ignores it.
const customPath = join(HERE, 'custom-sprite.json');
const useCustom = !process.argv.includes('--placeholder') && existsSync(customPath);
const customSprite = useCustom ? JSON.parse(readFileSync(customPath, 'utf8')) : null;

// representative context per state (mock — mirrors the richer payload the wire
// protocol will eventually carry; see detailLines() in layout.js)
const CTX = {
  IDLE:    { state: 'IDLE',    bleConnected: true },
  RUNNING: { state: 'RUNNING', bleConnected: true },
  WAITING: { state: 'WAITING', bleConnected: true },
  OFFLINE: { state: 'OFFLINE', bleConnected: false },
};

// Usage is host-global, not per-state. Prefer CodexBar's local Claude history
// cache so the preview does not issue its own network query; fall back to a stable sample.
const USAGE = readCodexBarClaudeUsage() ?? {
  fiveHour: { pct: 19, reset: '4H37M' },
  weekly:   { pct: 11, reset: '2D18H' },
};

const COMMON = { battery: 78, temp: 24.3, humidity: 48, clock: '09:42', frame, customSprite, ...USAGE };

const states = Object.keys(CTX);
for (const s of states) {
  const fb = new FrameBuffer(W, H);
  drawHud(fb, { ...COMMON, ...CTX[s] });
  fb.toPNG(join(OUT, `${s.toLowerCase()}.png`), { upscale: 2 });
}

// contact sheet: 2x2 grid with a 1px gutter
const GAP = 8;
const sheet = new FrameBuffer(W * 2 + GAP, H * 2 + GAP);
sheet.buf.fill(0);
const tiles = states.map((s) => {
  const fb = new FrameBuffer(W, H);
  drawHud(fb, { ...COMMON, ...CTX[s] });
  return fb;
});
const place = (tile, ox, oy) => {
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      sheet.setPixel(ox + x, oy + y, tile.buf[y * W + x]);
};
place(tiles[0], 0, 0);
place(tiles[1], W + GAP, 0);
place(tiles[2], 0, H + GAP);
place(tiles[3], W + GAP, H + GAP);
sheet.toPNG(join(OUT, 'all.png'), { upscale: 1 });

console.log(`rendered ${states.length} states (frame ${frame}) -> ${OUT}`);

function readCodexBarClaudeUsage() {
  const defaultHistoryPath = join(homedir(), 'Library', 'Application Support', 'com.steipete.codexbar', 'history', 'claude.json');
  const legacyPath = process.env.CLAUDE_PETS_CODEXBAR_HISTORY;
  const historyPath = process.env.CLAUDE_PETS_CLAUDE_HISTORY ||
    (legacyPath && basename(legacyPath) !== 'codex.json' ? legacyPath : defaultHistoryPath);
  if (!existsSync(historyPath)) return null;

  let history;
  try {
    history = JSON.parse(readFileSync(historyPath, 'utf8'));
  } catch {
    return null;
  }

  const accounts = history?.accounts;
  if (!accounts || typeof accounts !== 'object') return null;
  const preferred = typeof history.preferredAccountKey === 'string' ? history.preferredAccountKey : null;
  const windows = (preferred && Array.isArray(accounts[preferred]))
    ? accounts[preferred]
    : Object.values(accounts).find(Array.isArray);
  if (!Array.isArray(windows)) return null;

  const fiveHour = toGauge(windows.find((w) => w?.windowMinutes === 300));
  const weekly = toGauge(windows.find((w) => w?.windowMinutes === 10080 && w?.name === 'weekly'));
  if (!fiveHour && !weekly) return null;
  return { fiveHour, weekly };
}

function toGauge(window) {
  if (!Array.isArray(window?.entries)) return null;
  const latest = window.entries
    .filter((e) => typeof e?.capturedAt === 'string' && typeof e?.usedPercent === 'number')
    .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))[0];
  if (!latest) return null;
  return {
    pct: Math.max(0, Math.min(100, Math.round(latest.usedPercent))),
    reset: formatReset(latest.resetsAt),
  };
}

function formatReset(resetsAt) {
  if (typeof resetsAt !== 'string') return '';
  const resetMs = Date.parse(resetsAt);
  if (!Number.isFinite(resetMs)) return '';
  const minutes = Math.max(0, Math.ceil((resetMs - Date.now()) / 60000));
  if (minutes >= 24 * 60) return `${Math.floor(minutes / (24 * 60))}D${Math.floor((minutes % (24 * 60)) / 60)}H`;
  return `${Math.floor(minutes / 60)}H${minutes % 60}M`;
}
