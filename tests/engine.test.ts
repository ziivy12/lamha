import { describe, expect, it } from 'vitest';
import { decodeHeader, encodeHeader, type SheetHeader } from '../src/core/code';
import { decideAnswers, decideNumber, decideWritten } from '../src/core/decide';
import { capacity, layoutFor } from '../src/core/layout';
import { newExam, specOf, type Exam } from '../src/core/model';
import { scanGray } from '../src/core/scan';
import { sheetOps } from '../src/core/sheet';
import { fillBubble, photograph, rasterize, seeded, viewCorners } from '../src/core/simulate';
import type { Gray } from '../src/core/vision';

const header: SheetHeader = {
  paper: 'a4', questions: 40, options: 4, idDigits: 3, written: true, rtl: true,
  examId: 0xabcdef, student: 27, version: 2,
};

describe('data strip', () => {
  it('round-trips every field', () => {
    const other: SheetHeader = { ...header, paper: 'a5', idDigits: 0, rtl: false, written: false, options: 6, questions: 1 };
    for (const h of [header, other]) expect(decodeHeader(encodeHeader(h))).toEqual({ ...h, fixed: 0 });
  });

  it('repairs any two damaged bytes', () => {
    const cells = encodeHeader(header);
    for (let a = 0; a < 14; a++)
      for (let b = a + 1; b < 14; b++) {
        const c = cells.slice();
        for (let i = 0; i < 8; i += 3) c[a * 8 + i] ^= 1;
        c[b * 8 + 5] ^= 1;
        expect(decodeHeader(c)).toEqual({ ...header, fixed: 2 });
      }
  });

  it('rejects noise', () => {
    const r = seeded(5);
    let accepted = 0;
    for (let i = 0; i < 50000; i++) if (decodeHeader(Array.from({ length: 112 }, () => (r() > 0.5 ? 1 : 0)))) accepted++;
    expect(accepted).toBe(0);
  });
});

describe('layout', () => {
  it('keeps every bubble on the page and clear of marks', () => {
    const problems: string[] = [];
    for (const paper of ['a4', 'a5'] as const)
      for (const options of [2, 3, 4, 5, 6])
        for (const idDigits of [0, 2, 3] as const)
          for (const written of [true, false])
            for (const rtl of [true, false])
              for (let questions = 1; questions <= 100; questions++) {
                const l = layoutFor({ paper, options, idDigits, written, rtl, questions });
                if (!l) continue;
                const tag = `${paper} q${questions} o${options} id${idDigits} w${written} rtl${rtl}`;
                if (l.bubbles.length !== questions) problems.push(`${tag}: count`);
                const floor = l.writtenBox?.y ?? l.code.y;
                for (const b of l.bubbles.flat()) {
                  if (b.y + l.bubbleR >= floor) problems.push(`${tag}: bottom`);
                  if (b.x - l.bubbleR <= l.finders[0].x + l.markSize || b.x + l.bubbleR >= l.finders[1].x - l.markSize) problems.push(`${tag}: side`);
                }
                for (const m of l.innerMarks)
                  for (const r of l.rows)
                    if (m.x + l.markSize / 2 > r.x && m.x - l.markSize / 2 < r.x + r.w && m.y + 1 > r.y && m.y - 1 < r.y + r.h) problems.push(`${tag}: mark`);
              }
    expect([...new Set(problems)]).toEqual([]);
  });

  it('fits a full exam', () => {
    expect(capacity({ paper: 'a4', options: 4, idDigits: 0, written: false, rtl: true })).toBe(100);
    expect(capacity({ paper: 'a5', options: 4, idDigits: 2, written: true, rtl: true })).toBeGreaterThanOrEqual(40);
  });
});

