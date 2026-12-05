// Draw the Cutest Puppy — entry for make.fun competition
// u-aff-the-assassin-draw-the-cutest-puppy-7b1e50d8
//
// A pure-TypeScript software rasterizer (no dependencies, no network).
// It draws one 1024x1024 cartoon puppy with signed-distance-field shapes
// and encodes the result as PNG with Node's built-in zlib.
//
// Usage: node main.ts   (writes /output/entry.png)

import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;

// ---------------------------------------------------------------------------
// Framebuffer (RGB, 8 bit per channel)
// ---------------------------------------------------------------------------

const img = new Uint8Array(W * H * 3);

type RGB = [number, number, number];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixColor(a: RGB, b: RGB, t: number): RGB {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/** Blend a solid colour over pixel (x, y) with coverage alpha 0..1. */
function blend(x: number, y: number, c: RGB, a: number): void {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  const i = (y * W + x) * 3;
  if (a >= 1) {
    img[i] = c[0];
    img[i + 1] = c[1];
    img[i + 2] = c[2];
    return;
  }
  img[i] = img[i] + (c[0] - img[i]) * a;
  img[i + 1] = img[i + 1] + (c[1] - img[i + 1]) * a;
  img[i + 2] = img[i + 2] + (c[2] - img[i + 2]) * a;
}

/** Edge anti-aliasing: signed distance d (negative inside) -> coverage. */
function edgeAlpha(d: number): number {
  return clamp01(0.5 - d / 1.4);
}

// ---------------------------------------------------------------------------
// Signed distance functions. Each returns the signed distance from (x, y)
// to the shape boundary (negative inside).
// ---------------------------------------------------------------------------

type Sdf = (x: number, y: number) => number;

function circleSdf(cx: number, cy: number, r: number): Sdf {
  return (x, y) => Math.hypot(x - cx, y - cy) - r;
}

function ellipseSdf(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotDeg = 0,
): Sdf {
  const rot = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(-rot);
  const sin = Math.sin(-rot);
  const minR = Math.min(rx, ry);
  return (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos;
    const qx = lx / rx;
    const qy = ly / ry;
    return (Math.hypot(qx, qy) - 1) * minR;
  };
}

function roundedRectSdf(
  cx: number,
  cy: number,
  hw: number,
  hh: number,
  r: number,
): Sdf {
  return (x, y) => {
    const qx = Math.abs(x - cx) - (hw - r);
    const qy = Math.abs(y - cy) - (hh - r);
    const ax = Math.max(qx, 0);
    const ay = Math.max(qy, 0);
    return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
  };
}

function segmentDist(
  x: number,
  y: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((x - x1) * dx + (y - y1) * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

function capsuleSdf(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: number,
): Sdf {
  return (x, y) => segmentDist(x, y, x1, y1, x2, y2) - r;
}

/** Rounded polygon: distance to the polygon outline, minus corner radius. */
function polygonSdf(points: Array<[number, number]>, r: number): Sdf {
  const n = points.length;
  return (x, y) => {
    let minD = Infinity;
    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      const d = segmentDist(x, y, xi, yi, xj, yj);
      if (d < minD) minD = d;
      if (yi > y !== yj > y) {
        const crossX = xi + ((y - yi) * (xj - xi)) / (yj - yi);
        if (x < crossX) inside = !inside;
      }
    }
    return (inside ? -minD : minD) - r;
  };
}

/** A stroke along a polyline: distance to the nearest segment, minus radius. */
function polylineSdf(points: Array<[number, number]>, r: number): Sdf {
  return (x, y) => {
    let minD = Infinity;
    for (let i = 0; i + 1 < points.length; i++) {
      const d = segmentDist(x, y, points[i][0], points[i][1], points[i + 1][0], points[i + 1][1]);
      if (d < minD) minD = d;
    }
    return minD - r;
  };
}

// ---------------------------------------------------------------------------
// Painting: rasterize one SDF shape into the framebuffer, clipped to its
// bounding box. `paint` fills; `paintOutline` paints a ring of `width`
// around the shape (call it first, then paint the fill on top).
// ---------------------------------------------------------------------------

interface BBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function paint(sdf: Sdf, box: BBox, color: RGB, alpha = 1): void {
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const x1 = Math.min(W - 1, Math.ceil(box.x1));
  const y1 = Math.min(H - 1, Math.ceil(box.y1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const a = edgeAlpha(sdf(x + 0.5, y + 0.5)) * alpha;
      if (a > 0) blend(x, y, color, a);
    }
  }
}

function paintOutline(
  sdf: Sdf,
  box: BBox,
  width: number,
  color: RGB,
  alpha = 1,
): void {
  const grown: BBox = {
    x0: box.x0 - width - 2,
    y0: box.y0 - width - 2,
    x1: box.x1 + width + 2,
    y1: box.y1 + width + 2,
  };
  const x0 = Math.max(0, Math.floor(grown.x0));
  const y0 = Math.max(0, Math.floor(grown.y0));
  const x1 = Math.min(W - 1, Math.ceil(grown.x1));
  const y1 = Math.min(H - 1, Math.ceil(grown.y1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = sdf(x + 0.5, y + 0.5);
      // Ring: inside the shape expanded by `width`, but outside the shape.
      const a = edgeAlpha(d - width) * (1 - edgeAlpha(d)) * alpha;
      if (a > 0) blend(x, y, color, a);
    }
  }
}

function circleBox(cx: number, cy: number, r: number): BBox {
  return { x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r };
}

function ellipseBox(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotDeg = 0,
): BBox {
  const rot = (rotDeg * Math.PI) / 180;
  const ex = Math.hypot(rx * Math.cos(rot), ry * Math.sin(rot));
  const ey = Math.hypot(rx * Math.sin(rot), ry * Math.cos(rot));
  return { x0: cx - ex, y0: cy - ey, x1: cx + ex, y1: cy + ey };
}

function pointsBox(points: Array<[number, number]>, pad: number): BBox {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [px, py] of points) {
    if (px < x0) x0 = px;
    if (py < y0) y0 = py;
    if (px > x1) x1 = px;
    if (py > y1) y1 = py;
  }
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

// ---------------------------------------------------------------------------
// PNG encoder (RGB, 8-bit, filter 0, zlib level 9) using Node built-ins only.
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0; // filter: none
    raw.set(img.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Palette — warm, soft, storybook colours.
// ---------------------------------------------------------------------------

const SKY_TOP: RGB = [255, 243, 214];
const SKY_BOTTOM: RGB = [255, 224, 178];
const SUN_GLOW: RGB = [255, 250, 220];
const CLOUD: RGB = [255, 255, 255];
const GRASS: RGB = [155, 208, 127];
const GRASS_DARK: RGB = [125, 186, 96];
const FUR: RGB = [242, 201, 143];
const FUR_LIGHT: RGB = [251, 238, 211];
const FUR_DARK: RGB = [176, 122, 69];
const EAR_BROWN: RGB = [138, 90, 51];
const EAR_INNER: RGB = [169, 116, 63];
const OUTLINE: RGB = [122, 74, 33];
const EYE_DARK: RGB = [43, 27, 18];
const NOSE_DARK: RGB = [58, 32, 22];
const MOUTH: RGB = [107, 66, 38];
const TONGUE: RGB = [255, 158, 176];
const TONGUE_LINE: RGB = [230, 110, 135];
const BLUSH: RGB = [255, 159, 180];
const BOW: RGB = [255, 127, 165];
const BOW_DARK: RGB = [224, 90, 130];
const COLLAR: RGB = [226, 74, 74];
const GOLD: RGB = [244, 196, 82];
const HEART: RGB = [255, 140, 160];
const FLOWER_PINK: RGB = [255, 170, 200];
const FLOWER_YELLOW: RGB = [255, 214, 110];
const FLOWER_WHITE: RGB = [255, 255, 255];
const FLOWER_CENTER: RGB = [255, 190, 60];

// ---------------------------------------------------------------------------
// Background: warm sky, sun glow, clouds, grassy hill, flowers, hearts.
// ---------------------------------------------------------------------------

function drawBackground(): void {
  // Vertical sky gradient with a soft sun glow in the upper left.
  for (let y = 0; y < H; y++) {
    const t = y / (H - 1);
    const base = mixColor(SKY_TOP, SKY_BOTTOM, t);
    for (let x = 0; x < W; x++) {
      const dSun = Math.hypot(x - 175, y - 150);
      const glow = Math.max(0, 1 - dSun / 300);
      const i = (y * W + x) * 3;
      img[i] = Math.min(255, base[0] + glow * glow * 26);
      img[i + 1] = Math.min(255, base[1] + glow * glow * 20);
      img[i + 2] = Math.min(255, base[2] + glow * glow * 12);
    }
  }

  // Sun: soft disc with a halo ring.
  paint(circleSdf(175, 150, 62), circleBox(175, 150, 62), [255, 236, 160], 0.95);
  paint(circleSdf(175, 150, 46), circleBox(175, 150, 46), [255, 226, 130], 1);

  // Puffy clouds: clusters of overlapping white ellipses.
  const clouds: Array<[number, number, number, number]> = [
    [820, 130, 95, 34],
    [880, 150, 70, 28],
    [760, 150, 60, 26],
    [150, 330, 80, 28],
    [205, 348, 58, 24],
    [105, 350, 48, 20],
  ];
  for (const [cx, cy, rx, ry] of clouds) {
    paint(ellipseSdf(cx, cy, rx, ry), ellipseBox(cx, cy, rx, ry), CLOUD, 0.92);
  }

  // Rolling grassy hill along the bottom.
  paint(
    ellipseSdf(512, 1180, 760, 330),
    { x0: -260, y0: 850, x1: 1284, y1: 1024 },
    GRASS,
    1,
  );
  // A darker second hill for depth, peeking from the left.
  paint(
    ellipseSdf(120, 1160, 420, 260),
    { x0: -320, y0: 900, x1: 560, y1: 1024 },
    GRASS_DARK,
    0.55,
  );

  // Grass blades along the hill's edge.
  for (let i = 0; i < 26; i++) {
    const gx = 30 + i * 38 + ((i * 37) % 17);
    const gy = 872 + ((i * 53) % 26);
    const hgt = 16 + ((i * 29) % 14);
    paint(
      polygonSdf(
        [
          [gx - 5, gy],
          [gx, gy - hgt],
          [gx + 5, gy],
        ],
        1.5,
      ),
      pointsBox(
        [
          [gx - 5, gy],
          [gx, gy - hgt],
          [gx + 5, gy],
        ],
        3,
      ),
      i % 3 === 0 ? GRASS_DARK : GRASS,
      1,
    );
  }
}

function drawFlower(cx: number, cy: number, s: number, petal: RGB): void {
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
    const px = cx + Math.cos(a) * s * 0.62;
    const py = cy + Math.sin(a) * s * 0.62;
    paint(circleSdf(px, py, s * 0.48), circleBox(px, py, s * 0.48), petal, 1);
  }
  paint(circleSdf(cx, cy, s * 0.42), circleBox(cx, cy, s * 0.42), FLOWER_CENTER, 1);
}

function drawHeart(cx: number, cy: number, s: number, color: RGB, alpha: number): void {
  paint(circleSdf(cx - s * 0.42, cy - s * 0.18, s * 0.48), circleBox(cx - s * 0.42, cy - s * 0.18, s * 0.48), color, alpha);
  paint(circleSdf(cx + s * 0.42, cy - s * 0.18, s * 0.48), circleBox(cx + s * 0.42, cy - s * 0.18, s * 0.48), color, alpha);
  paint(
    polygonSdf(
      [
        [cx - s * 0.86, cy - s * 0.05],
        [cx + s * 0.86, cy - s * 0.05],
        [cx, cy + s * 0.95],
      ],
      s * 0.08,
    ),
    pointsBox(
      [
        [cx - s * 0.86, cy - s * 0.05],
        [cx + s * 0.86, cy - s * 0.05],
        [cx, cy + s * 0.95],
      ],
      4,
    ),
    color,
    alpha,
  );
}

function drawDecorations(): void {
  // Floating hearts around the puppy.
  drawHeart(150, 560, 26, HEART, 0.9);
  drawHeart(880, 470, 22, HEART, 0.85);
  drawHeart(905, 640, 17, HEART, 0.8);
  drawHeart(120, 720, 16, HEART, 0.75);

  // Little flowers on the grass.
  drawFlower(120, 950, 16, FLOWER_PINK);
  drawFlower(905, 940, 15, FLOWER_YELLOW);
  drawFlower(855, 985, 13, FLOWER_WHITE);
  drawFlower(180, 995, 13, FLOWER_YELLOW);
  drawFlower(60, 890, 12, FLOWER_WHITE);
  drawFlower(960, 880, 12, FLOWER_PINK);
}

// ---------------------------------------------------------------------------
// The puppy — a sitting golden pup with floppy ears, huge sparkling eyes,
// a pink tongue peeking out, a red collar and a little bow.
// Drawn back to front so nearer parts overlap farther ones.
// ---------------------------------------------------------------------------

function drawPuppy(): void {
  // Soft ground shadow under the puppy.
  paint(
    ellipseSdf(512, 940, 250, 34),
    ellipseBox(512, 940, 250, 34),
    [90, 60, 30],
    0.18,
  );

  // Wagging tail, sticking out to the right.
  const tailSdf = capsuleSdf(690, 830, 800, 745, 30);
  paintOutline(tailSdf, { x0: 650, y0: 700, x1: 840, y1: 875 }, 5, OUTLINE);
  paint(tailSdf, { x0: 650, y0: 700, x1: 840, y1: 875 }, EAR_BROWN, 1);
  paint(circleSdf(802, 743, 26), circleBox(802, 743, 26), FUR_LIGHT, 1);

  // Sitting body.
  const bodySdf = ellipseSdf(512, 805, 195, 150);
  const bodyBox = ellipseBox(512, 805, 195, 150);
  paintOutline(bodySdf, bodyBox, 5, OUTLINE);
  paint(bodySdf, bodyBox, FUR, 1);
  // Cream belly patch.
  const bellySdf = ellipseSdf(512, 845, 118, 92);
  paint(bellySdf, ellipseBox(512, 845, 118, 92), FUR_LIGHT, 1);

  // Back paws peeking out at the sides of the body.
  for (const px of [352, 672]) {
    const pawSdf = ellipseSdf(px, 912, 56, 30);
    paintOutline(pawSdf, ellipseBox(px, 912, 56, 30), 4, OUTLINE);
    paint(pawSdf, ellipseBox(px, 912, 56, 30), FUR_LIGHT, 1);
  }

  // Front legs with little paws, planted in front of the body.
  for (const px of [448, 576]) {
    const legSdf = roundedRectSdf(px, 862, 44, 62, 22);
    const legBox = { x0: px - 46, y0: 798, x1: px + 46, y1: 926 };
    paintOutline(legSdf, legBox, 4, OUTLINE);
    paint(legSdf, legBox, FUR, 1);
    // Toe lines on each front paw.
    for (const off of [-14, 14]) {
      paint(
        capsuleSdf(px + off, 905, px + off, 922, 2.5),
        { x0: px + off - 4, y0: 902, x1: px + off + 4, y1: 925 },
        MOUTH,
        0.85,
      );
    }
  }

  // Red collar, drawn before the head so the head overlaps its top.
  const collarSdf = ellipseSdf(512, 668, 168, 42);
  paint(collarSdf, ellipseBox(512, 668, 168, 42), COLLAR, 1);
  paint(
    ellipseSdf(512, 660, 168, 42),
    ellipseBox(512, 660, 168, 42),
    [240, 110, 110],
    0.5,
  );

  // Floppy ears, hanging down beside the head.
  for (const side of [-1, 1]) {
    const ecx = 512 + side * 212;
    const earSdf = ellipseSdf(ecx, 490, 76, 152, side * 16);
    const earBox = ellipseBox(ecx, 490, 76, 152, side * 16);
    paintOutline(earSdf, earBox, 5, OUTLINE);
    paint(earSdf, earBox, EAR_BROWN, 1);
    // Lighter inner ear.
    const innerSdf = ellipseSdf(ecx + side * 6, 520, 44, 96, side * 16);
    paint(innerSdf, ellipseBox(ecx + side * 6, 520, 44, 96, side * 16), EAR_INNER, 1);
  }

  // Big round head.
  const headSdf = circleSdf(512, 470, 232);
  const headBox = circleBox(512, 470, 232);
  paintOutline(headSdf, headBox, 5, OUTLINE);
  paint(headSdf, headBox, FUR, 1);

  // Forehead tuft: three little bumps of fur on top.
  for (const [tx, ty, tr] of [
    [468, 248, 26],
    [512, 236, 30],
    [556, 248, 26],
  ] as Array<[number, number, number]>) {
    paint(circleSdf(tx, ty, tr), circleBox(tx, ty, tr), FUR, 1);
  }

  // Brown patch over the left eye (the puppy's right eye).
  const patchSdf = ellipseSdf(424, 432, 96, 106, -12);
  const patchBox = ellipseBox(424, 432, 96, 106, -12);
  paintOutline(patchSdf, patchBox, 4, [94, 58, 26]);
  paint(patchSdf, patchBox, FUR_DARK, 1);

  // Collar tag, hanging just below the chin.
  paint(circleSdf(512, 716, 22), circleBox(512, 716, 22), GOLD, 1);
  paint(
    circleSdf(512, 716, 22),
    circleBox(512, 716, 22),
    [200, 150, 40],
    0.0,
  );
  paint(
    capsuleSdf(512, 700, 512, 716, 3),
    { x0: 506, y0: 698, x1: 518, y1: 718 },
    [200, 150, 40],
    1,
  );
  drawHeart(512, 716, 11, [226, 74, 74], 1);

  // Little pink bow on the right ear.
  const bowX = 742;
  const bowY = 330;
  paint(
    polygonSdf(
      [
        [bowX - 8, bowY],
        [bowX - 52, bowY - 26],
        [bowX - 52, bowY + 26],
      ],
      6,
    ),
    pointsBox(
      [
        [bowX - 8, bowY],
        [bowX - 52, bowY - 26],
        [bowX - 52, bowY + 26],
      ],
      8,
    ),
    BOW,
    1,
  );
  paint(
    polygonSdf(
      [
        [bowX + 8, bowY],
        [bowX + 52, bowY - 26],
        [bowX + 52, bowY + 26],
      ],
      6,
    ),
    pointsBox(
      [
        [bowX + 8, bowY],
        [bowX + 52, bowY - 26],
        [bowX + 52, bowY + 26],
      ],
      8,
    ),
    BOW,
    1,
  );
  paint(circleSdf(bowX, bowY, 13), circleBox(bowX, bowY, 13), BOW_DARK, 1);

  // Blush cheeks.
  paint(circleSdf(366, 556, 42), circleBox(366, 556, 42), BLUSH, 0.5);
  paint(circleSdf(658, 556, 42), circleBox(658, 556, 42), BLUSH, 0.5);

  // Cream muzzle.
  const muzzleSdf = ellipseSdf(512, 548, 106, 74);
  paint(muzzleSdf, ellipseBox(512, 548, 106, 74), FUR_LIGHT, 1);

  // Pink tongue peeking out below the muzzle.
  const tongueSdf = ellipseSdf(512, 634, 34, 44);
  paintOutline(tongueSdf, ellipseBox(512, 634, 34, 44), 3, MOUTH);
  paint(tongueSdf, ellipseBox(512, 634, 34, 44), TONGUE, 1);
  paint(
    capsuleSdf(512, 606, 512, 664, 3),
    { x0: 506, y0: 604, x1: 518, y1: 666 },
    TONGUE_LINE,
    0.9,
  );

  // Big shiny nose.
  const noseSdf = polygonSdf(
    [
      [468, 498],
      [556, 498],
      [512, 544],
    ],
    12,
  );
  const noseBox = pointsBox(
    [
      [468, 498],
      [556, 498],
      [512, 544],
    ],
    14,
  );
  paint(noseSdf, noseBox, NOSE_DARK, 1);
  paint(
    ellipseSdf(494, 508, 14, 8, -18),
    ellipseBox(494, 508, 14, 8, -18),
    [255, 255, 255],
    0.75,
  );

  // Mouth: a little "w" under the nose, drawn over the muzzle and tongue.
  paint(
    polylineSdf(
      [
        [512, 544],
        [512, 566],
        [494, 584],
        [472, 588],
      ],
      5,
    ),
    pointsBox(
      [
        [512, 544],
        [512, 566],
        [494, 584],
        [472, 588],
      ],
      7,
    ),
    MOUTH,
    1,
  );
  paint(
    polylineSdf(
      [
        [512, 544],
        [512, 566],
        [530, 584],
        [552, 588],
      ],
      5,
    ),
    pointsBox(
      [
        [512, 544],
        [512, 566],
        [530, 584],
        [552, 588],
      ],
      7,
    ),
    MOUTH,
    1,
  );

  // Huge round eyes with sparkling highlights.
  for (const ex of [430, 594]) {
    paint(circleSdf(ex, 448, 41), circleBox(ex, 448, 41), EYE_DARK, 1);
    paint(circleSdf(ex - 14, 432, 15), circleBox(ex - 14, 432, 15), [255, 255, 255], 1);
    paint(circleSdf(ex + 16, 463, 7), circleBox(ex + 16, 463, 7), [255, 255, 255], 0.9);
  }

  // Raised happy eyebrows.
  paint(
    polylineSdf(
      [
        [392, 392],
        [414, 378],
        [442, 374],
        [466, 382],
      ],
      7,
    ),
    pointsBox(
      [
        [392, 392],
        [414, 378],
        [442, 374],
        [466, 382],
      ],
      9,
    ),
    EAR_BROWN,
    1,
  );
  paint(
    polylineSdf(
      [
        [558, 382],
        [582, 374],
        [610, 378],
        [632, 392],
      ],
      7,
    ),
    pointsBox(
      [
        [558, 382],
        [582, 374],
        [610, 378],
        [632, 392],
      ],
      9,
    ),
    EAR_BROWN,
    1,
  );
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------

function main(): void {
  drawBackground();
  drawPuppy();
  drawDecorations();
  const png = encodePng();
  mkdirSync("/output", { recursive: true });
  writeFileSync("/output/entry.png", png);
  console.log(`wrote /output/entry.png (${png.length} bytes, ${W}x${H})`);
}

main();
