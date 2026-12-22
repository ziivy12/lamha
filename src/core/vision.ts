import type { Pt } from './geometry';

export interface Gray {
  data: Uint8Array;
  width: number;
  height: number;
}

export function toGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Gray {
  const data = new Uint8Array(width * height);
  // Weighted toward green and red so that blue ink reads as dark as graphite.
  for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = (rgba[j] * 3 + rgba[j + 1] * 4 + rgba[j + 2]) >> 3;
  return { data, width, height };
}

/** Box-filter reduction by an integer factor. */
export function shrink(src: Gray, k: number): Gray {
  if (k <= 1) return src;
  const width = (src.width / k) | 0;
  const height = (src.height / k) | 0;
  const data = new Uint8Array(width * height);
  const area = k * k;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let s = 0;
      for (let v = 0; v < k; v++) {
        let p = (y * k + v) * src.width + x * k;
        for (let u = 0; u < k; u++) s += src.data[p++];
      }
      data[y * width + x] = s / area;
    }
  return { data, width, height };
}

export function sample(g: Gray, x: number, y: number): number {
  // Pixel centres sit at integer + 0.5.
  x -= 0.5;
  y -= 0.5;
  if (x < 0) x = 0;
  if (y < 0) y = 0;
  if (x > g.width - 1.001) x = g.width - 1.001;
  if (y > g.height - 1.001) y = g.height - 1.001;
  const ix = x | 0;
  const iy = y | 0;
  const fx = x - ix;
  const fy = y - iy;
  const p = iy * g.width + ix;
  const d = g.data;
  const a = d[p] + (d[p + 1] - d[p]) * fx;
  const b = d[p + g.width] + (d[p + g.width + 1] - d[p + g.width]) * fx;
  return a + (b - a) * fy;
}

/** Marks pixels clearly darker than their neighbourhood (Bradley's method). */
export function binarize(g: Gray, window: number, ratio = 0.8): Uint8Array {
  const { width: w, height: h, data } = g;
  const W = w + 1;
  const integral = new Uint32Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += data[y * w + x];
      integral[(y + 1) * W + x + 1] = integral[y * W + x + 1] + row;
    }
  }
  const out = new Uint8Array(w * h);
  const r = Math.max(2, window >> 1);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r) * W;
    const y1 = Math.min(h, y + r + 1) * W;
    const rows = (y1 - y0) / W;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w, x + r + 1);
      const sum = integral[y1 + x1] - integral[y0 + x1] - integral[y1 + x0] + integral[y0 + x0];
      if (data[y * w + x] * (x1 - x0) * rows < sum * ratio) out[y * w + x] = 1;
    }
  }
  return out;
}

export interface Blob {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number;
  cx: number;
  cy: number;
}

/** 8-connected components from horizontal runs merged with union–find. */
export function blobs(bin: Uint8Array, w: number, h: number): Blob[] {
  const start: number[] = [];
  const end: number[] = [];
  const line: number[] = [];
  const parent: number[] = [];
  const find = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  let prevFrom = 0;
  let prevTo = 0;
  for (let y = 0; y < h; y++) {
    const from = start.length;
    let p = prevFrom;
    for (let x = 0, i = y * w; x < w; ) {
      if (!bin[i + x]) {
        x++;
        continue;
      }
      const s = x;
      while (x < w && bin[i + x]) x++;
      const id = start.length;
      start.push(s);
      end.push(x);
      line.push(y);
      parent.push(id);
      while (p < prevTo && end[p] < s) p++;
      for (let q = p; q < prevTo && start[q] <= x; q++) {
        const a = find(q);
        const b = find(id);
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      }
    }
    prevFrom = from;
    prevTo = start.length;
  }
  const index = new Map<number, number>();
  const out: Blob[] = [];
  for (let i = 0; i < start.length; i++) {
    const root = find(i);
    let k = index.get(root);
    if (k === undefined) {
      k = out.length;
      index.set(root, k);
      out.push({ x0: start[i], y0: line[i], x1: end[i], y1: line[i] + 1, area: 0, cx: 0, cy: 0 });
    }
    const b = out[k];
    const n = end[i] - start[i];
    b.area += n;
    b.cx += (n * (start[i] + end[i])) / 2;
    b.cy += n * (line[i] + 0.5);
    if (start[i] < b.x0) b.x0 = start[i];
    if (end[i] > b.x1) b.x1 = end[i];
    b.y1 = line[i] + 1;
  }
  for (const b of out) {
    b.cx /= b.area;
    b.cy /= b.area;
  }
  return out;
}

export interface Finder extends Pt {
  size: number;
  score: number;
}

/** Finds the corner bullseyes: a solid disc centred inside a separate ring. */
export function findFinders(g: Gray, limit = 20): Finder[] {
  const long = Math.max(g.width, g.height);
  const out: Finder[] = [];
  // Two window sizes cover both a sheet filling the frame and one held far away.
  for (const window of [long / 14, long / 30]) {
    const all = blobs(binarize(g, window | 0), g.width, g.height);
    const discs: Blob[] = [];
    const rings: Blob[] = [];
    for (const b of all) {
      const w = b.x1 - b.x0;
      const h = b.y1 - b.y0;
      if (w < 3 || h < 3 || w > long / 8 || h > long / 8) continue;
      const aspect = w / h;
      if (aspect < 0.4 || aspect > 2.5) continue;
      const fill = b.area / (w * h);
      if (fill > 0.58) discs.push(b);
      if (w >= 7 && h >= 7 && fill > 0.2 && fill < 0.68) rings.push(b);
    }
    for (const r of rings) {
      const w = r.x1 - r.x0;
      const h = r.y1 - r.y0;
      const mx = (r.x0 + r.x1) / 2;
      const my = (r.y0 + r.y1) / 2;
      if (Math.abs(r.cx - mx) > w * 0.12 || Math.abs(r.cy - my) > h * 0.12) continue;
      for (const d of discs) {
        if (d === r || d.x0 <= r.x0 || d.x1 >= r.x1 || d.y0 <= r.y0 || d.y1 >= r.y1) continue;
        const off = Math.hypot((d.cx - mx) / w, (d.cy - my) / h);
        const kx = w / (d.x1 - d.x0);
        const ky = h / (d.y1 - d.y0);
        if (off > 0.12 || kx < 1.5 || kx > 4 || ky < 1.5 || ky > 4) continue;
        const score = off * 4 + Math.abs(Math.log(kx / 2.33)) + Math.abs(Math.log(ky / 2.33));
        const size = Math.sqrt(w * h);
        const same = out.find((f) => Math.hypot(f.x - d.cx, f.y - d.cy) < size / 2);
        if (!same) out.push({ x: d.cx, y: d.cy, size, score });
        else if (score < same.score) Object.assign(same, { x: d.cx, y: d.cy, size, score });
      }
    }
  }
  return out.sort((a, b) => a.score - b.score).slice(0, limit);
}