describe('decisions', () => {
  const opts = new Array(8).fill(4);
  const base = [0.1, 0.12, 0.1, 0.11];
  const sheet = (rows: number[][]) => rows.flatMap((r) => r.map((f, i) => f + base[i]));
  const full = [[0.8, 0, 0, 0], [0, 0.8, 0, 0], [0, 0, 0.82, 0], [0, 0, 0, 0.7], [0, 0.75, 0, 0]];

  it('separates clear, blank, double, faint and erased', () => {
    const a = decideAnswers(sheet([...full, [0, 0, 0, 0.02], [0.7, 0, 0.72, 0], [0, 0.27, 0, 0]]), 4, opts);
    expect(a.map((x) => x.mark)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'blank', 'multi', 'faint']);
    expect(a[6].mask).toBe(0b101);
    const b = decideAnswers(sheet([...full, [0.8, 0.38, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]), 4, opts);
    expect(b[5]).toEqual({ mask: 1, mark: 'erased' });
  });

  it('adapts to a light pencil', () => {
    const light = [[0.42, 0, 0, 0], [0, 0.4, 0, 0], [0, 0, 0.39, 0], [0, 0, 0, 0.44], [0, 0.38, 0, 0], [0.4, 0, 0, 0], [0, 0, 0, 0], [0.41, 0, 0, 0]];
    expect(decideAnswers(sheet(light), 4, opts).map((x) => x.mark)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'blank', 'ok']);
  });

  it('reads student numbers', () => {
    const grid = (...on: number[]) => Array.from({ length: 20 }, (_, i) => (on.includes(i) ? 0.9 : 0.1));
    expect(decideNumber(grid(7, 12), 2)).toBe(72);
    expect(decideNumber(grid(14), 2)).toBe(4);
    expect(decideNumber(grid(3), 2)).toBeNull();
    expect(decideNumber(grid(), 2)).toBeNull();
    expect(decideNumber(grid(1, 2, 13), 2)).toBeNull();
  });

  it('reads the written score', () => {
    const w = new Array(21).fill(0.1);
    expect(decideWritten(w)).toEqual({ score: null, sure: true });
    w[1] = w[12] = w[20] = 0.8;
    expect(decideWritten(w)).toEqual({ score: 12.5, sure: true });
  });
});

describe('scanner', () => {
  const S = 8;
  const make = (over: Partial<Exam>, seed: number, student = 5, version = 1) => {
    const r = seeded(seed);
    const e = newExam({ code: 0x123456, versions: 2, ...over });
    const { layout, ops } = sheetOps(e, { student: { n: student, name: 'طالب' }, version });
    const page = rasterize(layout, ops, S);
    const truth = layout.bubbles.map((row, q) => {
      const o = Math.floor(r() * e.questions[q].options);
      fillBubble(page, S, row[o], layout.bubbleR, r() < 0.5 ? 'solid' : 'scribble', r);
      return 1 << o;
    });
    return { e, layout, page, truth, r };
  };
  const read = (e: Exam, img: Gray) =>
    scanGray(img).map((d) => ({
      ...d.reading,
      answers: decideAnswers(d.reading.fills, specOf(e).options, e.questions.map((q) => q.options)).map((a) => a.mask),
    }));

  it('reads a tilted sheet at any rotation', () => {
    const { e, layout, page, truth, r } = make({}, 1);
    for (const roll of [0, 90, 180, 270, 25, -40]) {
      const corners = viewCorners(layout, 1080, 1440, { zoom: roll % 180 ? 0.6 : 0.95, pitch: 14, yaw: -12, roll });
      const out = read(e, photograph(page, layout, { width: 1080, height: 1440, corners, blur: 0.6, noise: 4 }, r));
      expect(out, `roll ${roll}`).toHaveLength(1);
      expect(out[0].header).toMatchObject({ examId: 0x123456, student: 5, version: 1 });
      expect(out[0].answers).toEqual(truth);
    }
  });

  it('follows curled paper under a hard shadow', () => {
    const { e, layout, page, truth, r } = make({ questions: Array.from({ length: 60 }, () => ({ options: 4, weight: 1 })) }, 2);
    const corners = viewCorners(layout, 1080, 1440, { zoom: 0.92, pitch: -16, yaw: 10, roll: 4 });
    const shot = { width: 1080, height: 1440, corners, curl: 4, shadow: 0.45, falloff: 0.3, blur: 0.6, noise: 5 };
    const out = read(e, photograph(page, layout, shot, r));
    expect(out).toHaveLength(1);
    expect(out[0].marks).toBeGreaterThan(0.9);
    expect(out[0].answers).toEqual(truth);
  });

  it('reads two half-page sheets in one photo', () => {
    const a = make({ paper: 'a5' }, 3, 11, 0);
    const b = make({ paper: 'a5' }, 4, 12, 0);
    const w = a.page.width;
    const both: Gray = { width: w * 2, height: a.page.height, data: new Uint8Array(w * 2 * a.page.height) };
    for (let y = 0; y < both.height; y++) {
      both.data.set(a.page.data.subarray(y * w, (y + 1) * w), y * w * 2);
      both.data.set(b.page.data.subarray(y * w, (y + 1) * w), y * w * 2 + w);
    }
    const out = read(a.e, both).sort((x, y) => x.header.student - y.header.student);
    expect(out.map((o) => o.header.student)).toEqual([11, 12]);
    expect(out[0].answers).toEqual(a.truth);
    expect(out[1].answers).toEqual(b.truth);
  });

  it('finds nothing where there is no sheet', () => {
    const r = seeded(9);
    expect(scanGray({ width: 900, height: 1200, data: new Uint8Array(900 * 1200).map(() => 120 + r() * 130) })).toEqual([]);
  });
});

