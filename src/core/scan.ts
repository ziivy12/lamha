import { CODE_COLS, CODE_ROWS, decodeHeader, type SheetHeader } from './code';
import { homography, project, Spline, type Mat3, type Pt } from './geometry';
import { layoutFor, type Layout } from './layout';
import { findFinders, sample, shrink, toGray, type Finder, type Gray } from './vision';

/** Raw measurements from one sheet in one image. Nothing here is a decision yet. */
export interface SheetReading {
  header: SheetHeader;
  /** Ink coverage 0–1 per bubble: question × option. */
  fills: Float32Array;
  /** Ink coverage for the student-number grid: digit × 10. */
  idFills: Float32Array;
  /** Ink coverage for the teacher's box: tens × 10, units × 10, half. */
  writtenFills: Float32Array;
  /** Bubble centres in image pixels, x/y interleaved, same order as `fills`. */
  points: Float32Array;
  /** Bubble radius in image pixels. */
  radius: number;
  /** Sheet corners in image pixels, starting top-left of the page. */
  corners: Pt[];
  /** 0–1: how cleanly black and white separate. Low means blur or glare. */
  sharpness: number;
  /** Alignment marks found / expected. */
  marks: number;
}

export interface Pose {
  layout: Layout;
  h: Mat3;
  spline: Spline | null;
}

export interface Detected {
  reading: SheetReading;
  pose: Pose;
}

/** Page millimetres → image pixels, following the paper's curl. */
export function toImage(pose: Pose, x: number, y: number): Pt {
  if (pose.spline) {
    const d = pose.spline.at(x, y);
    x += d.x;
    y += d.y;
  }
  return project(pose.h, x, y);
}

export function scanImage(img: { data: Uint8ClampedArray | Uint8Array; width: number; height: number }): Detected[] {
  return scanGray(toGray(img.data, img.width, img.height));
}

/** Below this share of alignment marks the four corners are not one sheet. */
const MIN_MARKS = 0.5;
/** From here on there is no doubt about which corners belong together. */
const SOLID = 0.85;

export function scanGray(full: Gray): Detected[] {
  const long = Math.max(full.width, full.height);
  // Search a small copy first; fall back to more detail for distant sheets.
  const steps = [...new Set([Math.max(1, Math.round(long / 1000)), Math.max(1, Math.floor(long / 1700))])];
  for (const k of steps) {
    const small = shrink(full, k);
    const finders = findFinders(small).map((f) => ({ ...f, x: f.x * k, y: f.y * k, size: f.size * k }));
    const candidates = quads(finders);
    const hits: (Detected & { quad: Finder[] })[] = [];
    const taken = (q: Finder[]) => hits.some((h) => h.reading.marks >= SOLID && q.some((f) => h.quad.includes(f) || insideQuad(h.reading.corners, f)));
    for (const bends of [FLAT, BENT]) {
      let tries = bends === FLAT ? 60 : 6;
      for (const quad of candidates) {
        if (taken(quad)) continue;
        if (!tries--) break;
        const hit = readQuad(full, quad, bends);
        if (hit && hit.reading.marks >= MIN_MARKS) hits.push({ ...hit, quad });
      }
    }
    // With several sheets in view, corners of neighbours can pass for a sheet
    // of their own. Each bullseye goes to the reading its marks agree with most.
    const found: typeof hits = [];
    for (const h of hits.sort((x, y) => y.reading.marks - x.reading.marks))
      if (!h.quad.some((f) => found.some((o) => o.quad.includes(f)))) found.push(h);
    if (found.length) return found.map(({ pose, reading }) => ({ pose, reading }));
  }
  return [];
}

const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

function insideQuad(q: Pt[], p: Pt) {
  return q.every((a, i) => cross(a, q[(i + 1) % 4], p) >= 0);
}

/** Every plausible set of four bullseyes, most promising first. */
function quads(f: Finder[]): Finder[][] {
  const out: { q: Finder[]; cost: number }[] = [];
  const n = f.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++) {
          const q = [f[a], f[b], f[c], f[d]];
          const sizes = q.map((p) => p.size);
          const lo = Math.min(...sizes);
          const hi = Math.max(...sizes);
          if (hi > lo * 2.6) continue;
          const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
          const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
          q.sort((p, r) => Math.atan2(p.y - cy, p.x - cx) - Math.atan2(r.y - cy, r.x - cx));
          if (q.some((p, i) => cross(p, q[(i + 1) % 4], q[(i + 2) % 4]) <= 0)) continue;
          const side = q.map((p, i) => Math.hypot(p.x - q[(i + 1) % 4].x, p.y - q[(i + 1) % 4].y));
          // Printed side ÷ bullseye size is 18–33; perspective widens the range.
          const mean = (lo + hi) / 2;
          if (side.some((s) => s < mean * 9 || s > mean * 60)) continue;
          const skew = Math.abs(Math.log(side[0] / side[2])) + Math.abs(Math.log(side[1] / side[3]));
          if (skew > 1.6) continue;
          const shape = (side[0] + side[2]) / (side[1] + side[3]);
          const odd = Math.abs(Math.abs(Math.log(shape)) - 0.38); // e^0.38: tall over wide
          out.push({ q, cost: odd + skew + q.reduce((s, p) => s + p.score, 0) * 0.3 + Math.log(hi / lo) });
        }
  return out.sort((x, y) => x.cost - y.cost).slice(0, 600).map((o) => o.q);
}

