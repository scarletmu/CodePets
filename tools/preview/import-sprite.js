// Import a (color, possibly transparent) PNG into a 1-bit sprite grid.
//
//   node tools/preview/import-sprite.js <png>                  # comparison sheet only
//   node tools/preview/import-sprite.js <png> --apply 56 dither # write custom-sprite.json
//
// Pipeline: decode -> alpha-crop to content -> area-downscale (alpha-weighted)
// -> 1-bit quantize (threshold | dither). On the reflective LCD on=dark, so a
// pixel is "on" where the source is dark ink. Transparent areas -> off.
//
// Comparison sheet: tools/preview/out/sprite-compare.png
// Applied grid:     tools/preview/custom-sprite.json  ({w,h,grid:[...]})

import { decodePNG } from './png-decode.js';
import { FrameBuffer } from './framebuffer.js';
import { drawStrCentered } from './font.js';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');

const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

// crop the decoded image to the bounding box of pixels with alpha >= aThresh
function cropToContent(img, aThresh = 32) {
  const { width: W, height: H, rgba } = img;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (rgba[(y * W + x) * 4 + 3] >= aThresh) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return { w: W, h: H, x0: 0, y0: 0 };
  return { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// Downscale cropped content to a grid whose long side == `size`, preserving
// aspect. Returns {gw, gh, gray:Float32(0=black..255=white), cover:Float32(0..1)}.
function downscale(img, box, size) {
  const { rgba, width: W } = img;
  const aspect = box.w / box.h;
  let gw, gh;
  if (aspect >= 1) { gw = size; gh = Math.max(1, Math.round(size / aspect)); }
  else { gh = size; gw = Math.max(1, Math.round(size * aspect)); }

  const gray = new Float32Array(gw * gh);
  const cover = new Float32Array(gw * gh);
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      const sx0 = box.x0 + Math.floor((cx * box.w) / gw);
      const sx1 = box.x0 + Math.floor(((cx + 1) * box.w) / gw);
      const sy0 = box.y0 + Math.floor((cy * box.h) / gh);
      const sy1 = box.y0 + Math.floor(((cy + 1) * box.h) / gh);
      let sumLA = 0, sumA = 0, n = 0;
      for (let y = sy0; y < Math.max(sy0 + 1, sy1); y++) {
        for (let x = sx0; x < Math.max(sx0 + 1, sx1); x++) {
          const o = (y * W + x) * 4;
          const a = rgba[o + 3] / 255;
          sumLA += lum(rgba[o], rgba[o + 1], rgba[o + 2]) * a;
          sumA += a; n++;
        }
      }
      const i = cy * gw + cx;
      gray[i] = sumA > 0 ? sumLA / sumA : 255;
      cover[i] = n > 0 ? sumA / n : 0;
    }
  }
  return { gw, gh, gray, cover };
}

