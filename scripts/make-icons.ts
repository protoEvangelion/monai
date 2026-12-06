/**
 * Generates every PWA raster asset from the Monai brand mark, so there are no
 * hand-exported binaries drifting out of date.
 *
 *   bun scripts/make-icons.ts
 *
 * The mark is the same one in `public/favicon.svg`: an indigo->purple tile with
 * a white "M". Everything is drawn here (rounded rect, gradient, stroked
 * polyline, anti-aliasing) and encoded to PNG with zlib, so the script has no
 * image dependency.
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

type RGB = [number, number, number];

const BRAND_FROM: RGB = [0x63, 0x66, 0xf1]; // #6366f1
const BRAND_TO: RGB = [0xa8, 0x55, 0xf7]; // #a855f7
const PAGE_BG: RGB = [0x0f, 0x0f, 0x17]; // #0f0f17

/** Polyline for the "M", in the 32x32 space favicon.svg uses. */
const M_POINTS: Array<[number, number]> = [
  [7, 23],
  [7, 10],
  [16, 19],
  [25, 10],
  [25, 23],
];
const M_STROKE = 3.2; // 32-space units

const root = resolve(import.meta.dir, "..");

function clamp01(value: number) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smoothstep(t: number) {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function mix(a: RGB, b: RGB, t: number) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ] as RGB;
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0
      ? 0
      : clamp01(((px - ax) * dx + (py - ay) * dy) / lengthSquared);
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

/** Anti-aliased coverage of the stroked "M" at a point, in 32-space units. */
function markCoverage(x: number, y: number) {
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < M_POINTS.length - 1; index += 1) {
    const [ax, ay] = M_POINTS[index];
    const [bx, by] = M_POINTS[index + 1];
    best = Math.min(best, distanceToSegment(x, y, ax, ay, bx, by));
  }
  const half = M_STROKE / 2;
  const feather = 0.28;
  return smoothstep((half + feather - best) / (2 * feather));
}

/** Coverage of a rounded rectangle covering [0,w]x[0,h]. */
function roundedCoverage(px: number, py: number, w: number, h: number, radius: number) {
  const cx = Math.min(Math.max(px, radius), w - radius);
  const cy = Math.min(Math.max(py, radius), h - radius);
  const distance = Math.hypot(px - cx, py - cy);
  if (px < 0 || py < 0 || px > w || py > h) return 0;
  return smoothstep(radius + 0.5 - distance);
}

type Pixel = (px: number, py: number) => [number, number, number, number];

function render(width: number, height: number, pixel: Pixel) {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixel(x + 0.5, y + 0.5);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = Math.round(clamp01(a / 255) * 255);
    }
  }
  return encodePng(width, height, data);
}

function icon(size: number, options: { maskable?: boolean } = {}) {
  const radius = options.maskable ? 0 : size * (7 / 32);
  // Maskable icons are cropped to a circle of 80% width, so the mark shrinks.
  const inset = size * (options.maskable ? 0.22 : 0.15);

  return render(size, size, (px, py) => {
    const [r, g, b] = mix(BRAND_FROM, BRAND_TO, (px / size + py / size) / 2);
    const inside = options.maskable ? 255 : roundedCoverage(px, py, size, size, radius) * 255;
    if (inside === 0) return [r, g, b, 0];

    const mark = markCoverage(
      (px - inset) / ((size - inset * 2) / 32),
      (py - inset) / ((size - inset * 2) / 32),
    );
    return [
      Math.round(r + (255 - r) * mark),
      Math.round(g + (255 - g) * mark),
      Math.round(b + (255 - b) * mark),
      inside,
    ];
  });
}

/** Launch image: dark page background with the tile centred. */
function splash(width: number, height: number) {
  const tile = Math.round(Math.min(width, height) * 0.28);
  const left = Math.round((width - tile) / 2);
  const top = Math.round((height - tile) / 2);
  const radius = tile * (7 / 32);
  const inset = tile * 0.15;

  return render(width, height, (px, py) => {
    const tx = px - left;
    const ty = py - top;
    const inside = roundedCoverage(tx, ty, tile, tile, radius);

    if (inside <= 0) return [PAGE_BG[0], PAGE_BG[1], PAGE_BG[2], 255];

    const [r, g, b] = mix(BRAND_FROM, BRAND_TO, (tx / tile + ty / tile) / 2);
    const mark = markCoverage(
      (tx - inset) / ((tile - inset * 2) / 32),
      (ty - inset) / ((tile - inset * 2) / 32),
    );
    const bg = PAGE_BG;
    return [
      Math.round(bg[0] + (r - bg[0]) * inside),
      Math.round(bg[1] + (g - bg[1]) * inside),
      Math.round(bg[2] + (b - bg[2]) * inside),
      255,
    ].map((value, index) =>
      index === 3 ? 255 : Math.round(value + (255 - value) * mark * inside),
    ) as [number, number, number, number];
  });
}

