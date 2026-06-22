// Minimal PNG decoder (pure Node) -> {width, height, rgba: Uint8Array}.
//
// Handles the common cases an exported sprite PNG will use: bit depth 8,
// color types 0/2/3/4/6, non-interlaced, with optional PLTE/tRNS. Enough to
// import 8-bit pixel art; not a general-purpose decoder.

import zlib from 'node:zlib';
import { readFileSync } from 'node:fs';

export function decodePNG(path) {
  const buf = readFileSync(path);
  const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (buf[i] !== SIG[i]) throw new Error('not a PNG');

  let p = 8;
  let width = 0, height = 0, bitDepth = 8, colorType = 6, interlace = 0;
  let palette = null, trns = null;
  const idat = [];

  while (p < buf.length) {
    const len = buf.readUInt32BE(p); p += 4;
    const type = buf.toString('ascii', p, p + 4); p += 4;
    const data = buf.subarray(p, p + len); p += len;
    p += 4; // CRC, skipped
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (interlace !== 0) throw new Error('interlaced PNG not supported');

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error('unsupported color type ' + colorType);
  const bpp = Math.ceil((channels * bitDepth) / 8);
  const stride = Math.ceil((channels * bitDepth * width) / 8);

  // un-filter scanlines in place into `lines`
  const lines = Buffer.alloc(stride * height);
  let rp = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[rp++];
    const off = y * stride;
    for (let x = 0; x < stride; x++) {
      const cur = raw[rp++];
      const a = x >= bpp ? lines[off + x - bpp] : 0;
      const b = y > 0 ? lines[off - stride + x] : 0;
      const c = (y > 0 && x >= bpp) ? lines[off - stride + x - bpp] : 0;
      let v;
      switch (filter) {
        case 0: v = cur; break;
        case 1: v = cur + a; break;
        case 2: v = cur + b; break;
        case 3: v = cur + ((a + b) >> 1); break;
        case 4: v = cur + paeth(a, b, c); break;
        default: throw new Error('bad filter ' + filter);
      }
      lines[off + x] = v & 0xff;
    }
  }

  // expand to RGBA
  const rgba = new Uint8Array(width * height * 4);
  const readSample = (line, idx) => {
    if (bitDepth === 8) return lines[line * stride + idx];
    // sub-byte sample (bit depths 1/2/4), big-endian within byte
    const bit = idx * bitDepth;
    const byte = lines[line * stride + (bit >> 3)];
    const shift = 8 - bitDepth - (bit & 7);
    const mask = (1 << bitDepth) - 1;
    return (byte >> shift) & mask;
  };
  const maxVal = (1 << bitDepth) - 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      let r, g, b, a = 255;
      if (colorType === 3) { // palette
        const idx = readSample(y, x);
        r = palette[idx * 3]; g = palette[idx * 3 + 1]; b = palette[idx * 3 + 2];
        if (trns && idx < trns.length) a = trns[idx];
      } else if (colorType === 0) { // grayscale
        const v = Math.round((readSample(y, x) * 255) / maxVal);
        r = g = b = v;
      } else if (colorType === 4) { // gray + alpha (8-bit)
        const base = y * stride + x * 2;
        r = g = b = lines[base]; a = lines[base + 1];
      } else if (colorType === 2) { // rgb
        const base = y * stride + x * 3;
        r = lines[base]; g = lines[base + 1]; b = lines[base + 2];
      } else { // rgba (6)
        const base = y * stride + x * 4;
        r = lines[base]; g = lines[base + 1]; b = lines[base + 2]; a = lines[base + 3];
      }
      rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = a;
    }
  }
  return { width, height, rgba };
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}
