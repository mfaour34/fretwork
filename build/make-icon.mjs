// Renders the app icon (build/icon.svg) into build/icon.png (512 px) and build/icon.ico
// (16-256 px). Playwright's Chromium (a dev dependency) draws the SVG onto a canvas at each
// size and hands back the RGBA pixels, so the icon is the drawing in icon.svg (with the two
// dark details pixel-placed at 16-24 px, see SMALL). PNG
// is written with node:zlib, and the ICO holds 32-bit bitmaps for the small sizes plus a PNG
// for 256 px (the classic layout, which Windows, rcedit and NSIS all read).
//
// Run from the repo root after changing the icon:  node build/make-icon.mjs
// (It needs Playwright's Chromium: npx playwright install chromium.)

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { chromium } from 'playwright';

const OUT = dirname(fileURLToPath(import.meta.url));
const MASTER = 512;
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

// At 16-24 px the dark sound hole (r 1.55) and bridge (1.1 wide) fall between pixels and
// come out as grey smudges. For those sizes the two dark details are swapped for hand-placed
// ones in pixel units, at the same spots: the hole on the pixel grid, the bridge as whole
// diagonal pixels. The tile and the cream guitar are still icon.svg's own shapes.
const DARK = '#3D2C20';
const DARK_DETAIL = new RegExp(`\\s*<(?:circle|path)\\b[^>]*"${DARK}"[^>]*/>`, 'gi');
const SMALL = {
  16: {
    hole: { x: 6, y: 8, size: 2 },
    bridge: [
      [4, 10],
      [5, 11],
    ],
  },
  20: {
    hole: { cx: 9, cy: 11, r: 1.35 },
    bridge: [
      [5, 12],
      [6, 13],
      [7, 14],
    ],
  },
  24: {
    hole: { cx: 10.5, cy: 13.5, r: 1.55 },
    bridge: [
      [6, 15],
      [7, 16],
      [8, 17],
    ],
  },
};

/** icon.svg as drawn at `size` px: the file itself, or the hand-tuned variant above. */
function svgFor(svg, size) {
  const tuned = SMALL[size];
  if (!tuned) return svg;
  const plain = svg.replace(DARK_DETAIL, '');
  if ((svg.match(DARK_DETAIL) ?? []).length !== 2) {
    throw new Error(`icon.svg changed: expected 2 ${DARK} details to retune for small sizes`);
  }
  const { hole, bridge } = tuned;
  const pixels = [
    ...bridge,
    ...(hole.size
      ? Array.from({ length: hole.size ** 2 }, (_, i) => [
          hole.x + (i % hole.size),
          hole.y + Math.floor(i / hole.size),
        ])
      : []),
  ];
  const detail =
    `<g fill="${DARK}" transform="scale(${24 / size})">` +
    (hole.r ? `<circle cx="${hole.cx}" cy="${hole.cy}" r="${hole.r}" />` : '') +
    `<g shape-rendering="crispEdges">` +
    pixels.map(([x, y]) => `<rect x="${x}" y="${y}" width="1" height="1" />`).join('') +
    `</g></g>`;
  return plain.replace('</svg>', `${detail}</svg>`);
}

/**
 * Playwright's own Chromium, or, when that revision has not been downloaded, the newest
 * Chromium another Playwright version left in the shared browser cache. Any recent build
 * draws an SVG the same way.
 */
async function launchChromium() {
  try {
    return await chromium.launch();
  } catch (error) {
    const cache =
      process.env.PLAYWRIGHT_BROWSERS_PATH ??
      (process.platform === 'win32'
        ? join(process.env.LOCALAPPDATA ?? homedir(), 'ms-playwright')
        : process.platform === 'darwin'
          ? join(homedir(), 'Library', 'Caches', 'ms-playwright')
          : join(homedir(), '.cache', 'ms-playwright'));
    const executable = existsSync(cache)
      ? readdirSync(cache)
          .filter((name) => /^chromium(_headless_shell)?-\d+$/.test(name))
          .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
          .flatMap((name) =>
            [
              'chrome-headless-shell-linux64/chrome-headless-shell',
              'chrome-headless-shell-win64/chrome-headless-shell.exe',
              'chrome-linux64/chrome',
              'chrome-linux/chrome',
              'chrome-win64/chrome.exe',
              'chrome-win/chrome.exe',
            ].map((file) => join(cache, name, file)),
          )
          .find((file) => existsSync(file))
      : undefined;
    if (!executable) throw error;
    console.log(`Playwright's Chromium is not installed; using ${executable}`);
    return chromium.launch({ executablePath: executable });
  }
}

/** RGBA pixels (top row first, not premultiplied) for icon.svg drawn at each size. */
async function renderAll(svg, sizes) {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    const jobs = sizes.map((size) => ({
      size,
      url: `data:image/svg+xml;base64,${Buffer.from(svgFor(svg, size)).toString('base64')}`,
    }));
    const images = await page.evaluate(async (jobs) => {
      const { document, Image } = globalThis; // this function runs in the page
      const drawn = [];
      for (const { size, url } of jobs) {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext('2d');
        // An SVG image is drawn as vectors at the target size, not scaled from a bitmap.
        context.drawImage(image, 0, 0, size, size);
        drawn.push(Array.from(context.getImageData(0, 0, size, size).data));
      }
      return drawn;
    }, jobs);
    return new Map(sizes.map((size, i) => [size, Buffer.from(images[i])]));
  } finally {
    await browser.close();
  }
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

function encodeIco(rendered) {
  const images = [...rendered].map(([size, rgba]) => ({
    size,
    data: size >= 256 ? encodePng(size, rgba) : encodeIcoBitmap(size, rgba),
  }));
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

const svg = readFileSync(join(OUT, 'icon.svg'), 'utf8');
const rendered = await renderAll(svg, [MASTER, ...ICO_SIZES]);
writeFileSync(join(OUT, 'icon.png'), encodePng(MASTER, rendered.get(MASTER)));
writeFileSync(
  join(OUT, 'icon.ico'),
  encodeIco(new Map(ICO_SIZES.map((size) => [size, rendered.get(size)]))),
);
console.log('Wrote build/icon.png and build/icon.ico');
