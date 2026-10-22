// Generates build-resources/icon.png (256x256) without any image library:
// a rounded "screen" with a play-like share arrow. electron-builder converts
// it to .ico for the installer and the executable.
//
//   node scripts/make-icon.mts
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const SIZE = 256;
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'build-resources', 'icon.png');

type RGBA = [number, number, number, number];

function pixel(x: number, y: number): RGBA {
  const cx = x + 0.5;
  const cy = y + 0.5;
  // Rounded square background with a vertical gradient.
  const r = 56;
  const m = 8;
  const dx = Math.max(m + r - cx, 0, cx - (SIZE - m - r));
  const dy = Math.max(m + r - cy, 0, cy - (SIZE - m - r));
  const outside = Math.hypot(dx, dy) - r;
  if (outside > 1) return [0, 0, 0, 0];
  const alpha = Math.round(255 * Math.min(1, Math.max(0, 1 - outside)));
  const t = cy / SIZE;
  let color: RGBA = [Math.round(91 - 30 * t), Math.round(140 - 40 * t), Math.round(255 - 20 * t), alpha];

  // Screen outline.
  const sx0 = 52;
  const sx1 = 204;
  const sy0 = 64;
  const sy1 = 164;
  const onScreen = cx >= sx0 && cx <= sx1 && cy >= sy0 && cy <= sy1;
  const border = 12;
  if (onScreen && (cx < sx0 + border || cx > sx1 - border || cy < sy0 + border || cy > sy1 - border)) {
    color = [255, 255, 255, alpha];
  }
  // Stand.
  if (cx >= 112 && cx <= 144 && cy > sy1 && cy <= 188) color = [255, 255, 255, alpha];
  if (cx >= 84 && cx <= 172 && cy > 188 && cy <= 200) color = [255, 255, 255, alpha];
  // "Play / share" triangle inside the screen.
  const px = cx - 108;
  const py = cy - 114;
  if (px >= 0 && px <= 48 && Math.abs(py) <= 28 * (1 - px / 48)) color = [255, 255, 255, alpha];
  return color;
}

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0; // filter: none
  for (let x = 0; x < SIZE; x++) {
    const [r, g, b, a] = pixel(x, y);
    const o = y * (SIZE * 4 + 1) + 1 + x * 4;
    raw[o] = r;
    raw[o + 1] = g;
    raw[o + 2] = b;
    raw[o + 3] = a;
  }
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, png);
console.log(`wrote ${out}`);
