// Tiny Robot Coffee Buddy — a program that draws one square PNG picture of
// the cutest tiny robot buddy holding a cup of coffee, entirely in code.
//
// No dependencies, no network, no files read, no randomness, no clock: the
// same program always writes the same bytes. The picture is rasterised by a
// small signed-distance-field renderer at 2x supersampling, downsampled to
// 1024x1024, and encoded as a deterministic PNG with node:zlib.
//
// Output: /output/entry.png (only the contents of /output are cleared,
// never the directory itself).

import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import * as crypto from "node:crypto";

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

const OUT = 1024; // output size in pixels (square)
const SS = 2; // supersampling factor
const W = OUT * SS; // buffer size
const AA = 1.6; // antialiasing edge width, in buffer pixels

type RGB = [number, number, number];

const buf = new Uint8ClampedArray(W * W * 4);

function hex(h: string): RGB {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Coverage of a signed distance: 1 deep inside, 0 outside, smooth edge.
function cov(d: number): number {
  return clamp(0.5 - d / AA, 0, 1);
}

// Optional clip: a signed-distance function; shapes only paint where it
// is negative (inside). Used for shading that must stay inside a body part.
let clipFn: ((x: number, y: number) => number) | null = null;

function withClip(fn: ((x: number, y: number) => number) | null, body: () => void): void {
  const prev = clipFn;
  clipFn = fn;
  body();
  clipFn = prev;
}

function blend(bx: number, by: number, c: RGB, a: number): void {
  if (a <= 0) return;
  const i = (by * W + bx) * 4;
  const inv = 1 - a;
  buf[i] = c[0] * a + buf[i] * inv;
  buf[i + 1] = c[1] * a + buf[i + 1] * inv;
  buf[i + 2] = c[2] * a + buf[i + 2] * inv;
  buf[i + 3] = 255;
}

// Fill every buffer pixel whose signed distance (in logical units) is
// negative, with antialiasing. bbox is the shape's bounding box in logical
// units, padded by the caller.
function fillSdf(
  minX: number, minY: number, maxX: number, maxY: number,
  c: RGB, alpha: number,
  sdf: (x: number, y: number) => number,
): void {
  const x0 = Math.max(0, Math.floor(minX * SS));
  const y0 = Math.max(0, Math.floor(minY * SS));
  const x1 = Math.min(W - 1, Math.ceil(maxX * SS));
  const y1 = Math.min(W - 1, Math.ceil(maxY * SS));
  for (let by = y0; by <= y1; by++) {
    const y = (by + 0.5) / SS;
    for (let bx = x0; bx <= x1; bx++) {
      const x = (bx + 0.5) / SS;
      let d = sdf(x, y);
      if (clipFn) d = Math.max(d, clipFn(x, y));
      const a = cov(d) * alpha;
      if (a > 0) blend(bx, by, c, a);
    }
  }
}

// ---------------------------------------------------------------------------
// Signed distance helpers (all in logical 1024-space)
// ---------------------------------------------------------------------------

function sdCircle(px: number, py: number, cx: number, cy: number, r: number): number {
  return Math.hypot(px - cx, py - cy) - r;
}

function sdEllipse(
  px: number, py: number, cx: number, cy: number,
  rx: number, ry: number, rot: number,
): number {
  const dx = px - cx;
  const dy = py - cy;
  const co = Math.cos(rot);
  const si = Math.sin(rot);
  const lx = dx * co + dy * si;
  const ly = -dx * si + dy * co;
  const qx = lx / rx;
  const qy = ly / ry;
  return (Math.hypot(qx, qy) - 1) * Math.min(rx, ry);
}

function sdRoundRect(
  px: number, py: number, cx: number, cy: number,
  hw: number, hh: number, r: number,
): number {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdCapsule(
  px: number, py: number,
  ax: number, ay: number, bx: number, by: number, r: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t)) - r;
}

// ---------------------------------------------------------------------------
// Shape primitives (outline = a slightly larger copy drawn first)
// ---------------------------------------------------------------------------

