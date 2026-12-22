import { encodeHeader, CODE_COLS, CODE_ROWS } from './code';
import { layoutFor, type Box, type Layout } from './layout';
import { examMax, optionLabel, specOf, versionLetter, type Exam, type Student } from './model';

/**
 * A sheet as a flat list of drawing operations in millimetres. The same list is
 * turned into SVG for printing, painted on a canvas for the live demo, and
 * rasterised without a browser in the tests.
 */
export type TextOp = {
  k: 'text';
  x: number;
  /** Vertical middle of the text. */
  y: number;
  t: string;
  size: number;
  c: string;
  weight: number;
  align: 'left' | 'center' | 'right';
  rtl: boolean;
  /** Shrink to this width if the text is longer. */
  max?: number;
  /** Centre on the drawn glyph rather than the line, for letters in bubbles. */
  optical?: boolean;
};

export type Op =
  | { k: 'disc'; x: number; y: number; r: number; c: string }
  | { k: 'ring'; x: number; y: number; r: number; w: number; c: string }
  | { k: 'rect'; x: number; y: number; w: number; h: number; c: string }
  | { k: 'box'; x: number; y: number; w: number; h: number; s: number; r: number; c: string }
  | { k: 'line'; x1: number; y1: number; x2: number; y2: number; w: number; c: string }
  | TextOp;

const INK = '#0c0e14';
const SOFT = '#565b6e';
const FORM = '#878ca6';
const HAIR = '#c6c9d8';

export interface SheetOptions {
  student?: Student | null;
  version?: number;
}

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
export const localDigits = (s: string | number, n: Exam['numerals']) =>
  n === 'arab' ? String(s).replace(/\d/g, (d) => AR_DIGITS[+d]) : String(s);

