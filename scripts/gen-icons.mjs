/* Generates the PWA icons (public/pwa-192.png, pwa-512.png,
   apple-touch-icon.png) without any image dependencies: pixels are plotted
   directly and wrapped in a minimal PNG encoder. Re-run with:
   node scripts/gen-icons.mjs */

import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";

const BG = [0x1b, 0x18, 0x15];      // app background
const TAG = [0xf1, 0xe7, 0xd6];     // parchment tag
const LINE = [0x6b, 0x5c, 0x47];    // tag text lines
const ACCENT = [0xa4, 0x50, 0x3f];  // brand accent

const crcTable = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(buf) {
  let c = -1;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePNG(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function roundedRect(px, py, x, y, w, h, r) {
  const dx = Math.max(Math.abs(px - (x + w / 2)) - (w / 2 - r), 0);
  const dy = Math.max(Math.abs(py - (y + h / 2)) - (h / 2 - r), 0);
  return dx * dx + dy * dy <= r * r;
}

/* Hang-tag mark, tilted 6 degrees, on the dark app background. */
function colorAt(px, py, s) {
  const cx = s / 2, cy = s / 2;
  const ang = (-6 * Math.PI) / 180;
  const rx = cx + (px - cx) * Math.cos(-ang) - (py - cy) * Math.sin(-ang);
  const ry = cy + (px - cx) * Math.sin(-ang) + (py - cy) * Math.cos(-ang);

  const tw = 0.5 * s, th = 0.62 * s;
  const tx = cx - tw / 2, ty = cy - th / 2;

  if (roundedRect(rx, ry, tx, ty, tw, th, 0.06 * s)) {
    const holeX = cx, holeY = ty + 0.1 * s, holeR = 0.038 * s;
    if ((rx - holeX) ** 2 + (ry - holeY) ** 2 <= holeR ** 2) return BG;
    // three "record" lines + accent band at the bottom of the tag
    const lx = tx + 0.09 * s, lw = tw - 0.18 * s, lh = 0.035 * s;
    for (const t of [0.32, 0.45, 0.58]) {
      if (roundedRect(rx, ry, lx, ty + t * th, t === 0.58 ? lw * 0.6 : lw, lh, lh / 2)) return LINE;
    }
    if (roundedRect(rx, ry, lx, ty + th - 0.14 * s, lw * 0.45, 0.055 * s, 0.02 * s)) return ACCENT;
    return TAG;
  }
  return BG;
}

function render(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const sub = [0.25, 0.75];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (const oy of sub) {
        for (const ox of sub) {
          const c = colorAt(x + ox, y + oy, size);
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const i = (y * size + x) * 4;
      rgba[i] = r / 4;
      rgba[i + 1] = g / 4;
      rgba[i + 2] = b / 4;
      rgba[i + 3] = 255;
    }
  }
  return encodePNG(size, rgba);
}

writeFileSync("public/pwa-192.png", render(192));
writeFileSync("public/pwa-512.png", render(512));
writeFileSync("public/apple-touch-icon.png", render(180));
console.log("icons written to public/");