function circle(cx: number, cy: number, r: number, c: RGB, alpha = 1): void {
  fillSdf(cx - r - 2, cy - r - 2, cx + r + 2, cy + r + 2, c, alpha,
    (x, y) => sdCircle(x, y, cx, cy, r));
}

function outlinedCircle(cx: number, cy: number, r: number, fill: RGB, outline: RGB, ow: number): void {
  circle(cx, cy, r + ow, outline);
  circle(cx, cy, r, fill);
}

function ellipse(
  cx: number, cy: number, rx: number, ry: number, c: RGB,
  alpha = 1, rot = 0,
): void {
  fillSdf(cx - rx - 3, cy - ry - 3, cx + rx + 3, cy + ry + 3, c, alpha,
    (x, y) => sdEllipse(x, y, cx, cy, rx, ry, rot));
}

function outlinedEllipse(
  cx: number, cy: number, rx: number, ry: number,
  fill: RGB, outline: RGB, ow: number, rot = 0,
): void {
  ellipse(cx, cy, rx + ow, ry + ow, outline, 1, rot);
  ellipse(cx, cy, rx, ry, fill, 1, rot);
}

function roundRect(
  x: number, y: number, w: number, h: number, r: number, c: RGB, alpha = 1,
): void {
  const cx = x + w / 2;
  const cy = y + h / 2;
  fillSdf(x - 2, y - 2, x + w + 2, y + h + 2, c, alpha,
    (px, py) => sdRoundRect(px, py, cx, cy, w / 2, h / 2, r));
}

function outlinedRoundRect(
  x: number, y: number, w: number, h: number, r: number,
  fill: RGB, outline: RGB, ow: number,
): void {
  roundRect(x - ow, y - ow, w + ow * 2, h + ow * 2, r + ow, outline);
  roundRect(x, y, w, h, r, fill);
}

function capsule(
  ax: number, ay: number, bx: number, by: number, r: number, c: RGB, alpha = 1,
): void {
  const minX = Math.min(ax, bx) - r - 2;
  const minY = Math.min(ay, by) - r - 2;
  const maxX = Math.max(ax, bx) + r + 2;
  const maxY = Math.max(ay, by) + r + 2;
  fillSdf(minX, minY, maxX, maxY, c, alpha,
    (x, y) => sdCapsule(x, y, ax, ay, bx, by, r));
}

function outlinedCapsule(
  ax: number, ay: number, bx: number, by: number, r: number,
  fill: RGB, outline: RGB, ow: number,
): void {
  capsule(ax, ay, bx, by, r + ow, outline);
  capsule(ax, ay, bx, by, r, fill);
}

// Filled polygon (even-odd) with antialiased edges.
function polygon(pts: Array<[number, number]>, c: RGB, alpha = 1): void {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  const n = pts.length;
  const sdf = (x: number, y: number): number => {
    let minD = Infinity;
    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      const ex = xj - xi;
      const ey = yj - yi;
      const len2 = ex * ex + ey * ey;
      let t = len2 === 0 ? 0 : ((x - xi) * ex + (y - yi) * ey) / len2;
      t = clamp(t, 0, 1);
      const d = Math.hypot(x - (xi + ex * t), y - (yi + ey * t));
      if (d < minD) minD = d;
      if ((yi > y) !== (yj > y)) {
        const xInt = xi + ((y - yi) * ex) / ey;
        if (x < xInt) inside = !inside;
      }
    }
    return inside ? -minD : minD;
  };
  fillSdf(minX - 2, minY - 2, maxX + 2, maxY + 2, c, alpha, sdf);
}

function outlinedPolygon(pts: Array<[number, number]>, fill: RGB, outline: RGB, ow: number): void {
  // Outline by stroking every edge as a capsule, then filling.
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % pts.length];
    capsule(ax, ay, bx, by, ow, outline);
  }
  polygon(pts, fill);
}

// Sample a quadratic bezier into a polyline.
function quadPoints(
  ax: number, ay: number, cx: number, cy: number,
  bx: number, by: number, steps: number,
): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    pts.push([
      u * u * ax + 2 * u * t * cx + t * t * bx,
      u * u * ay + 2 * u * t * cy + t * t * by,
    ]);
  }
  return pts;
}

