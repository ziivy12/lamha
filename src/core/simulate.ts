import { homography, project, type Pt } from './geometry';
import type { Layout } from './layout';
import type { Op } from './sheet';
import { sample, type Gray } from './vision';

/**
 * A small virtual camera: draws sheets, fills them in the way students do, and
 * photographs them with tilt, curl, shadow, blur and noise. It powers the live
 * demo on the home page and the accuracy benchmark.
 */

export type Rand = () => number;

export function seeded(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const gauss = (r: Rand) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

const luma = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16) * 3 + ((n >> 8) & 255) * 4 + (n & 255)) >> 3;
};

/** Paints with `cover(x, y)` opacity 0–1 over a box, in millimetres. */
function stamp(g: Gray, s: number, x0: number, y0: number, x1: number, y1: number, ink: number, cover: (x: number, y: number) => number) {
  const ax = Math.max(0, Math.floor(x0 * s));
  const ay = Math.max(0, Math.floor(y0 * s));
  const bx = Math.min(g.width, Math.ceil(x1 * s));
  const by = Math.min(g.height, Math.ceil(y1 * s));
  for (let y = ay; y < by; y++)
    for (let x = ax; x < bx; x++) {
      const c = cover((x + 0.5) / s, (y + 0.5) / s);
      if (c > 0) {
        const i = y * g.width + x;
        g.data[i] = g.data[i] * (1 - c) + ink * c;
      }
    }
}

const soft = (d: number, s: number) => Math.min(1, Math.max(0, d * s + 0.5));

function segment(g: Gray, s: number, a: Pt, b: Pt, w: number, ink: number, alpha = 1) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy || 1e-9;
  stamp(g, s, Math.min(a.x, b.x) - w, Math.min(a.y, b.y) - w, Math.max(a.x, b.x) + w, Math.max(a.y, b.y) + w, ink, (x, y) => {
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len));
    return alpha * soft(w / 2 - Math.hypot(x - a.x - t * dx, y - a.y - t * dy), s);
  });
}

/** Rasterises everything except real glyphs, which become grey smudges. */
export function rasterize(l: Layout, ops: Op[], s: number): Gray {
  const width = Math.round(l.width * s);
  const height = Math.round(l.height * s);
  const g: Gray = { width, height, data: new Uint8Array(width * height).fill(250) };
  for (const o of ops) {
    const ink = luma(o.c);
    switch (o.k) {
      case 'disc':
        stamp(g, s, o.x - o.r - 1, o.y - o.r - 1, o.x + o.r + 1, o.y + o.r + 1, ink, (x, y) => soft(o.r - Math.hypot(x - o.x, y - o.y), s));
        break;
      case 'ring': {
        const R = o.r + o.w + 1;
        stamp(g, s, o.x - R, o.y - R, o.x + R, o.y + R, ink, (x, y) => soft(o.w / 2 - Math.abs(Math.hypot(x - o.x, y - o.y) - o.r), s));
        break;
      }
      case 'rect':
        stamp(g, s, o.x - 1, o.y - 1, o.x + o.w + 1, o.y + o.h + 1, ink, (x, y) => soft(Math.min(x - o.x, o.x + o.w - x, y - o.y, o.y + o.h - y), s));
        break;
      case 'line':
        segment(g, s, { x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }, o.w, ink);
        break;
      case 'box': {
        const c = [
          { x: o.x, y: o.y },
          { x: o.x + o.w, y: o.y },
          { x: o.x + o.w, y: o.y + o.h },
          { x: o.x, y: o.y + o.h },
        ];
        c.forEach((p, i) => segment(g, s, p, c[(i + 1) % 4], o.s, ink));
        break;
      }
      case 'text': {
        const w = Math.min(o.max ?? 1e9, o.t.length * o.size * 0.42);
        const x = o.align === 'center' ? o.x - w / 2 : o.align === 'left' ? o.x : o.x - w;
        stamp(g, s, x, o.y - o.size * 0.3, x + w, o.y + o.size * 0.3, ink, (px) => (Math.sin((px * 9) / o.size) > 0.2 ? 0.75 : 0));
      }
    }
  }
  return g;
}

export type Style = 'solid' | 'scribble' | 'pencil' | 'cross' | 'tick' | 'ghost';

/** Draws one student's mark in a bubble. */
export function fillBubble(g: Gray, s: number, c: Pt, r: number, style: Style, rand: Rand) {
  const ink = style === 'pencil' ? 95 + rand() * 35 : style === 'ghost' ? 212 : 35 + rand() * 45;
  const j = () => (rand() - 0.5) * r * 0.25;
  const p = { x: c.x + j(), y: c.y + j() };
  if (style === 'cross' || style === 'tick') {
    const w = r * (0.26 + rand() * 0.12);
    const k = r * 0.8;
    if (style === 'cross') {
      segment(g, s, { x: p.x - k, y: p.y - k }, { x: p.x + k, y: p.y + k }, w, ink);
      segment(g, s, { x: p.x + k, y: p.y - k }, { x: p.x - k, y: p.y + k }, w, ink);
    } else {
      const low = { x: p.x - k * 0.2, y: p.y + k * 0.8 };
      segment(g, s, { x: p.x - k, y: p.y }, low, w, ink);
      segment(g, s, low, { x: p.x + k * 1.2, y: p.y - k }, w, ink);
    }
    return;
  }
  if (style === 'scribble' || style === 'pencil') {
    let a = { x: p.x - r * 0.75, y: p.y - r * 0.2 };
    for (let i = 0; i <= 9; i++) {
      const t = (i / 9) * 2 - 1;
      const half = Math.sqrt(Math.max(0, 1 - t * t)) * r * 0.92 + r * 0.08;
      const b = { x: p.x + (i % 2 ? -half : half) + j() * 0.4, y: p.y + t * r * 0.88 };
      segment(g, s, a, b, r * 0.3, ink, 0.92);
      a = b;
    }
    return;
  }
  const rr = r * (style === 'ghost' ? 0.8 : 0.86 + rand() * 0.2);
  stamp(g, s, p.x - rr - 1, p.y - rr - 1, p.x + rr + 1, p.y + rr + 1, ink, (x, y) => soft(rr - Math.hypot(x - p.x, y - p.y), s));
}