// The strip's position depends only on paper size, so any layout will do.
const PROBES = (['a4', 'a5'] as const).map(
  (paper) => layoutFor({ paper, questions: 10, options: 4, idDigits: 0, written: false, rtl: true })!,
);

function readQuad(g: Gray, quad: Pt[], bends: readonly number[]): Detected | null {
  for (const probe of PROBES)
    for (let turn = 0; turn < 4; turn++) {
      const corners = [0, 1, 2, 3].map((i) => quad[(i + turn) % 4]);
      const h = homography(probe.finders, corners);
      const strip = h && readStrip(g, h, probe, bends);
      if (!strip) continue;
      const layout = layoutFor(strip.header);
      if (layout) return measure(g, layout, h, strip);
    }
  return null;
}

interface Strip {
  header: SheetHeader;
  /** How far the strip's middle is displaced by curled paper, in mm. */
  bend: number;
  sharpness: number;
}

const FLAT = [0, 0.7, -0.7];
/** On curled paper the strip bows away from the straight line between corners. */
const BENT = [1.4, -1.4, 2.1, -2.1, 2.8, -2.8, 3.5, -3.5, 4.2, -4.2, 4.9, -4.9];

function readStrip(g: Gray, h: Mat3, l: Layout, bends: readonly number[]): Strip | null {
  const { x, y, cell } = l.code;
  const [left, right] = [l.finders[3].x, l.finders[2].x];
  const v = new Float32Array(CODE_COLS * CODE_ROWS);
  const bits = new Uint8Array(v.length);

  const attempt = (bend: number): { header: SheetHeader | null; margin: number } => {
    for (let c = 0; c < CODE_COLS; c++) {
      const cx = x + (c + 0.5) * cell;
      const bow = bend * Math.sin((Math.PI * (cx - left)) / (right - left));
      for (let r = 0; r < CODE_ROWS; r++) {
        const cy = y + (r + 0.5) * cell + bow;
        let s = 0;
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++) {
            const p = project(h, cx + i * 0.22 * cell, cy + j * 0.22 * cell);
            s += sample(g, p.x, p.y);
          }
        v[r * CODE_COLS + c] = s / 9;
      }
    }
    let contrast = 0;
    let margin = 0;
    for (let c = 0; c < CODE_COLS; c++) {
      let lo = 255;
      let hi = 0;
      for (let cc = Math.max(0, c - 3); cc <= Math.min(CODE_COLS - 1, c + 3); cc++)
        for (let r = 0; r < CODE_ROWS; r++) {
          const q = v[r * CODE_COLS + cc];
          if (q < lo) lo = q;
          if (q > hi) hi = q;
        }
      contrast += hi - lo;
      const mid = (lo + hi) / 2;
      for (let r = 0; r < CODE_ROWS; r++) {
        const q = v[r * CODE_COLS + c];
        bits[r * CODE_COLS + c] = q < mid ? 1 : 0;
        margin += Math.abs(q - mid);
      }
    }
    return { header: contrast / CODE_COLS < 24 ? null : decodeHeader(bits), margin };
  };

  for (const first of bends) {
    let { header, margin } = attempt(first);
    if (!header) continue;
    // Settle on the bend that separates black from white best.
    let bend = first;
    for (const step of [0.35, -0.35]) {
      for (let i = 1; i <= 3; i++) {
        const next = attempt(first + step * i);
        if (!next.header || next.margin <= margin) break;
        ({ header, margin } = next as { header: SheetHeader; margin: number });
        bend = first + step * i;
      }
      if (bend !== first) break;
    }
    attempt(bend);

    let black = 0;
    let white = 0;
    let nb = 0;
    v.forEach((q, i) => (bits[i] ? ((black += q), nb++) : (white += q)));
    const range = Math.max(20, white / (v.length - nb) - black / nb);
    // Isolated cells wash out first when the image is blurred.
    const spread: number[] = [];
    for (let i = 1; i < v.length - 1; i++)
      if (i % CODE_COLS && (i + 1) % CODE_COLS && bits[i] !== bits[i - 1] && bits[i] !== bits[i + 1])
        spread.push(Math.abs(v[i] - (v[i - 1] + v[i + 1]) / 2) / range);
    spread.sort((a, b) => a - b);
    return { header, bend, sharpness: Math.min(1, spread[spread.length >> 2] ?? 0.5) };
  }
  return null;
}