// Stroke a polyline as a chain of capsules (round joins).
function strokePolyline(
  pts: Array<[number, number]>, r: number, c: RGB, alpha = 1,
): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    capsule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], r, c, alpha);
  }
}

// Heart shape from the classic parametric curve, centred at (cx, cy),
// scaled so the heart is about `size` wide.
function heartPoints(cx: number, cy: number, size: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const s = size / 32;
  for (let i = 0; i < 48; i++) {
    const t = (i / 48) * Math.PI * 2;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    pts.push([cx + x * s, cy - y * s + size * 0.06]);
  }
  return pts;
}

// Four-point sparkle (star) centred at (cx, cy).
function sparklePoints(cx: number, cy: number, r: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.22;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}

// ---------------------------------------------------------------------------
// Deterministic PNG encoder (RGB, per-row filter selection, zlib level 9)
// ---------------------------------------------------------------------------

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

// Downsample the 2x buffer to 1024x1024 RGB and encode as PNG.
function encodePng(): Buffer {
  const rowBytes = OUT * 3;
  const raw = Buffer.alloc(OUT * (rowBytes + 1));
  for (let y = 0; y < OUT; y++) {
    const row = Buffer.alloc(rowBytes);
    for (let x = 0; x < OUT; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const i = (((y * SS + dy) * W) + (x * SS + dx)) * 4;
          r += buf[i]; g += buf[i + 1]; b += buf[i + 2];
        }
      }
      const o = x * 3;
      row[o] = Math.round(r / (SS * SS));
      row[o + 1] = Math.round(g / (SS * SS));
      row[o + 2] = Math.round(b / (SS * SS));
    }
    // Pick the filter (0..4) whose signed bytes sum smallest in magnitude.
    let bestFilter = 0;
    let bestScore = Infinity;
    let bestRow: Buffer = row;
    const prev = y === 0 ? null : raw.subarray((y - 1) * (rowBytes + 1) + 1, y * (rowBytes + 1));
    for (let f = 0; f <= 4; f++) {
      const fr = Buffer.alloc(rowBytes);
      let score = 0;
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= 3 ? row[i - 3] : 0;
        const up = prev ? prev[i] : 0;
        const upLeft = i >= 3 && prev ? prev[i - 3] : 0;
        let pred = 0;
        if (f === 1) pred = left;
        else if (f === 2) pred = up;
        else if (f === 3) pred = (left + up) >> 1;
        else if (f === 4) pred = paeth(left, up, upLeft);
        const v = (row[i] - pred) & 255;
        fr[i] = v;
        score += Math.abs(v < 128 ? v : v - 256);
      }
      if (score < bestScore) {
        bestScore = score;
        bestFilter = f;
        bestRow = fr;
      }
    }
    const off = y * (rowBytes + 1);
    raw[off] = bestFilter;
    bestRow.copy(raw, off + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(OUT, 0);
  ihdr.writeUInt32BE(OUT, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Palette (warm, cozy; sage + cream + terracotta — unlike the field)
// ---------------------------------------------------------------------------

const P = {
  bgEdge: hex("#FFF6DC"),
  bgMid: hex("#FFE9C4"),
  bgCenter: hex("#FFD2A0"),
  vignette: hex("#F2C184"),
  outline: hex("#4A3226"),
  sage: hex("#8FB996"),
  sageMid: hex("#6FA287"),
  sageDark: hex("#4E7F66"),
  sageLine: hex("#3B5C48"),
  leaf: hex("#5E9B6A"),
  leafDark: hex("#47824F"),
  cream: hex("#FFF8E7"),
  creamShade: hex("#F2DFB8"),
  terra: hex("#D96C3F"),
  terraDark: hex("#B44E28"),
  terraLight: hex("#F0935F"),
  coffee: hex("#3A2415"),
  coffeeMid: hex("#7A4A26"),
  latte: hex("#F5E3C0"),
  eyeDark: hex("#2E2118"),
  amber: hex("#E8A33D"),
  amberDeep: hex("#C77F1A"),
  blush: hex("#F2A0A0"),
  mouth: hex("#5A2E1E"),
  tongue: hex("#F28B8B"),
  bean: hex("#6B3F22"),
  beanDark: hex("#4A2A15"),
  heart: hex("#E87A5D"),
  gold: hex("#FFD166"),
  white: hex("#FFFFFF"),
  shadow: hex("#C98F5A"),
};

// ---------------------------------------------------------------------------
// Scene — Pip, the sprout robot, holding a terracotta cup of coffee
// ---------------------------------------------------------------------------

const OW = 6; // outline weight (logical px)

function drawBackground(): void {
  // Warm radial glow: peach at the centre behind the robot, cream at the edges.
  for (let by = 0; by < W; by++) {
    const y = (by + 0.5) / SS;
    const dy = (y - 470) / 760;
    for (let bx = 0; bx < W; bx++) {
      const x = (bx + 0.5) / SS;
      const dx = (x - 512) / 760;
      const t = clamp(Math.hypot(dx, dy), 0, 1);
      let c = t < 0.55
        ? mix(P.bgCenter, P.bgMid, t / 0.55)
        : mix(P.bgMid, P.bgEdge, (t - 0.55) / 0.45);
      // Gentle vignette in the far corners.
      const v = clamp((t - 0.78) / 0.27, 0, 1);
      if (v > 0) c = mix(c, P.vignette, v * 0.35);
      const i = (by * W + bx) * 4;
      buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = 255;
    }
  }
  // A few very soft pale dots for a handmade-paper feel.
  const dots: Array<[number, number, number]> = [
    [180, 260, 26], [845, 210, 20], [130, 480, 16], [905, 470, 22],
    [250, 880, 18], [790, 920, 14], [512, 90, 16],
  ];
  for (const [x, y, r] of dots) circle(x, y, r, P.bgMid, 0.35);
}

function drawGroundShadow(): void {
  ellipse(512, 922, 205, 26, P.shadow, 0.20);
  ellipse(512, 920, 170, 20, P.shadow, 0.22);
  ellipse(512, 918, 135, 15, P.shadow, 0.24);
}

function drawCoffeeBean(cx: number, cy: number, r: number, rot: number, alpha = 1): void {
  outlinedEllipse(cx, cy, r, r * 0.72, P.bean, P.beanDark, 3, rot);
  // Centre crease: an S-curve across the bean.
  const pts = quadPoints(
    cx - r * 0.45, cy + r * 0.55, cx + r * 0.35, cy, cx + r * 0.45, cy - r * 0.55, 12,
  );
  const co = Math.cos(rot);
  const si = Math.sin(rot);
  const rotPts = pts.map(([x, y]) => {
    const dx = x - cx;
    const dy = y - cy;
    return [cx + dx * co - dy * si, cy + dx * si + dy * co] as [number, number];
  });
  strokePolyline(rotPts, 3.5, P.beanDark, alpha);
}

function drawFloatingBits(): void {
  // Coffee beans drifting at the edges, away from the face and cup.
  drawCoffeeBean(170, 190, 24, 0.6);
  drawCoffeeBean(855, 175, 22, -0.5);
  drawCoffeeBean(140, 620, 26, 1.0);
  drawCoffeeBean(885, 610, 24, -0.8);
  drawCoffeeBean(815, 885, 20, 0.2);
  // Tiny terracotta hearts.
  polygon(heartPoints(235, 495, 34), P.heart);
  polygon(heartPoints(790, 490, 30), P.heart);
  polygon(heartPoints(690, 135, 26), P.heart);
  // Gold four-point sparkles.
  polygon(sparklePoints(300, 250, 20), P.gold);
  polygon(sparklePoints(720, 240, 17), P.gold);
  polygon(sparklePoints(830, 760, 16), P.gold);
  polygon(sparklePoints(190, 800, 15), P.gold);
  polygon(sparklePoints(512, 118, 14), P.gold);
}

function drawFeet(): void {
  outlinedEllipse(430, 878, 52, 30, P.sage, P.outline, OW);
  outlinedEllipse(594, 878, 52, 30, P.sage, P.outline, OW);
  // Sole shading.
  ellipse(430, 890, 40, 16, P.sageDark, 0.5);
  ellipse(594, 890, 40, 16, P.sageDark, 0.5);
}

function drawBody(): void {
  outlinedRoundRect(340, 545, 344, 335, 130, P.sage, P.outline, OW);
  // Cel shading, clipped to the body.
  withClip((x, y) => sdRoundRect(x, y, 512, 712, 172, 167, 130), () => {
    ellipse(640, 830, 130, 110, P.sageDark, 0.35);
    ellipse(400, 610, 110, 70, P.white, 0.18);
  });
  // Cream belly panel peeking out at the sides of the cup.
  // Two small buttons on the belly, clear of the cup.
  outlinedCircle(402, 790, 9, P.sageMid, P.outline, 3);
  outlinedCircle(622, 790, 9, P.sageMid, P.outline, 3);
}

function drawArms(): void {
  outlinedCapsule(352, 690, 430, 770, 26, P.sage, P.outline, OW);
  outlinedCapsule(672, 690, 594, 770, 26, P.sage, P.outline, OW);
}

function drawCup(): void {
  // Handle (right side), drawn before the mug body, reaching clear of the
  // right hand so it stays visible.
  outlinedCapsule(594, 740, 656, 778, 13, P.terra, P.outline, OW);
  outlinedCapsule(656, 778, 594, 816, 13, P.terra, P.outline, OW);
  // Mug body.
  outlinedRoundRect(430, 700, 164, 146, 24, P.terra, P.outline, OW);
  // Cream band with a little heart, clipped to the mug.
  withClip((x, y) => sdRoundRect(x, y, 512, 773, 82, 73, 24), () => {
    roundRect(430, 762, 164, 32, 0, P.cream);
    polygon(heartPoints(512, 778, 26), P.terraDark);
    // Lower shading.
    ellipse(580, 845, 90, 50, P.terraDark, 0.3);
  });
  // Coffee surface (the latte heart is drawn after the steam, so the steam
  // rises behind it instead of crossing it).
  outlinedEllipse(512, 702, 88, 20, P.coffee, P.outline, 4);
  ellipse(512, 701, 76, 15, P.coffeeMid, 0.55);
  // Highlight on the mug's upper left.
  ellipse(462, 730, 22, 34, P.terraLight, 0.5);
}

function drawLatteHeart(): void {
  polygon(heartPoints(512, 700, 36), P.latte);
}

function drawHands(): void {
  // Cream mitten hands gripping the cup from the sides.
  outlinedCircle(446, 778, 40, P.cream, P.outline, OW);
  outlinedCircle(578, 778, 40, P.cream, P.outline, OW);
  // Finger bumps on the cup.
  for (const fy of [756, 778, 800]) {
    circle(472, fy, 10, P.cream);
    circle(552, fy, 10, P.cream);
  }
  // Finger separations.
  capsule(468, 767, 480, 767, 2.5, P.outline, 0.8);
  capsule(468, 789, 480, 789, 2.5, P.outline, 0.8);
  capsule(544, 767, 556, 767, 2.5, P.outline, 0.8);
  capsule(544, 789, 556, 789, 2.5, P.outline, 0.8);
}

function drawSteam(): void {
  // Three soft curling ribbons, fading as they rise. They stay short and
  // narrow so they never reach the bow tie above the cup.
  const curls: Array<{ x: number; bend: number; top: number }> = [
    { x: 478, bend: -18, top: 640 },
    { x: 512, bend: 16, top: 632 },
    { x: 546, bend: -14, top: 642 },
  ];
  for (const c of curls) {
    const pts = quadPoints(c.x, 706, c.x + c.bend, 672, c.x - c.bend * 0.4, c.top, 14);
    for (let i = 0; i + 1 < pts.length; i++) {
      const t = i / (pts.length - 1);
      capsule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1],
        7 - t * 3.5, P.cream, 0.5 * (1 - t * 0.55));
    }
  }
}

