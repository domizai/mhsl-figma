// Renders the plugin's Community icon: the mHSL hue–saturation disc at L 50 with weights (1, 1, 0), as in
// mhsl.space's favicon. 128 × 128 PNG, transparent around the disc, edge antialiased by 4 × 4 supersampling.
// Run: node dev/make-icon.mjs [size] > assets/icon-128.png
import { deflateSync } from 'node:zlib';
import { toSrgb } from '../vendor/mhsl/mhsl.js';

const size = Number(process.argv[2] ?? 128);
const weights = [1, 1, 0];
const SS = 4;
const rows = [];
for (let y = 0; y < size; y++) {
  const row = Buffer.alloc(1 + size * 4); // filter byte 0, then RGBA
  for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < SS; j++) {
      for (let i = 0; i < SS; i++) {
        const u = ((x + (i + 0.5) / SS) / size) * 2 - 1;
        const v = 1 - ((y + (j + 0.5) / SS) / size) * 2;
        const rad = Math.hypot(u, v);
        if (rad > 1) continue;
        const h = ((Math.atan2(v, u) * 180) / Math.PI + 360) % 360;
        const [cr, cg, cb] = toSrgb({ h, s: rad, l: 50 }, weights);
        r += cr; g += cg; b += cb; a += 1;
      }
    }
    const o = 1 + x * 4;
    if (a > 0) {
      row[o] = Math.round((r / a) * 255);
      row[o + 1] = Math.round((g / a) * 255);
      row[o + 2] = Math.round((b / a) * 255);
    }
    row[o + 3] = Math.round((a / (SS * SS)) * 255);
  }
  rows.push(row);
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(size, 0);
ihdr.writeUInt32BE(size, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
process.stdout.write(
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]),
);