/** Looks for a printed square near its expected place; returns its offset in mm. */
function findMark(g: Gray, h: Mat3, at: Pt, guess: Pt, size: number): Pt | null {
  const step = size / 9;
  const reach = Math.ceil((size * 1.75) / step);
  const n = reach * 2 + 1;
  const v = new Float32Array(n * n);
  let lo = 255;
  let hi = 0;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const p = project(h, at.x + guess.x + (i - reach) * step, at.y + guess.y + (j - reach) * step);
      if (p.x < 0 || p.y < 0 || p.x >= g.width || p.y >= g.height) return null;
      const q = sample(g, p.x, p.y);
      v[j * n + i] = q;
      if (q < lo) lo = q;
      if (q > hi) hi = q;
    }
  if (hi - lo < 40) return null;
  const mid = (hi + lo) / 2;
  const seen = new Uint8Array(n * n);
  let best: { x: number; y: number; d: number } | null = null;
  for (let s = 0; s < v.length; s++) {
    if (seen[s] || v[s] >= mid) continue;
    const stack = [s];
    seen[s] = 1;
    let area = 0, sx = 0, sy = 0, x0 = n, x1 = 0, y0 = n, y1 = 0;
    while (stack.length) {
      const k = stack.pop()!;
      const x = k % n;
      const y = (k / n) | 0;
      area++;
      sx += x;
      sy += y;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        const m = ny * n + nx;
        if (nx >= 0 && ny >= 0 && nx < n && ny < n && !seen[m] && v[m] < mid) {
          seen[m] = 1;
          stack.push(m);
        }
      }
    }
    if (x0 === 0 || y0 === 0 || x1 === n - 1 || y1 === n - 1) continue;
    const w = x1 - x0 + 1;
    const hh = y1 - y0 + 1;
    if (area < 45 || area > 130 || w > 14 || hh > 14 || w < 6 || hh < 6 || area / (w * hh) < 0.72) continue;
    const x = (sx / area - reach) * step;
    const y = (sy / area - reach) * step;
    const d = Math.hypot(x, y);
    if (!best || d < best.d) best = { x: guess.x + x, y: guess.y + y, d };
  }
  return best && { x: best.x, y: best.y };
}

const DISC: Pt[] = [];
for (let r = 0; r < 4; r++) {
  const n = r ? r * 7 : 1;
  for (let i = 0; i < n; i++) DISC.push({ x: (r / 3) * Math.cos((i / n) * 2 * Math.PI), y: (r / 3) * Math.sin((i / n) * 2 * Math.PI) });
}
const RIM = Array.from({ length: 24 }, (_, i) => ({ x: Math.cos((i / 24) * 2 * Math.PI), y: Math.sin((i / 24) * 2 * Math.PI) }));