function drawAntenna(): void {
  // Short stem rising from the top of the head, tipped with a sprout.
  capsule(512, 205, 512, 148, 7, P.sageLine);
  // Two fresh leaves.
  ellipse(487, 138, 26, 13, P.leaf, 1, -0.6);
  ellipse(537, 138, 26, 13, P.leaf, 1, 0.6);
  ellipse(487, 138, 26, 13, P.leafDark, 0.25, -0.6);
  ellipse(493, 132, 12, 6, P.white, 0.35, -0.6);
}

function drawHead(): void {
  // Ears (headphone caps) behind the head.
  outlinedCircle(322, 385, 36, P.sage, P.outline, OW);
  outlinedCircle(702, 385, 36, P.sage, P.outline, OW);
  circle(322, 385, 20, P.cream);
  circle(702, 385, 20, P.cream);
  // Head.
  outlinedCircle(512, 385, 190, P.sage, P.outline, OW);
  // Cel shading + highlight, clipped to the head.
  withClip((x, y) => sdCircle(x, y, 512, 385, 190), () => {
    ellipse(645, 505, 110, 90, P.sageDark, 0.28);
    ellipse(420, 295, 95, 55, P.white, 0.20);
  });
  // Cream face panel.
  outlinedEllipse(512, 440, 158, 145, P.cream, P.outline, 5);
  // Golden jewel where the antenna meets the head.
  outlinedCircle(512, 198, 12, P.gold, P.outline, 4);
}