export interface Shot {
  width: number;
  height: number;
  /** Where the page's corners land in the image: TL, TR, BR, BL. */
  corners: Pt[];
  /** Peak displacement of curled paper, in mm. */
  curl?: number;
  curlPhase?: number;
  /** 0–1 darkness of the shadow, and where its edge crosses the page. */
  shadow?: number;
  shadowAt?: number;
  /** Brightness falloff across the frame, 0–1. */
  falloff?: number;
  exposure?: number;
  /** Blur radius in pixels. */
  blur?: number;
  /** Sensor noise, standard deviation in grey levels. */
  noise?: number;
}

export function photograph(page: Gray, l: Layout, shot: Shot, rand: Rand): Gray {
  const { width, height } = shot;
  const s = page.width / l.width;
  const inv = homography(shot.corners, [
    { x: 0, y: 0 },
    { x: l.width, y: 0 },
    { x: l.width, y: l.height },
    { x: 0, y: l.height },
  ])!;
  const curl = shot.curl ?? 0;
  const phase = shot.curlPhase ?? 0;
  const shadow = shot.shadow ?? 0;
  const at = shot.shadowAt ?? 0.7;
  let img = new Float32Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = project(inv, x + 0.5, y + 0.5);
      const u = p.x / l.width;
      const v = p.y / l.height;
      const px = p.x + curl * Math.sin(Math.PI * v * 1.1 + phase) * 0.6;
      const py = p.y + curl * Math.sin(Math.PI * u + phase * 0.7);
      const onPage = px >= 0 && py >= 0 && px < l.width && py < l.height;
      const c = onPage ? sample(page, px * s, py * s) : 92 + 14 * Math.sin(x * 0.05 + Math.sin(y * 0.013) * 3);
      let light = (shot.exposure ?? 1) * (1 - (shot.falloff ?? 0) * (0.6 * (x / width) + 0.4 * (y / height)));
      if (shadow) light *= 1 - shadow * soft((u * 0.8 + v * 0.6 - at) * 8, 1);
      img[y * width + x] = c * light;
    }
  const b = shot.blur ?? 0;
  if (b > 0) for (let i = 0; i < 2; i++) img = boxBlur(img, width, height, b);
  const n = shot.noise ?? 0;
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = Math.max(0, Math.min(255, img[i] + (n ? gauss(rand) * n : 0)));
  return { data, width, height };
}

/** Separable box blur with a fractional radius. */
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array<ArrayBuffer> {
  const n = Math.floor(r);
  const f = r - n;
  const norm = 1 / (2 * r + 1);
  const pass = (a: Float32Array, stride: number, len: number, count: number, step: number) => {
    const o = new Float32Array(a.length);
    for (let c = 0; c < count; c++)
      for (let i = 0; i < len; i++) {
        let t = 0;
        for (let k = -n - 1; k <= n + 1; k++) {
          const j = Math.min(len - 1, Math.max(0, i + k));
          t += a[c * step + j * stride] * (Math.abs(k) <= n ? 1 : f);
        }
        o[c * step + i * stride] = t * norm;
      }
    return o;
  };
  return pass(pass(src, 1, w, h, w), w, h, w, 1);
}

export interface View {
  /** 1 = the page just fits the frame. */
  zoom: number;
  /** Degrees. */
  pitch: number;
  yaw: number;
  roll: number;
  /** Offset as a fraction of the frame. */
  dx?: number;
  dy?: number;
}

/** Page corners (TL, TR, BR, BL) as a pinhole camera sees them. */
export function viewCorners(l: Layout, width: number, height: number, v: View): Pt[] {
  const rad = Math.PI / 180;
  const [cp, sp] = [Math.cos(v.pitch * rad), Math.sin(v.pitch * rad)];
  const [cy, sy] = [Math.cos(v.yaw * rad), Math.sin(v.yaw * rad)];
  const [cr, sr] = [Math.cos(v.roll * rad), Math.sin(v.roll * rad)];
  const D = 2.6 * l.height;
  const f = Math.min(width / l.width, height / l.height) * v.zoom * D;
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([i, j]) => {
    const X = (i * l.width) / 2;
    const Y = (j * l.height) / 2;
    const [x1, y1] = [X * cr - Y * sr, X * sr + Y * cr];
    const [x2, z2] = [x1 * cy, -x1 * sy];
    const [y3, z3] = [y1 * cp - z2 * sp, y1 * sp + z2 * cp];
    const k = f / (D + z3);
    return { x: width / 2 + x2 * k + (v.dx ?? 0) * width, y: height / 2 + y3 * k + (v.dy ?? 0) * height };
  });
}
