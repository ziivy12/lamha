export interface Pt {
  x: number;
  y: number;
}

/** Row-major 3×3 with h33 = 1. */
export type Mat3 = Float64Array;

/** Gaussian elimination with partial pivoting; `b` may hold several columns. */
export function solve(a: number[][], b: number[][]): number[][] | null {
  const n = a.length;
  const m = b[0].length;
  const w = a.map((row, i) => [...row, ...b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(w[r][c]) > Math.abs(w[p][c])) p = r;
    if (Math.abs(w[p][c]) < 1e-12) return null;
    [w[c], w[p]] = [w[p], w[c]];
    for (let r = c + 1; r < n; r++) {
      const f = w[r][c] / w[c][c];
      if (f) for (let k = c; k < n + m; k++) w[r][k] -= f * w[c][k];
    }
  }
  const x = Array.from({ length: n }, () => new Array<number>(m).fill(0));
  for (let r = n - 1; r >= 0; r--)
    for (let j = 0; j < m; j++) {
      let s = w[r][n + j];
      for (let k = r + 1; k < n; k++) s -= w[r][k] * x[k][j];
      x[r][j] = s / w[r][r];
    }
  return x;
}

/** The projective map taking four source points to four destination points. */
export function homography(src: Pt[], dst: Pt[]): Mat3 | null {
  const a: number[][] = [];
  const b: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push([u]);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push([v]);
  }
  const h = solve(a, b);
  return h && Float64Array.from([...h.map((r) => r[0]), 1]);
}

export function project(h: Mat3, x: number, y: number): Pt {
  const w = h[6] * x + h[7] * y + h[8];
  return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
}

/**
 * Thin-plate spline through measured offsets. Models what a homography cannot:
 * curled paper, folds and lens distortion.
 */
export class Spline {
  private constructor(
    private readonly pts: Pt[],
    private readonly w: number[][],
  ) {}

  static fit(pts: Pt[], offsets: Pt[], smooth = 0.5): Spline | null {
    const n = pts.length;
    if (n < 4) return null;
    const a = Array.from({ length: n + 3 }, () => new Array<number>(n + 3).fill(0));
    const b = Array.from({ length: n + 3 }, () => [0, 0]);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) a[i][j] = Spline.kernel(pts[i], pts[j].x, pts[j].y);
      a[i][i] += smooth;
      a[i][n] = a[n][i] = 1;
      a[i][n + 1] = a[n + 1][i] = pts[i].x;
      a[i][n + 2] = a[n + 2][i] = pts[i].y;
      b[i] = [offsets[i].x, offsets[i].y];
    }
    const w = solve(a, b);
    return w && new Spline([...pts], w);
  }

  private static kernel(p: Pt, x: number, y: number) {
    const r2 = (p.x - x) ** 2 + (p.y - y) ** 2;
    return r2 < 1e-9 ? 0 : 0.5 * r2 * Math.log(r2);
  }

  at(x: number, y: number): Pt {
    const { pts, w } = this;
    const n = pts.length;
    let dx = w[n][0] + w[n + 1][0] * x + w[n + 2][0] * y;
    let dy = w[n][1] + w[n + 1][1] * x + w[n + 2][1] * y;
    for (let i = 0; i < n; i++) {
      const k = Spline.kernel(pts[i], x, y);
      dx += w[i][0] * k;
      dy += w[i][1] * k;
    }
    return { x: dx, y: dy };
  }
}
