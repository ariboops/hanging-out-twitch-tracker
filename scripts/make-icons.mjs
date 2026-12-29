// Generates the app, tray and favicon PNGs with no image dependencies.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

const PURPLE = [112, 88, 245];
const VIOLET = [157, 92, 235];
const PINK = [255, 85, 126];

/** Sample one point in the icon. u and v run from -1 to 1. Returns [r,g,b,a] with a 0..1. */
function sample(u, v) {
  // Rounded-square background.
  const half = 0.93;
  const radius = 0.35;
  const qx = Math.abs(u) - (half - radius);
  const qy = Math.abs(v) - (half - radius);
  const boxDistance = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
  const alpha = clamp01(0.5 - boxDistance * 90);
  if (alpha <= 0) return [0, 0, 0, 0];

  const t = clamp01((u + v + 2) / 4);
  let color = t < 0.5 ? mix(PURPLE, VIOLET, t * 2) : mix(VIOLET, PINK, (t - 0.5) * 2);

  // Soft light orb in the top-right corner.
  const orbDistance = Math.hypot(u - 0.5, v + 0.55);
  const orb = clamp01(1 - orbDistance / 0.55) * 0.2;
  color = mix(color, [255, 255, 255], orb);

  // White heart. Implicit heart curve, y pointing up.
  const hx = u / 0.47;
  const hy = -(v + 0.06) / 0.47;
  const heart = Math.pow(hx * hx + hy * hy - 1, 3) - hx * hx * Math.pow(hy, 3);
  if (heart <= 0) color = [255, 255, 255];

  return [...color, alpha];
}

function makePng(size, sub = size >= 512 ? 2 : 3) {
  const rows = [];
  for (let y = 0; y < size; y += 1) {
    const row = Buffer.alloc(1 + size * 4);
    row[0] = 0;
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < sub; sy += 1) {
        for (let sx = 0; sx < sub; sx += 1) {
          const u = ((x + (sx + 0.5) / sub) / size) * 2 - 1;
          const v = ((y + (sy + 0.5) / sub) / size) * 2 - 1;
          const [sr, sg, sb, sa] = sample(u, v);
          r += sr * sa;
          g += sg * sa;
          b += sb * sa;
          a += sa;
        }
      }
      const count = sub * sub;
      const alpha = a / count;
      const offset = 1 + x * 4;
      if (alpha > 0) {
        row[offset] = Math.round(r / a);
        row[offset + 1] = Math.round(g / a);
        row[offset + 2] = Math.round(b / a);
        row[offset + 3] = Math.round(alpha * 255);
      }
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Windows .ico container with embedded PNG images. */
function makeIco(sizes) {
  const images = sizes.map((size) => ({ size, data: pngFor(size) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + images.length * 16;
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

/** macOS .icns container with PNG chunks for standard and Retina sizes. */
function makeIcns(entries) {
  const chunks = entries.map(([type, size]) => {
    const data = pngFor(size);
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, 'ascii');
    header.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([header, data]);
  });
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([header, body]);
}

const pngCache = new Map();
function pngFor(size) {
  if (!pngCache.has(size)) pngCache.set(size, makePng(size));
  return pngCache.get(size);
}

// electron/tray.png is a custom 32x32 tray asset, so this script does not generate it.
const targets = [
  ['electron/icon.png', 256],
  ['public/favicon.png', 64],
];

for (const [relativePath, size] of targets) {
  const output = path.join(ROOT, relativePath);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, pngFor(size));
  console.log(`Wrote ${relativePath} (${size}x${size})`);
}

// Installer icons. electron-builder reads these from build/.
const linuxSizes = [16, 32, 48, 64, 128, 256, 512, 1024];
for (const size of linuxSizes) {
  const relativePath = `build/icons/${size}x${size}.png`;
  fs.mkdirSync(path.dirname(path.join(ROOT, relativePath)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, relativePath), pngFor(size));
  console.log(`Wrote ${relativePath}`);
}

const buildIcon = path.join(ROOT, 'build/icon.png');
fs.mkdirSync(path.dirname(buildIcon), { recursive: true });
fs.writeFileSync(buildIcon, pngFor(512));
console.log('Wrote build/icon.png (512x512)');

const ico = makeIco([16, 32, 48, 64, 128, 256]);
fs.writeFileSync(path.join(ROOT, 'build/icon.ico'), ico);
console.log(`Wrote build/icon.ico (${ico.length} bytes)`);

const icns = makeIcns([
  ['icp4', 16],
  ['icp5', 32],
  ['icp6', 64],
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
  ['ic11', 32],
  ['ic12', 64],
  ['ic13', 256],
  ['ic14', 512],
]);
fs.writeFileSync(path.join(ROOT, 'build/icon.icns'), icns);
console.log(`Wrote build/icon.icns (${icns.length} bytes)`);