// quantize to '#'/'.' grid.
// mode: 'threshold' | 'dither' | 'outline' (edges only) | 'ink' (edges + dark fill)
function quantize({ gw, gh, gray, cover }, { mode, thresh = 0.55, coverMin = 0.35, edge = 55, darkFill = 0.42 } = {}) {
  const t = thresh * 255;
  const fg = (i) => cover[i] >= coverMin;
  // effective gray: transparent/low-coverage cells forced to white (background)
  const eff = new Float32Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) eff[i] = fg(i) ? gray[i] : 255;

  const on = new Uint8Array(gw * gh);
  const at = (x, y) => (x < 0 || y < 0 || x >= gw || y >= gh ? -1 : y * gw + x);

  if (mode === 'dither') {
    const f = Float32Array.from(eff);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const i = y * gw + x;
        const old = f[i];
        const nv = old < 128 ? 0 : 255;
        on[i] = nv === 0 && fg(i) ? 1 : 0;
        const err = old - nv;
        const add = (xx, yy, w) => { if (xx >= 0 && xx < gw && yy >= 0 && yy < gh) f[yy * gw + xx] += (err * w) / 16; };
        add(x + 1, y, 7); add(x - 1, y + 1, 3); add(x, y + 1, 5); add(x + 1, y + 1, 1);
      }
    }
  } else if (mode === 'outline' || mode === 'ink') {
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const i = y * gw + x;
        let pen = 0;
        if (mode === 'ink' && fg(i) && eff[i] < darkFill * 255) pen = 1; // solid dark areas
        // edges: silhouette boundary, or strong internal luminance step
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const j = at(x + dx, y + dy);
          if (j < 0) continue;
          if (fg(i) && !fg(j)) { pen = 1; break; }                 // silhouette edge
          if (fg(i) && fg(j) && Math.abs(eff[i] - eff[j]) > edge) { pen = 1; break; } // internal edge
        }
        on[i] = pen;
      }
    }
  } else {
    for (let i = 0; i < gw * gh; i++) on[i] = (fg(i) && eff[i] < t) ? 1 : 0;
  }

  const grid = [];
  for (let y = 0; y < gh; y++) {
    let row = '';
    for (let x = 0; x < gw; x++) row += on[y * gw + x] ? '#' : '.';
    grid.push(row);
  }
  return { w: gw, h: gh, grid };
}

export function pngToGrid(path, { size = 56, mode = 'threshold', thresh = 0.55 } = {}) {
  const img = decodePNG(path);
  const box = cropToContent(img);
  const ds = downscale(img, box, size);
  return quantize(ds, { mode, thresh });
}

// draw a grid centered in a w×h area at integer scale
function blitGrid(fb, g, ax, ay, aw, ah) {
  const scale = Math.max(1, Math.floor(Math.min(aw / g.w, ah / g.h)));
  const px = ax + Math.round((aw - g.w * scale) / 2);
  const py = ay + Math.round((ah - g.h * scale) / 2);
  fb.drawSprite(g.grid, px, py, scale);
}

function main() {
  const [, , input, applyFlag, applySize, applyMode, applyThresh] = process.argv;
  if (!input) { console.error('usage: import-sprite.js <png> [--apply <size> <mode> [thresh]]'); process.exit(1); }

  if (applyFlag === '--apply') {
    const size = Number(applySize) || 56;
    const mode = applyMode || 'threshold';
    const thresh = applyThresh ? Number(applyThresh) : 0.55;
    const g = pngToGrid(input, { size, mode, thresh });
    writeFileSync(join(HERE, 'custom-sprite.json'), JSON.stringify(g));
    console.log(`applied ${g.w}x${g.h} (${mode}, thresh ${thresh}) -> custom-sprite.json`);
    return;
  }

  // comparison sheet: rows = sizes, cols = modes
  const sizes = [56, 72];
  const modes = ['threshold', 'dither', 'outline', 'ink'];
  const TILE = 150, PAD = 6, HEAD = 22;
  const sheet = new FrameBuffer(modes.length * TILE + PAD, sizes.length * TILE + HEAD + PAD);
  sheet.setDrawColor(1);
  modes.forEach((m, c) => drawStrCentered(sheet, PAD + c * TILE + TILE / 2, 6, m, 2));
  sizes.forEach((s, r) => {
    modes.forEach((m, c) => {
      const g = pngToGrid(input, { size: s, mode: m });
      const ax = PAD + c * TILE, ay = HEAD + r * TILE;
      sheet.drawFrame(ax, ay, TILE - PAD, TILE - PAD);
      drawStrCentered(sheet, ax + (TILE - PAD) / 2, ay + 4, `${s}PX ${g.w}x${g.h}`, 1);
      blitGrid(sheet, g, ax + 6, ay + 18, TILE - PAD - 12, TILE - PAD - 24);
    });
  });
  const out = sheet.toPNG(join(OUT, 'sprite-compare.png'), { upscale: 1 });
  console.log(`comparison -> ${out}`);
}

// run only when invoked directly (keep importable for tools/tests)
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) main();
