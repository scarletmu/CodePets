// 1-bit framebuffer + zero-dep PNG export.
//
// Mirrors the subset of U8g2 drawing primitives the HUD uses, so the layout
// authored here ports near-1:1 into firmware/claudePets.ino. Pixels are 0 (off,
// shown light) or 1 (on, shown dark) to match the reflective LCD: dark ink on a
// pale ground. PNG is written with Node's built-in zlib — no external deps,
// per the project's zero-dep convention.

import zlib from 'node:zlib';
import { writeFileSync } from 'node:fs';

export class FrameBuffer {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.buf = new Uint8Array(w * h); // 0/1 per pixel
    this.color = 1;                   // current draw color (U8g2 setDrawColor)
  }

  // --- U8g2-shaped primitives ---------------------------------------------
  clearBuffer() { this.buf.fill(0); }
  setDrawColor(c) { this.color = c & 1; }

  setPixel(x, y, c = this.color) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.buf[y * this.w + x] = c & 1;
  }

  drawHLine(x, y, len) { for (let i = 0; i < len; i++) this.setPixel(x + i, y); }
  drawVLine(x, y, len) { for (let i = 0; i < len; i++) this.setPixel(x, y + i); }

  // outlined rectangle (U8g2 drawFrame)
  drawFrame(x, y, w, h) {
    this.drawHLine(x, y, w);
    this.drawHLine(x, y + h - 1, w);
    this.drawVLine(x, y, h);
    this.drawVLine(x + w - 1, y, h);
  }

  // rounded outlined rectangle (U8g2 drawRFrame) — r = corner radius
  drawRFrame(x, y, w, h, r) {
    this.drawHLine(x + r, y, w - 2 * r);
    this.drawHLine(x + r, y + h - 1, w - 2 * r);
    this.drawVLine(x, y + r, h - 2 * r);
    this.drawVLine(x + w - 1, y + r, h - 2 * r);
    this._circleOctants(x + r, y + r, r, 0b0001);
    this._circleOctants(x + w - 1 - r, y + r, r, 0b0010);
    this._circleOctants(x + r, y + h - 1 - r, r, 0b0100);
    this._circleOctants(x + w - 1 - r, y + h - 1 - r, r, 0b1000);
  }

  // filled rectangle (U8g2 drawBox)
  drawBox(x, y, w, h) {
    for (let j = 0; j < h; j++) this.drawHLine(x, y + j, w);
  }

  // filled rounded rectangle (U8g2 drawRBox)
  drawRBox(x, y, w, h, r) {
    this.drawBox(x + r, y, w - 2 * r, h);
    this.drawBox(x, y + r, w, h - 2 * r);
    this.drawDisc(x + r, y + r, r);
    this.drawDisc(x + w - 1 - r, y + r, r);
    this.drawDisc(x + r, y + h - 1 - r, r);
    this.drawDisc(x + w - 1 - r, y + h - 1 - r, r);
  }

  // outlined circle (U8g2 drawCircle), quadrant mask in U8g2 order
  drawCircle(cx, cy, r, mask = 0b1111) { this._circleOctants(cx, cy, r, mask); }

  // filled circle (U8g2 drawDisc)
  drawDisc(cx, cy, r) {
    let x = r, y = 0, err = 1 - r;
    while (x >= y) {
      this.drawHLine(cx - x, cy + y, 2 * x + 1);
      this.drawHLine(cx - x, cy - y, 2 * x + 1);
      this.drawHLine(cx - y, cy + x, 2 * y + 1);
      this.drawHLine(cx - y, cy - x, 2 * y + 1);
      y++;
      if (err < 0) err += 2 * y + 1;
      else { x--; err += 2 * (y - x) + 1; }
    }
  }

  // midpoint circle; mask bits = which corner quadrant (TL,TR,BL,BR)
  _circleOctants(cx, cy, r, mask) {
    let x = r, y = 0, err = 1 - r;
    const plot = (px, py, quad) => { if (mask & quad) this.setPixel(px, py); };
    while (x >= y) {
      plot(cx + x, cy + y, 0b1000); plot(cx - x, cy + y, 0b0100);
      plot(cx + x, cy - y, 0b0010); plot(cx - x, cy - y, 0b0001);
      plot(cx + y, cy + x, 0b1000); plot(cx - y, cy + x, 0b0100);
      plot(cx + y, cy - x, 0b0010); plot(cx - y, cy - x, 0b0001);
      y++;
      if (err < 0) err += 2 * y + 1;
      else { x--; err += 2 * (y - x) + 1; }
    }
  }

  // 2-point line (Bresenham) — for antennae, mouth slopes, etc.
  drawLine(x0, y0, x1, y1) {
    x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.setPixel(x0, y0);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  // draw a 1-bit sprite grid (rows of equal-length strings; '#'/'1' = on),
  // each cell scaled to `scale` px. This is exactly the importable 8-bit
  // sprite format: a bitmap grid, scaled into the sprite slot.
  drawSprite(grid, x, y, scale = 1) {
    for (let row = 0; row < grid.length; row++) {
      const line = grid[row];
      for (let col = 0; col < line.length; col++) {
        const ch = line[col];
        if (ch === '#' || ch === '1') {
          this.drawBox(x + col * scale, y + row * scale, scale, scale);
        }
      }
    }
  }

  // --- PNG export ----------------------------------------------------------
  // upscale: integer nearest-neighbor zoom so logical pixels are visible.
  toPNG(path, { upscale = 2, on = 0x11, off = 0xdf } = {}) {
    const W = this.w * upscale, H = this.h * upscale;
    // grayscale, one byte per pixel, with a filter byte (0) per scanline.
    const raw = Buffer.alloc((W + 1) * H);
    for (let y = 0; y < H; y++) {
      const rowStart = y * (W + 1);
      raw[rowStart] = 0; // filter: none
      const sy = (y / upscale) | 0;
      for (let x = 0; x < W; x++) {
        const sx = (x / upscale) | 0;
        const v = this.buf[sy * this.w + sx] ? on : off;
        raw[rowStart + 1 + x] = v;
      }
    }
    const idat = zlib.deflateSync(raw, { level: 9 });
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk('IHDR', ihdr(W, H)),
      pngChunk('IDAT', idat),
      pngChunk('IEND', Buffer.alloc(0)),
    ]);
    writeFileSync(path, png);
    return path;
  }
}

function ihdr(w, h) {
  const b = Buffer.alloc(13);
  b.writeUInt32BE(w, 0);
  b.writeUInt32BE(h, 4);
  b[8] = 8;   // bit depth
  b[9] = 0;   // color type 0 = grayscale
  b[10] = 0;  // compression
  b[11] = 0;  // filter
  b[12] = 0;  // interlace
  return b;
}

function pngChunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])) >>> 0, 0);
  return Buffer.concat([len, t, data, crc]);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