function measure(g: Gray, l: Layout, h: Mat3, strip: Strip): Detected {
  const pts: Pt[] = [...l.finders];
  const offs: Pt[] = l.finders.map(() => ({ x: 0, y: 0 }));
  if (strip.bend) {
    pts.push({ x: l.width / 2, y: l.code.y + l.code.h / 2 });
    offs.push({ x: 0, y: strip.bend });
  }
  let expected = 0;
  let got = 0;
  for (const side of l.sideMarks) {
    let guess = { x: 0, y: 0 };
    for (const m of side) {
      expected++;
      const o = findMark(g, h, m, guess, l.markSize);
      if (!o) continue;
      got++;
      pts.push(m);
      offs.push(o);
      guess = o;
    }
  }
  const edge = Spline.fit(pts, offs);
  for (const m of l.innerMarks) {
    expected++;
    const o = findMark(g, h, m, edge?.at(m.x, m.y) ?? { x: 0, y: 0 }, l.markSize);
    if (!o) continue;
    got++;
    pts.push(m);
    offs.push(o);
  }
  const pose: Pose = { layout: l, h, spline: Spline.fit(pts, offs) };

  // Black level per corner, so shading across the page does not skew the scale.
  const blacks = l.finders.map((f) => {
    const p = toImage(pose, f.x, f.y);
    return sample(g, p.x, p.y);
  });
  const blackAt = (x: number, y: number) => {
    const u = Math.min(1, Math.max(0, (x - l.finders[0].x) / (l.finders[1].x - l.finders[0].x)));
    const w = Math.min(1, Math.max(0, (y - l.finders[0].y) / (l.finders[3].y - l.finders[0].y)));
    return (blacks[0] * (1 - u) + blacks[1] * u) * (1 - w) + (blacks[3] * (1 - u) + blacks[2] * u) * w;
  };

  const rim = new Float32Array(RIM.length);
  const coverage = (c: Pt, r: number): number => {
    let s = 0;
    for (const d of DISC) {
      const p = toImage(pose, c.x + d.x * r * 0.7, c.y + d.y * r * 0.7);
      s += sample(g, p.x, p.y);
    }
    const mean = s / DISC.length;
    RIM.forEach((d, i) => {
      const p = toImage(pose, c.x + d.x * r * 1.32, c.y + d.y * r * 1.32);
      rim[i] = sample(g, p.x, p.y);
    });
    const paper = rim.slice().sort()[(RIM.length * 0.7) | 0];
    const black = Math.min(blackAt(c.x, c.y), paper - 30);
    return Math.min(1, Math.max(0, (paper - mean) / (paper - black)));
  };

  const nOpt = l.spec.options;
  const fills = new Float32Array(l.bubbles.length * nOpt);
  const points = new Float32Array(fills.length * 2);
  l.bubbles.forEach((row, q) =>
    row.forEach((b, o) => {
      const i = q * nOpt + o;
      fills[i] = coverage(b, l.bubbleR);
      const p = toImage(pose, b.x, b.y);
      points[i * 2] = p.x;
      points[i * 2 + 1] = p.y;
    }),
  );
  const flat = (rows: Pt[][]) => Float32Array.from(rows.flat(), (b) => coverage(b, l.smallR));

  const mid = l.bubbles[l.bubbles.length >> 1][0];
  const a = toImage(pose, mid.x - l.bubbleR, mid.y);
  const b = toImage(pose, mid.x + l.bubbleR, mid.y);
  return {
    pose,
    reading: {
      header: strip.header,
      fills,
      idFills: flat(l.idBubbles),
      writtenFills: flat(l.writtenBubbles),
      points,
      radius: Math.hypot(a.x - b.x, a.y - b.y) / 2,
      corners: l.finders.map((f) => project(h, f.x, f.y)),
      sharpness: strip.sharpness,
      marks: expected ? got / expected : 1,
    },
  };
}

/** Flattens a region of the sheet (in mm) into an upright RGBA image. */
export function rectify(
  img: { data: Uint8ClampedArray | Uint8Array; width: number; height: number },
  pose: Pose,
  area: { x: number; y: number; w: number; h: number },
  width: number,
): { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } {
  const height = Math.round((width * area.h) / area.w);
  const data = new Uint8ClampedArray(width * height * 4);
  const { data: src, width: w, height: h } = img;
  // The spline is smooth, so evaluating it on a coarse lattice is enough.
  const N = 16;
  const gx = Math.ceil(width / N) + 1;
  const gy = Math.ceil(height / N) + 1;
  const lat = new Float32Array(gx * gy * 2);
  for (let j = 0; j < gy; j++)
    for (let i = 0; i < gx; i++) {
      const p = toImage(pose, area.x + (i * N * area.w) / width, area.y + (j * N * area.h) / height);
      lat[(j * gx + i) * 2] = p.x;
      lat[(j * gx + i) * 2 + 1] = p.y;
    }
  for (let y = 0; y < height; y++) {
    const j = (y / N) | 0;
    const fy = y / N - j;
    for (let x = 0; x < width; x++) {
      const i = (x / N) | 0;
      const fx = x / N - i;
      const a = (j * gx + i) * 2;
      const b = a + gx * 2;
      const sx = (lat[a] * (1 - fx) + lat[a + 2] * fx) * (1 - fy) + (lat[b] * (1 - fx) + lat[b + 2] * fx) * fy - 0.5;
      const sy = (lat[a + 1] * (1 - fx) + lat[a + 3] * fx) * (1 - fy) + (lat[b + 1] * (1 - fx) + lat[b + 3] * fx) * fy - 0.5;
      const o = (y * width + x) * 4;
      data[o + 3] = 255;
      if (sx < 0 || sy < 0 || sx >= w - 1 || sy >= h - 1) {
        data[o] = data[o + 1] = data[o + 2] = 235;
        continue;
      }
      const ix = sx | 0;
      const iy = sy | 0;
      const ux = sx - ix;
      const uy = sy - iy;
      const p = (iy * w + ix) * 4;
      const q = p + w * 4;
      for (let c = 0; c < 3; c++)
        data[o + c] = (src[p + c] * (1 - ux) + src[p + 4 + c] * ux) * (1 - uy) + (src[q + c] * (1 - ux) + src[q + 4 + c] * ux) * uy;
    }
  }
  return { data, width, height };
}