function drawEye(cx: number, cy: number): void {
  outlinedCircle(cx, cy, 48, P.amber, P.outline, 5);
  circle(cx, cy, 46, P.amber);
  // Amber iris shading.
  ellipse(cx, cy + 8, 34, 30, P.amberDeep, 0.6);
  // Dark pupil, looking slightly up and delighted — big enough that the
  // amber reads as a thin ring, not a thick band.
  circle(cx, cy - 2, 38, P.eyeDark);
  // Two white sparkle highlights.
  circle(cx - 13, cy - 16, 13, P.white);
  circle(cx + 12, cy + 10, 6, P.white);
}

function drawFace(): void {
  // Raised happy eyebrows.
  strokePolyline(quadPoints(398, 352, 424, 336, 452, 348, 10), 5, P.outline);
  strokePolyline(quadPoints(572, 348, 600, 336, 626, 352, 10), 5, P.outline);
  drawEye(437, 415);
  drawEye(587, 415);
  // Rosy blush.
  ellipse(378, 505, 28, 16, P.blush, 0.85);
  ellipse(646, 505, 28, 16, P.blush, 0.85);
  // Open happy smile with a tongue peeking.
  ellipse(512, 522, 30, 22, P.mouth);
  ellipse(512, 532, 13, 7, P.tongue);
  ellipse(512, 508, 32, 20, P.cream);
}