export function sheetOps(e: Exam, { student = null, version = 0 }: SheetOptions = {}): { layout: Layout; ops: Op[] } {
  const spec = specOf(e);
  const l = layoutFor(spec);
  if (!l) throw new Error('This many questions does not fit on the page');
  const u = spec.paper === 'a4' ? 1 : 0.84;
  const rtl = spec.rtl;
  const T = (ar: string, en: string) => (rtl ? ar : en);
  const N = (v: string | number) => localDigits(v, e.numerals);
  const ops: Op[] = [];

  const dir = rtl ? -1 : 1;
  const lead = (b: Box) => (rtl ? b.x + b.w : b.x);
  const trail = (b: Box) => (rtl ? b.x : b.x + b.w);
  const start = rtl ? 'right' : 'left';
  const end = rtl ? 'left' : 'right';
  const text = (t: string, x: number, y: number, size: number, o: Partial<TextOp> = {}) => {
    if (t) ops.push({ k: 'text', t, x, y, size: size * u, c: INK, weight: 500, align: start, rtl, ...o });
  };
  const line = (x1: number, y1: number, x2: number, y2: number, w: number, c: string) => ops.push({ k: 'line', x1, y1, x2, y2, w, c });
  const frame = (b: Box) => ops.push({ k: 'box', ...b, s: 0.3, r: 1.6, c: FORM });

  /* Registration */
  for (const f of l.finders) {
    const m = l.finderR / 3.5;
    ops.push({ k: 'ring', x: f.x, y: f.y, r: m * 3, w: m, c: '#000000' }, { k: 'disc', x: f.x, y: f.y, r: m * 1.5, c: '#000000' });
  }
  for (const m of [...l.sideMarks.flat(), ...l.innerMarks])
    ops.push({ k: 'rect', x: m.x - l.markSize / 2, y: m.y - l.markSize / 2, w: l.markSize, h: l.markSize, c: '#000000' });
  const cells = encodeHeader({ ...spec, examId: e.code, student: student?.n ?? 0, version });
  for (let r = 0; r < CODE_ROWS; r++)
    for (let c = 0; c < CODE_COLS; c++) {
      if (!cells[r * CODE_COLS + c]) continue;
      let n = 1;
      while (c + n < CODE_COLS && cells[r * CODE_COLS + c + n]) n++;
      // A hair of vertical overlap avoids white seams between rows in print.
      const { x, y, cell } = l.code;
      ops.push({ k: 'rect', x: x + c * cell, y: y + r * cell, w: n * cell, h: cell + 0.02, c: '#000000' });
      c += n - 1;
    }

  /* Header */
  const h = l.header;
  const chip = e.versions > 1 ? h.h : 0;
  const textMax = h.w - (chip ? chip + 6 : 0);
  text(e.school, lead(h), h.y + 2 * u, 3.3, { c: SOFT, max: textMax });
  text(e.title || T('اختبار', 'Test'), lead(h), h.y + (e.school ? 8.7 : 6) * u, 6.6, { weight: 700, max: textMax });
  const meta = [
    e.subject,
    e.klass && T('الصف ', 'Class ') + N(e.klass),
    e.date && N(e.date.split('-').reverse().join('/')),
    T('الدرجة الكلية ', 'Total ') + N(examMax(e)),
  ].filter(Boolean);
  text(meta.join('  •  '), lead(h), h.y + 15.4 * u, 3.3, { c: SOFT, max: textMax });
  if (chip) {
    const cx = trail(h) - (dir * chip) / 2;
    ops.push({ k: 'disc', x: cx, y: h.y + chip / 2, r: chip / 2 - 0.6, c: INK });
    text(versionLetter(version, e.lang), cx, h.y + chip / 2, 8, { align: 'center', weight: 700, c: '#ffffff', optical: true });
  }

  /* Student */
  const nb = l.name;
  const pad = 3 * u;
  frame(nb);
  text(T('اسم الطالب', 'Name'), lead(nb) + dir * pad, nb.y + 3.4 * u, 2.9, { c: SOFT });
  if (student) {
    const y = nb.y + (nb.h + 5 * u) / 2;
    text(student.name, lead(nb) + dir * pad, y, 5.2, { weight: 700, max: nb.w - 2 * pad - 9 * u });
    text(N(student.n), trail(nb) - dir * pad, y, 4.6, { weight: 700, c: SOFT, align: end });
  }
  if (l.idBox) {
    const b = l.idBox;
    frame(b);
    text(T('رقمك في الكشف: اكتبه ثم ظلّله', 'Your list number: write it, then fill it in'), lead(b) + dir * 2 * u, b.y + 2.9 * u, 2.6, { c: SOFT, max: b.w - 4 * u });
    for (const row of l.idBubbles) {
      const s = l.smallPitch * 0.82;
      const x = rtl ? b.x + b.w - 1.4 * u - s : b.x + 1.4 * u;
      ops.push({ k: 'box', x, y: row[0].y - s / 2, w: s, h: s, s: 0.3, r: 0.6, c: FORM });
    }
    const y = nb.y + nb.h + (b.h - nb.h) / 2 + 0.6;
    const half = nb.w / 2;
    text(T('الصف والشعبة', 'Class'), lead(nb) + dir * pad, y, 2.9, { c: SOFT });
    if (e.klass) text(N(e.klass), lead(nb) + dir * (pad + 20 * u), y, 3.6, { weight: 700, max: half - 24 * u });
    text(T('الدرجة', 'Score'), lead(nb) + dir * (half + pad), y, 2.9, { c: SOFT });
    line(lead(nb) + dir * (half + pad + 11 * u), y + 1.8, trail(nb) - dir, y + 1.8, 0.25, FORM);
  } else {
    const b = l.score;
    frame(b);
    text(T('الدرجة', 'Score'), lead(b) + dir * pad, b.y + 3.4 * u, 2.9, { c: SOFT });
    text(rtl ? `من ${N(examMax(e))}` : `/ ${N(examMax(e))}`, trail(b) - dir * pad, b.y + (b.h + 4 * u) / 2, 4.4, { weight: 700, c: FORM, align: end });
  }

  /* How to fill */
  const g = l.guide;
  const gy = g.y + g.h / 2;
  const gr = 1.75 * u;
  let x = lead(g);
  text(T('ظلّل الدائرة كاملة', 'Fill the whole circle'), x, gy, 3, { c: SOFT });
  x += dir * T('1', '').length * 24 * u + (rtl ? 0 : 29 * u);
  ops.push({ k: 'disc', x: x + dir * gr, y: gy, r: gr, c: INK });
  x += dir * (gr * 2 + 6 * u);
  text(T('وليس هكذا', 'not like this'), x, gy, 3, { c: SOFT });
  x += dir * (rtl ? 15 : 18) * u;
  for (let i = 0; i < 3; i++) {
    const cx = x + dir * gr;
    ops.push({ k: 'ring', x: cx, y: gy, r: gr, w: 0.25, c: FORM });
    if (i === 0) {
      line(cx - 1, gy - 1, cx + 1, gy + 1, 0.4, INK);
      line(cx - 1, gy + 1, cx + 1, gy - 1, 0.4, INK);
    } else if (i === 1) {
      line(cx - 1.1, gy, cx - 0.2, gy + 1, 0.4, INK);
      line(cx - 0.2, gy + 1, cx + 1.5, gy - 1.3, 0.4, INK);
    } else ops.push({ k: 'disc', x: cx, y: gy, r: 0.6, c: INK });
    x += dir * (gr * 2 + 1.8 * u);
  }
  text(T('استخدم قلماً أزرق أو أسود أو رصاصاً', 'Use blue, black or pencil'), trail(g), gy, 3, { c: SOFT, align: end });

  /* Questions */
  l.bubbles.forEach((row, i) => {
    const q = e.questions[i];
    const b = l.rows[i];
    text(N(i + 1), lead(b) + dir * l.pitch * 0.55, b.y + b.h / 2, (l.pitch * 0.5) / u, { align: 'center', weight: 700, optical: true });
    row.forEach((p, o) => {
      if (o >= q.options) return;
      ops.push({ k: 'ring', x: p.x, y: p.y, r: l.bubbleR, w: 0.28, c: FORM });
      text(optionLabel(q, o, e.lang), p.x, p.y, (l.bubbleR * 1.06) / u, { align: 'center', c: FORM, optical: true });
    });
    if (i % 5 === 4 && l.rows[i + 1]?.y > b.y) {
      const y = (b.y + b.h + l.rows[i + 1].y) / 2;
      line(b.x, y, b.x + b.w, y, 0.2, HAIR);
    }
  });

  /* Small number grids */
  const small = (row: { x: number; y: number }[], label: (v: number) => string) =>
    row.forEach((p, v) => {
      ops.push({ k: 'ring', x: p.x, y: p.y, r: l.smallR, w: 0.25, c: FORM });
      text(label(v), p.x, p.y, (l.smallR * 1.1) / u, { align: 'center', c: FORM, optical: true, rtl: false });
    });
  l.idBubbles.forEach((row) => small(row, N));
  if (l.writtenBox) {
    const b = l.writtenBox;
    const [tens, units, half] = l.writtenBubbles;
    frame(b);
    const cy = b.y + b.h / 2;
    text(T('للمعلّم: درجة الأسئلة المقالية', 'Teacher: written-section score'), lead(b) + dir * pad, cy - 2.4 * u, 3.2, { weight: 700 });
    text(T(`من ${N(e.writtenMax)}`, `out of ${N(e.writtenMax)}`), lead(b) + dir * pad, cy + 2.6 * u, 3.2, { c: SOFT });
    small(tens, N);
    small(units, N);
    small(half, () => '½');
    const lx = rtl ? tens[9].x + l.smallPitch * 0.8 : tens[0].x - l.smallPitch * 0.8;
    text(T('عشرات', 'tens'), lx, tens[0].y, 2.6, { c: SOFT, align: end });
    text(T('آحاد', 'units'), lx, units[0].y, 2.6, { c: SOFT, align: end });
  }

  /* Foot */
  const fy = l.height - l.finders[0].y;
  const fx = l.finderR + l.finders[0].x + 3;
  const lx = rtl ? l.width - fx : fx;
  text(T('لمحة', 'Lamha'), lx, fy - 1.9 * u, 3.4, { weight: 700, c: SOFT });
  text(T('تُصحَّح بكاميرا الجوال', 'Graded by phone camera'), lx, fy + 2.1 * u, 2.5, { c: SOFT, max: l.code.x - fx - 3 });
  text(T('لا تكتب على المربعات السوداء', 'Keep the black squares clear'), rtl ? fx : l.width - fx, fy, 2.5, { c: SOFT, align: end, max: l.code.x - fx - 3 });

  return { layout: l, ops };
}
