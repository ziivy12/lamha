import { bandOf, BANDS, bits, isRight, scoreOf, type Exam, type Result, type Score } from './model';

export type Verdict = 'key' | 'misconception' | 'inverted' | 'hard' | 'easy' | 'fine' | 'void';

export interface ItemStat {
  q: number;
  version: number;
  n: number;
  /** Students per option. */
  counts: number[];
  blank: number;
  multi: number;
  right: number;
  /** Share answering correctly, 0–1. */
  ease: number;
  /** Correlation with the rest of the test, −1…1; null when it cannot be computed. */
  power: number | null;
  /** The most chosen wrong option, or −1. */
  lure: number;
  verdict: Verdict;
}

export interface ExamStats {
  n: number;
  scores: { result: Result; score: Score }[];
  mean: number;
  median: number;
  sd: number;
  min: number;
  max: number;
  /** Share of students at or above half marks. */
  passed: number;
  /** Students per grade band, best first. */
  bands: number[];
  /** Students per tenth of the total: 0–10%, 10–20%, … */
  histogram: number[];
  items: ItemStat[];
  /** KR-20 per version; null when the group is too small to say. */
  reliability: number | null;
}

/** Below this, item statistics are noise and are not shown. */
export const MIN_FOR_ITEMS = 8;

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);

function pearson(a: number[], b: number[]): number | null {
  const [ma, mb] = [mean(a), mean(b)];
  let ab = 0;
  let aa = 0;
  let bb = 0;
  a.forEach((x, i) => {
    ab += (x - ma) * (b[i] - mb);
    aa += (x - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  });
  return aa && bb ? ab / Math.sqrt(aa * bb) : null;
}

export function analyse(e: Exam, results: Result[]): ExamStats {
  const scores = results.map((result) => ({ result, score: scoreOf(e, result) }));
  const pct = scores.map((s) => s.score.percent).sort((a, b) => a - b);
  const totals = scores.map((s) => s.score.total).sort((a, b) => a - b);
  const n = scores.length;
  const m = mean(totals);
  const mid = n ? (totals[(n - 1) >> 1] + totals[n >> 1]) / 2 : 0;

  const bands = BANDS.map(() => 0);
  const histogram = new Array<number>(10).fill(0);
  for (const p of pct) {
    bands[bandOf(p)]++;
    histogram[Math.min(9, Math.floor(p / 10 + 1e-9))]++;
  }

  const items: ItemStat[] = [];
  const kr: { k: number; n: number }[] = [];
  for (let v = 0; v < e.versions; v++) {
    const group = results.filter((r) => r.version === v);
    if (!group.length) continue;
    const key = e.keys[v];
    const right = group.map((r) => e.questions.map((q, i) => (isRight(q, key[i], r.answers[i]) ? 1 : 0)));
    const sums = right.map((row) => row.reduce<number>((a, b) => a + b, 0));
    let pq = 0;
    e.questions.forEach((question, q) => {
      const counts = new Array<number>(question.options).fill(0);
      let blank = 0;
      let multi = 0;
      for (const r of group) {
        const a = r.answers[q] ?? 0;
        if (!a) blank++;
        else if (bits(a) > 1) multi++;
        else counts[31 - Math.clz32(a)]++;
      }
      const col = right.map((row) => row[q]);
      const ok = col.reduce<number>((a, b) => a + b, 0);
      const ease = ok / group.length;
      pq += ease * (1 - ease);
      const power = group.length >= MIN_FOR_ITEMS ? pearson(col, sums.map((s, i) => s - col[i])) : null;
      let lure = -1;
      counts.forEach((c, o) => {
        if (!((key[q] >> o) & 1) && c > 0 && (lure < 0 || c > counts[lure])) lure = o;
      });
      const item = { q, version: v, n: group.length, counts, blank, multi, right: ok, ease, power, lure };
      items.push({ ...item, verdict: judge(item, !!question.void) });
    });
    const k = e.questions.filter((q) => !q.void).length;
    const ms = mean(sums);
    const variance = mean(sums.map((s) => (s - ms) ** 2));
    if (group.length >= MIN_FOR_ITEMS && k > 1 && variance > 0) kr.push({ k: (k / (k - 1)) * (1 - pq / variance), n: group.length });
  }

  const weight = kr.reduce((s, x) => s + x.n, 0);
  return {
    n,
    scores,
    mean: m,
    median: mid,
    sd: Math.sqrt(mean(totals.map((t) => (t - m) ** 2))),
    min: totals[0] ?? 0,
    max: totals[n - 1] ?? 0,
    passed: n ? pct.filter((p) => p >= 50).length / n : 0,
    bands,
    histogram,
    items,
    reliability: weight ? kr.reduce((s, x) => s + x.k * x.n, 0) / weight : null,
  };
}

function judge(i: Omit<ItemStat, 'verdict'>, isVoid: boolean): Verdict {
  if (isVoid) return 'void';
  if (i.n < MIN_FOR_ITEMS) return 'fine';
  const lured = i.lure >= 0 ? i.counts[i.lure] / i.n : 0;
  // Most of the class, strong students included, agree on another option.
  if (lured >= 0.5 && i.ease < 0.35 && (i.power === null || i.power < 0.1)) return 'key';
  if (i.ease < 0.55 && lured >= 0.35) return 'misconception';
  if (i.power !== null && i.power < -0.1 && i.ease < 0.9) return 'inverted';
  if (i.ease < 0.35) return 'hard';
  if (i.ease > 0.95) return 'easy';
  return 'fine';
}
