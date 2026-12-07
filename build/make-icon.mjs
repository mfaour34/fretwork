// Draws the app icon (build/icon.svg) into build/icon.png (512 px) and build/icon.ico
// (16-256 px) with no packages: the shapes are drawn with signed distances, PNG is
// written with node:zlib, and the ICO holds 32-bit bitmaps for the small sizes plus a PNG
// for 256 px (the classic layout, which Windows, rcedit and NSIS all read).
//
// Run from the repo root after changing the icon:  node build/make-icon.mjs

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const OUT = dirname(fileURLToPath(import.meta.url));
const MASTER = 512; // icon.svg's viewBox

const GROUND = [0x10, 0x12, 0x17]; // --color-ground
const BORDER = [0x2a, 0x2f, 0x3b]; // --color-line-strong
const AMBER = [0xf5, 0xb5, 0x44]; // --color-amber

// The header logo (24-unit viewBox) placed as in icon.svg: translate(49 31) scale(18).
const SCALE = 18;
const at = (x, y) => [49 + x * SCALE, 31 + y * SCALE];
const SEGMENTS = [
  [at(14, 4), at(20, 10)],
  [at(17, 7), at(8, 16)],
];
const CIRCLE = { c: at(7, 17), r: 4 * SCALE };
const STROKE_HALF = 1 * SCALE;

function segmentDistance(px, py, [[ax, ay], [bx, by]]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Signed distance to the rounded square (negative inside). */
function boxDistance(px, py) {
  const half = 252;
  const radius = 108;
  const qx = Math.abs(px - 256) - (half - radius);
  const qy = Math.abs(py - 256) - (half - radius);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

/** How much of a pixel of width `unit` lies inside `distance <= edge`. */
function cover(distance, edge, unit) {
  return Math.max(0, Math.min(1, (edge - distance) / unit + 0.5));
}

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** RGBA pixels, top row first. */
function render(size) {
  const unit = MASTER / size;
  // Keep the glyph's stroke at least 1.5 px wide at the smallest sizes.
  const strokeHalf = Math.max(STROKE_HALF, 0.75 * unit);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) * unit;
      const py = (y + 0.5) * unit;
      const box = boxDistance(px, py);
      const alpha = cover(box, 4, unit);
      let rgb = mix(GROUND, BORDER, cover(Math.abs(box), 4, unit));
      const glyph = Math.min(
        ...SEGMENTS.map((s) => segmentDistance(px, py, s)),
        Math.abs(Math.hypot(px - CIRCLE.c[0], py - CIRCLE.c[1]) - CIRCLE.r),
      );
      rgb = mix(rgb, AMBER, cover(glyph, strokeHalf, unit));
      const i = (y * size + x) * 4;
      pixels[i] = Math.round(rgb[0]);
      pixels[i + 1] = Math.round(rgb[1]);
      pixels[i + 2] = Math.round(rgb[2]);
      pixels[i + 3] = Math.round(alpha * 255);
    }
  }
  return pixels;
}

function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

function encodePng(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bits per channel
  header[9] = 6; // RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    rows[y * (size * 4 + 1)] = 0; // no filter
    rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A 32-bit ICO bitmap: header, BGRA rows bottom-up, then an all-zero AND mask. */
function encodeIcoBitmap(size, rgba) {
  const maskRow = Math.ceil(size / 32) * 4;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // colour rows + mask rows
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = ((size - 1 - y) * size + x) * 4;
      pixels[to] = rgba[from + 2];
      pixels[to + 1] = rgba[from + 1];
      pixels[to + 2] = rgba[from];
      pixels[to + 3] = rgba[from + 3];
    }
  }
  return Buffer.concat([header, pixels, Buffer.alloc(maskRow * size)]);
}

function encodeIco(sizes) {
  const images = sizes.map((size) => {
    const rgba = render(size);
    return { size, data: size >= 256 ? encodePng(size, rgba) : encodeIcoBitmap(size, rgba) };
  });
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const entry = 6 + 16 * i;
    header[entry] = size >= 256 ? 0 : size; // 0 means 256
    header[entry + 1] = size >= 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4); // planes
    header.writeUInt16LE(32, entry + 6); // bits per pixel
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

writeFileSync(join(OUT, 'icon.png'), encodePng(MASTER, render(MASTER)));
writeFileSync(join(OUT, 'icon.ico'), encodeIco([16, 20, 24, 32, 40, 48, 64, 128, 256]));
console.log('Wrote build/icon.png and build/icon.ico');