describe('several sheets in one picture', () => {
  const exam = (paper: 'a4' | 'a5'): Exam =>
    newExam({ code: 0x51ab3c, lang: 'en', paper, questions: Array.from({ length: 20 }, () => ({ options: 4, weight: 1 })), keys: [Array(20).fill(1)], roster: [1, 2, 3, 4].map((n) => ({ n, name: `Student ${n}` })) });

  /** Sheets laid out on a bigger page, each turned by quarter turns. */
  const spread = (e: Exam, places: { x: number; y: number; turn: 0 | 1 }[], width: number, height: number) => {
    const s = 4;
    const all: Gray = { width: width * s, height: height * s, data: new Uint8Array(width * height * s * s).fill(255) };
    const answers = places.map((at, i) => {
      const { layout, ops } = sheetOps(e, { student: e.roster[i] });
      const g = rasterize(layout, ops, s);
      const picks = Array.from({ length: 20 }, (_, q) => (q * 3 + i) % 4);
      const rand = seeded(i + 1);
      picks.forEach((o, q) => fillBubble(g, s, layout.bubbles[q][o], layout.bubbleR, 'scribble', rand));
      for (let y = 0; y < g.height; y++)
        for (let x = 0; x < g.width; x++) {
          const [px, py] = at.turn ? [at.x * s + g.height - 1 - y, at.y * s + x] : [at.x * s + x, at.y * s + y];
          const k = Math.round(py) * all.width + Math.round(px);
          if (px < all.width && py < all.height) all.data[k] = g.data[y * g.width + x];
        }
      return picks;
    });
    return { all, answers };
  };

  const check = (found: ReturnType<typeof scanGray>, answers: number[][], options = 4) => {
    expect(found.map((d) => d.reading.header.student).sort()).toEqual(answers.map((_, i) => i + 1));
    for (const { reading } of found)
      expect(decideAnswers(reading.fills, options, Array(20).fill(options)).map((a) => Math.log2(a.mask))).toEqual(answers[reading.header.student - 1]);
  };

  it('reads both halves of an A4 page, flat or in perspective', () => {
    const { all, answers } = spread(exam('a5'), [{ x: 0, y: 0, turn: 1 }, { x: 0, y: 148, turn: 1 }], 210, 297);
    check(scanGray(all), answers);
    const page = { ...layoutFor({ paper: 'a4', questions: 1, options: 4, idDigits: 0, written: false, rtl: false })! };
    for (const [pitch, yaw, roll] of [[0, 0, 0], [16, 8, 3], [-12, 14, -6], [5, -18, 90]]) {
      const [w, h] = [1500, 2000];
      const corners = viewCorners(page, w, h, { zoom: roll === 90 ? 0.68 : 0.88, pitch, yaw, roll });
      check(scanGray(photograph(all, page, { width: w, height: h, corners, blur: 0.6, noise: 3 }, seeded(9))), answers);
    }
  });

  it('reads four sheets laid side by side', () => {
    const e = exam('a5');
    const { all, answers } = spread(e, [{ x: 0, y: 0, turn: 0 }, { x: 150, y: 0, turn: 0 }, { x: 0, y: 212, turn: 0 }, { x: 150, y: 212, turn: 0 }], 300, 424);
    check(scanGray(all), answers);
  });
});
