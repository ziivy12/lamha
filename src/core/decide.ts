/**
 * Turns ink measurements into answers, and says plainly when it is not sure.
 * A wrong mark silently recorded is worse than a question for the teacher, so
 * every borderline case is flagged for review instead of being guessed.
 */
export type Mark = 'ok' | 'blank' | 'multi' | 'faint' | 'erased';

export interface Answer {
  /** Bitmask of chosen options; 0 when blank. */
  mask: number;
  mark: Mark;
}

export const needsReview = (m: Mark) => m === 'multi' || m === 'faint' || m === 'erased';

const quantile = (v: number[], q: number) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

interface Scale {
  lo: number;
  hi: number;
}

/**
 * Thresholds follow this student's own hand. The typical strength of a mark is
 * the median over questions where one bubble clearly stands out, so a sheet done
 * in light pencil, or with ticks, is judged by its own standard.
 */
function scale(rows: number[][]): Scale {
  const marks: number[] = [];
  for (const row of rows) {
    const [top, next = 0] = [...row].sort((a, b) => b - a);
    if (top > 0.11 && top > next * 2.5) marks.push(top);
  }
  const ink = marks.length >= Math.min(4, rows.length) ? quantile(marks, 0.5) : 0.7;
  return { hi: Math.min(0.38, Math.max(0.12, ink * 0.5)), lo: Math.min(0.18, Math.max(0.075, ink * 0.25)) };
}

function pick(row: number[], { lo, hi }: Scale): Answer {
  const order = row.map((f, o) => ({ f, o })).sort((a, b) => b.f - a.f);
  const [top, next] = [order[0], order[1] ?? { f: 0, o: -1 }];
  if (top.f < lo) return { mask: 0, mark: 'blank' };
  const one = 1 << top.o;
  if (top.f < hi) {
    if (next.f >= lo && next.f > top.f * 0.65) return { mask: one | (1 << next.o), mark: 'multi' };
    return { mask: one, mark: 'faint' };
  }
  if (next.f >= hi && next.f > top.f * 0.62) {
    const all = order.filter((x) => x.f >= hi && x.f > top.f * 0.62);
    return { mask: all.reduce((m, x) => m | (1 << x.o), 0), mark: 'multi' };
  }
  if (next.f >= lo && next.f > top.f * 0.4) return { mask: one, mark: 'erased' };
  return { mask: one, mark: 'ok' };
}

/** @param options number of printed options per question (≤ columns) */
export function decideAnswers(fills: ArrayLike<number>, columns: number, options: number[]): Answer[] {
  // The printed letter inside a bubble has some ink of its own. Most bubbles on a
  // sheet are empty, so a low quantile per column measures exactly that.
  const base = Array.from({ length: columns }, (_, o) => {
    const col = options.flatMap((n, q) => (o < n ? [fills[q * columns + o]] : []));
    return Math.min(0.2, quantile(col, 0.3));
  });
  const net = options.map((n, q) => Array.from({ length: n }, (_, o) => Math.max(0, fills[q * columns + o] - base[o])));
  const s = scale(net);
  return net.map((row) => pick(row, s));
}

function digits(fills: ArrayLike<number>, count: number): Answer[] {
  const all = Array.from({ length: count * 10 }, (_, i) => fills[i]);
  const base = Math.min(0.22, quantile(all, 0.4));
  const net = Array.from({ length: count }, (_, d) => all.slice(d * 10, d * 10 + 10).map((f) => Math.max(0, f - base)));
  const s = scale(net);
  return net.map((row) => pick(row, s));
}

const value = (mask: number) => 31 - Math.clz32(mask);

/** The bubbled student number, or null when any digit is missing or unclear. */
export function decideNumber(fills: ArrayLike<number>, count: number): number | null {
  if (!count) return null;
  // Leading blanks are fine: a student writing "7" for "07" is not wrong.
  let n = 0;
  let started = false;
  for (const a of digits(fills, count)) {
    if (a.mark === 'blank') {
      if (started) return null;
      continue;
    }
    if (a.mark !== 'ok') return null;
    started = true;
    n = n * 10 + value(a.mask);
  }
  return started && n > 0 ? n : null;
}

/** The teacher's written-section score. `null` = not filled in yet. */
export function decideWritten(fills: ArrayLike<number>): { score: number | null; sure: boolean } {
  if (fills.length < 21) return { score: null, sure: true };
  const [tens, units] = digits(fills, 2);
  const rest = Array.from({ length: 20 }, (_, i) => fills[i]);
  const half = fills[20] - Math.min(0.22, quantile(rest, 0.4)) > 0.3;
  const sure = !needsReview(tens.mark) && !needsReview(units.mark);
  if (!tens.mask && !units.mask && !half) return { score: null, sure };
  const score = (tens.mask ? value(tens.mask) * 10 : 0) + (units.mask ? value(units.mask) : 0) + (half ? 0.5 : 0);
  return { score, sure };
}
