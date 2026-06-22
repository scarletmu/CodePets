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
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
mkdirSync(OUT, { recursive: true });

const frameArg = process.argv.indexOf('--frame');
const frame = frameArg >= 0 ? Number(process.argv[frameArg + 1]) : 0;

// optional imported custom sprite (see import-sprite.js). --placeholder ignores it.
const customPath = join(HERE, 'custom-sprite.json');
const useCustom = !process.argv.includes('--placeholder') && existsSync(customPath);
const customSprite = useCustom ? JSON.parse(readFileSync(customPath, 'utf8')) : null;

// representative context per state
const CTX = {
  IDLE:    { state: 'IDLE',    toolName: '',     uptime: '12:34', bleConnected: true },
  RUNNING: { state: 'RUNNING', toolName: 'Bash', uptime: '12:35', bleConnected: true },
  WAITING: { state: 'WAITING', toolName: 'Edit', uptime: '12:36', bleConnected: true },
  OFFLINE: { state: 'OFFLINE', toolName: '',     uptime: '',      bleConnected: false },
};

const COMMON = { battery: 78, temp: 24.3, humidity: 48, clock: '09:42', frame, customSprite };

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
