// アプリアイコン（PNG）を依存なしで生成するスクリプト: npm run icons
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel(x, y);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const TOP = [20, 184, 166];
const BOTTOM = [15, 118, 110];
const WHITE = [255, 255, 255];
const LIGHT = [153, 246, 228];

// 単位正方形 (0..1) 上の図柄: タイマーのリング（3/4が白、残りが淡色）＋中心点＋針
function shade(u, v, scale) {
  let col = mix(TOP, BOTTOM, v);
  const cx = 0.5, cy = 0.52;
  const dx = (u - 0.5) / scale, dy = (v - cy) / scale;
  const r = Math.hypot(dx, dy);
  const R = 0.3, W = 0.065;
  if (Math.abs(r - R) < W / 2) {
    let ang = Math.atan2(dx, -dy); // 0 = 上、時計回り
    if (ang < 0) ang += Math.PI * 2;
    col = ang < Math.PI * 1.5 ? WHITE : LIGHT;
  }
  // 上部のボタン
  if (Math.abs(dx) < 0.045 && dy < -R - 0.05 && dy > -R - 0.11) col = WHITE;
  // 針（中心から右上へ）
  const hx = Math.sin(Math.PI / 3), hy = -Math.cos(Math.PI / 3);
  const t = dx * hx + dy * hy;
  const d = Math.abs(dx * hy - dy * hx);
  if (t > 0 && t < 0.19 && d < 0.022) col = WHITE;
  if (r < 0.045) col = WHITE;
  void cx;
  return col;
}

function render(size, scale) {
  const SS = 4; // スーパーサンプリング
  return png(size, (x, y) => {
    let acc = [0, 0, 0];
    for (let i = 0; i < SS; i++)
      for (let j = 0; j < SS; j++) {
        const c = shade((x + (i + 0.5) / SS) / size, (y + (j + 0.5) / SS) / size, scale);
        acc = acc.map((v, k) => v + c[k]);
      }
    return acc.map((v) => Math.round(v / (SS * SS)));
  });
}

mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/apple-touch-icon.png', render(180, 1));
writeFileSync('public/icons/icon-192.png', render(192, 1));
writeFileSync('public/icons/icon-512.png', render(512, 1));
writeFileSync('public/icons/icon-maskable-512.png', render(512, 0.78));
console.log('icons generated');
