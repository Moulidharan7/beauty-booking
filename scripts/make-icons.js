// Writes the Glowbook PNG app icons into public/app/icons/ using only node:zlib.
// The mark (a stylised "G" with a sparkle on a brand-colour glow) is built from simple geometry below.
// Usage: node scripts/make-icons.js
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const BRAND = [0xb3, 0x26, 0x5f];
const WHITE = [0xff, 0xff, 0xff];
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'app', 'icons');

// --- tiny PNG encoder (RGBA, 8-bit, no interlace) ---
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  let o = 0;
  for (let y = 0; y < size; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < size; x++) { const p = pixel(x, y); raw[o++] = p[0]; raw[o++] = p[1]; raw[o++] = p[2]; raw[o++] = p[3]; }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- the drawing, in unit coordinates (0..1) ---
// Glowbook mark: a white stylised "G" (thick ring, open at the upper right, with a crossbar) and a
// four-point sparkle in the opening, on a brand background that glows lighter towards the centre.
// Everything stays inside the maskable safe zone (radius 0.4 from the centre).
const GLOW = [0xd9, 0x4a, 0x86]; // lighter brand pink at the centre of the glow
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const G = { cx: 0.47, cy: 0.53, ro: 0.25, ri: 0.155, gapFrom: 0, gapTo: 55 }; // gap angles, degrees, y up
function inG(u, v) {
  const dx = u - G.cx, dy = G.cy - v, r = Math.hypot(dx, dy), half = (G.ro - G.ri) / 2, mid = (G.ro + G.ri) / 2;
  const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  const ring = r >= G.ri && r <= G.ro && !(ang > G.gapFrom && ang < G.gapTo);
  // Round cap on the upper end of the ring.
  const a = (G.gapTo * Math.PI) / 180;
  const cap = Math.hypot(dx - mid * Math.cos(a), dy - mid * Math.sin(a)) <= half;
  // Crossbar: from just right of the centre to the outer edge, top edge on the centre line.
  const bar = dx >= 0.01 && dx <= G.ro && dy <= 0 && dy >= -(G.ro - G.ri);
  return ring || cap || bar;
}
function inSparkle(u, v) { // astroid-like 4-point star
  const sx = 0.715, sy = 0.285, s = 0.085;
  const x = Math.abs(u - sx) / s, y = Math.abs(v - sy) / s;
  return Math.sqrt(x) + Math.sqrt(y) <= 1;
}
// Returns [rgb, alpha] at a point. `rounded` = transparent rounded corners (for "any" icons).
function shade(u, v, rounded) {
  if (rounded) {
    const r = 0.22, cx = Math.min(Math.max(u, r), 1 - r), cy = Math.min(Math.max(v, r), 1 - r);
    if (Math.hypot(u - cx, v - cy) > r) return [BRAND, 0];
  }
  if (inG(u, v) || inSparkle(u, v)) return [WHITE, 1];
  const t = Math.max(0, 1 - Math.hypot(u - 0.5, v - 0.45) / 0.6);
  return [mix(BRAND, GLOW, t * t), 1];
}
function draw(size, rounded) {
  const S = 4; // 4x4 supersampling for smooth edges
  return png(size, (x, y) => {
    let r = 0, g = 0, b = 0, a = 0;
    for (let i = 0; i < S; i++) for (let j = 0; j < S; j++) {
      const [c, al] = shade((x + (i + 0.5) / S) / size, (y + (j + 0.5) / S) / size, rounded);
      r += c[0] * al; g += c[1] * al; b += c[2] * al; a += al;
    }
    if (!a) return [0, 0, 0, 0];
    return [Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round((a / (S * S)) * 255)];
  });
}

fs.mkdirSync(OUT, { recursive: true });
const files = [
  ['icon-192.png', 192, true],
  ['icon-512.png', 512, true],
  ['maskable-512.png', 512, false], // full bleed; launchers crop it
  ['apple-touch-icon.png', 180, false], // iOS rounds corners itself
];
for (const [name, size, rounded] of files) {
  fs.writeFileSync(path.join(OUT, name), draw(size, rounded));
  console.log('wrote', path.join('public/app/icons', name));
}