/* --- PNG encoding ------------------------------------------------------- */

function crc32(buffer: Buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(width: number, height: number, rgba: Buffer) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* --- Outputs ------------------------------------------------------------ */

/**
 * iOS picks a launch image by exact device metrics, so each entry needs the
 * pixel size AND the CSS size + pixel ratio of the device it belongs to.
 */
type SplashScreen = {
  width: number;
  height: number;
  cssWidth: number;
  cssHeight: number;
  ratio: number;
  orientation: "portrait" | "landscape";
};

const splashScreen = (
  cssWidth: number,
  cssHeight: number,
  ratio: number,
  orientation: "portrait" | "landscape" = "portrait",
): SplashScreen => ({
  width: orientation === "portrait" ? cssWidth * ratio : cssHeight * ratio,
  height: orientation === "portrait" ? cssHeight * ratio : cssWidth * ratio,
  cssWidth,
  cssHeight,
  ratio,
  orientation,
});

/** iPad first, then the phone sizes that would otherwise letterbox. */
const SPLASH_SCREENS: SplashScreen[] = [
  // iPad Pro 12.9"
  splashScreen(1024, 1366, 2),
  splashScreen(1024, 1366, 2, "landscape"),
  // iPad Pro 11" / Air 4-5
  splashScreen(834, 1194, 2),
  splashScreen(834, 1194, 2, "landscape"),
  // iPad Air 10.9" / iPad 10th gen
  splashScreen(820, 1180, 2),
  splashScreen(820, 1180, 2, "landscape"),
  // iPad 9.7" / iPad mini 5
  splashScreen(768, 1024, 2),
  splashScreen(768, 1024, 2, "landscape"),
  // iPad mini 6
  splashScreen(744, 1133, 2),
  splashScreen(744, 1133, 2, "landscape"),
  // iPhone Pro Max / Plus
  splashScreen(430, 932, 3),
  splashScreen(430, 932, 3, "landscape"),
  // iPhone Pro
  splashScreen(393, 852, 3),
  splashScreen(393, 852, 3, "landscape"),
  // iPhone 13/14
  splashScreen(390, 844, 3),
  // iPhone SE
  splashScreen(375, 667, 2),
];

const iconsDir = resolve(root, "public/icons");
const splashDir = resolve(root, "public/splash");
mkdirSync(iconsDir, { recursive: true });
mkdirSync(splashDir, { recursive: true });

const outputs: Array<[string, Buffer]> = [
  ["public/icons/icon-192.png", icon(192)],
  ["public/icons/icon-512.png", icon(512)],
  ["public/icons/icon-maskable-512.png", icon(512, { maskable: true })],
  ["public/icons/apple-touch-icon.png", icon(180, { maskable: true })],
];

for (const screen of SPLASH_SCREENS) {
  outputs.push([`public/splash/${screen.width}x${screen.height}.png`, splash(screen.width, screen.height)]);
}

for (const [file, data] of outputs) {
  writeFileSync(resolve(root, file), data);
}

// One source of truth for the <link rel="apple-touch-startup-image"> tags.
const generated = `// Generated by scripts/make-icons.ts. Do not edit by hand.
export type SplashScreenLink = {
  file: string;
  width: number;
  height: number;
  media: string;
};

export const SPLASH_SCREENS: SplashScreenLink[] = ${JSON.stringify(
  SPLASH_SCREENS.map((screen) => ({
    file: `/splash/${screen.width}x${screen.height}.png`,
    width: screen.width,
    height: screen.height,
    media:
      `(device-width: ${screen.cssWidth}px) and (device-height: ${screen.cssHeight}px) ` +
      `and (-webkit-device-pixel-ratio: ${screen.ratio}) and (orientation: ${screen.orientation})`,
  })),
  null,
  2,
)};
`;
writeFileSync(resolve(root, "src/lib/splash-screens.generated.ts"), generated);

const total = outputs.reduce((sum, [, data]) => sum + data.length, 0);
console.log(
  `icons: wrote ${outputs.length} files (${(total / 1024 / 1024).toFixed(1)} MB) ` +
    `covering ${SPLASH_SCREENS.length} launch images`,
);