function drawBowTie(): void {
  polygon([[512, 600], [462, 576], [462, 624]], P.terra);
  polygon([[512, 600], [562, 576], [562, 624]], P.terra);
  outlinedCircle(512, 600, 11, P.terraDark, P.outline, 4);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main(): void {
  drawBackground();
  drawGroundShadow();
  drawFloatingBits();
  drawFeet();
  drawBody();
  drawArms();
  drawCup();
  drawHands();
  drawSteam();
  drawLatteHeart();
  drawAntenna();
  drawHead();
  drawFace();
  drawBowTie();

  const png = encodePng();

  // Clear only the CONTENTS of /output — never the directory itself.
  const outDir = "/output";
  fs.mkdirSync(outDir, { recursive: true });
  for (const entry of fs.readdirSync(outDir)) {
    fs.rmSync(path.join(outDir, entry), { recursive: true, force: true });
  }
  const outPath = path.join(outDir, "entry.png");
  fs.writeFileSync(outPath, png);

  // Self-check: the PNG must be whole, square, and under the 1 MiB gate.
  const back = fs.readFileSync(outPath);
  if (back.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error("entry.png is not a PNG");
  }
  const w = back.readUInt32BE(16);
  const h = back.readUInt32BE(20);
  if (w !== OUT || h !== OUT) throw new Error(`bad dimensions ${w}x${h}`);
  if (back.length > 1048576) throw new Error(`entry.png too big: ${back.length}`);
  const hash = crypto.createHash("sha256").update(back).digest("hex");
  console.log(`wrote ${outPath} ${w}x${h} ${back.length} bytes sha256=${hash}`);
}

main();
