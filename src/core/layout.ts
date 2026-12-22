import { CODE_COLS, CODE_ROWS, type SheetSpec } from './code';
import type { Pt } from './geometry';

/**
 * Sheet geometry, in millimetres. The printer and the scanner both derive every
 * position from this one function, so they cannot disagree.
 */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Layout {
  spec: SheetSpec;
  width: number;
  height: number;
  /** Bullseye centres: top-left, top-right, bottom-right, bottom-left. */
  finders: [Pt, Pt, Pt, Pt];
  finderR: number;
  /** Small squares that let the scanner follow curled paper. */
  sideMarks: Pt[][];
  innerMarks: Pt[];
  markSize: number;
  code: Box & { cell: number };
  /** bubbles[question][option] */
  bubbles: Pt[][];
  bubbleR: number;
  pitch: number;
  /** One box per question row, used for labels and for cropping. */
  rows: Box[];
  columns: Box[];
  /** idBubbles[digit][value] */
  idBubbles: Pt[][];
  idBox: Box | null;
  /** [tens 0–9, units 0–9, [half]] */
  writtenBubbles: Pt[][];
  writtenBox: Box | null;
  smallR: number;
  smallPitch: number;
  header: Box;
  fields: Box;
  /** Where the student's name is written or printed. */
  name: Box;
  /** Where the mark is written. */
  score: Box;
  guide: Box;
}

const cache = new Map<string, Layout | null>();

export function layoutFor(spec: SheetSpec): Layout | null {
  const key = [spec.paper, spec.questions, spec.options, spec.idDigits, +spec.written, +spec.rtl].join();
  let l = cache.get(key);
  if (l === undefined) cache.set(key, (l = build(spec)));
  return l;
}

/** The most questions that fit on a sheet with these settings. */
export function capacity(spec: Omit<SheetSpec, 'questions'>): number {
  let best = 0;
  for (let q = 5; q <= 100; q += 5) if (layoutFor({ ...spec, questions: q })) best = q;
  return best;
}

function build(spec: SheetSpec): Layout | null {
  const a4 = spec.paper === 'a4';
  const width = a4 ? 210 : 148;
  const height = a4 ? 297 : 210;
  const inset = a4 ? 13 : 10.5;
  const finderR = a4 ? 4.2 : 3.5;
  const markSize = a4 ? 2.6 : 2.2;
  const cell = a4 ? 2.4 : 2.1;
  const L = inset + finderR + (a4 ? 4 : 3);
  const R = width - L;
  const contentW = R - L;
  /** Mirrors an x coordinate on right-to-left sheets. */
  const mx = (x: number) => (spec.rtl ? width - x : x);
  const box = (x: number, y: number, w: number, h: number): Box => ({ x: spec.rtl ? width - x - w : x, y, w, h });

  const finders: Layout['finders'] = [
    { x: inset, y: inset },
    { x: width - inset, y: inset },
    { x: width - inset, y: height - inset },
    { x: inset, y: height - inset },
  ];

  const code = {
    x: (width - CODE_COLS * cell) / 2,
    y: height - inset - (CODE_ROWS * cell) / 2,
    w: CODE_COLS * cell,
    h: CODE_ROWS * cell,
    cell,
  };

  const smallPitch = a4 ? 5.8 : 5;
  const smallR = a4 ? 2.05 : 1.8;

  const headerTop = inset - finderR;
  const header = box(L, headerTop, contentW, a4 ? 17.5 : 14.5);
  const fieldsY = header.y + header.h + (a4 ? 4 : 2.5);
  const idW = 10 * smallPitch + (a4 ? 9 : 7);
  const labelH = a4 ? 5 : 4.2;
  const fieldsH = spec.idDigits ? labelH + spec.idDigits * smallPitch + 2.5 : a4 ? 17 : 14;
  const fields = box(L, fieldsY, contentW, fieldsH);

  // The number grid sits at the trailing edge; the name field takes what is left.
  const idBox = spec.idDigits ? box(L + contentW - idW, fieldsY, idW, fieldsH) : null;
  const nameW = spec.idDigits ? contentW - idW - 5 : contentW * 0.64;
  const name = box(L, fieldsY, nameW, spec.idDigits ? Math.min(fieldsH * 0.52, 14) : fieldsH);
  const idBubbles: Pt[][] = [];
  for (let d = 0; d < spec.idDigits; d++) {
    const y = fieldsY + labelH + (d + 0.5) * smallPitch + 0.4;
    // Numbers always read left to right, whatever the sheet's language.
    const x0 = idBox!.x + (spec.rtl ? 1 : idW - 10 * smallPitch - 1);
    idBubbles.push(Array.from({ length: 10 }, (_, v) => ({ x: x0 + (v + 0.5) * smallPitch, y })));
  }

  const sw = contentW - nameW - (a4 ? 4 : 3.4);
  const score = spec.idDigits
    ? box(L + nameW * 0.5 + (a4 ? 14 : 11.5), name.y + name.h + 1.5, nameW * 0.5 - (a4 ? 15 : 12.5), fieldsH - name.h - 2)
    : box(L + contentW - sw, fieldsY, sw, fieldsH);

  const guide = box(L, fieldsY + fieldsH + (a4 ? 2.5 : 1.8), contentW, a4 ? 6 : 5);

  let bottom = code.y - (a4 ? 4 : 3);
  let writtenBox: Box | null = null;
  const writtenBubbles: Pt[][] = [];
  if (spec.written) {
    const h = 2 * smallPitch + (a4 ? 4 : 3);
    writtenBox = box(L, bottom - h, contentW, h);
    bottom -= h + (a4 ? 4 : 2.5);
    const halfW = smallPitch * 1.8;
    const x0 = spec.rtl ? writtenBox.x + 3 + halfW : writtenBox.x + writtenBox.w - 3 - halfW - 10 * smallPitch;
    for (let r = 0; r < 2; r++) {
      const y = writtenBox.y + h / 2 + (r - 0.5) * smallPitch;
      writtenBubbles.push(Array.from({ length: 10 }, (_, v) => ({ x: x0 + (v + 0.5) * smallPitch, y })));
    }
    writtenBubbles.push([
      { x: spec.rtl ? writtenBox.x + 3 + smallPitch * 0.6 : writtenBox.x + writtenBox.w - 3 - smallPitch * 0.6, y: writtenBox.y + h / 2 },
    ]);
  }

  const top = guide.y + guide.h + (a4 ? 3.5 : 2.5);
  const grid = fitGrid(spec, contentW, bottom - top, a4);
  if (!grid) return null;
  const { pitch, rowH, cols, perCol, colW, gap } = grid;

  const usedW = cols * colW;
  // Spread columns over the page, but never so far that a lone column floats.
  const gutter = cols > 1 ? Math.min((contentW - usedW) / (cols - 1), 26) : 0;
  const startX = L + (contentW - usedW - gutter * (cols - 1)) / 2;
  const numW = pitch * 1.3;
  const bubbles: Pt[][] = [];
  const rows: Box[] = [];
  const columns: Box[] = [];
  for (let c = 0; c < cols; c++) {
    const x = startX + c * (colW + gutter);
    const count = Math.min(perCol, spec.questions - c * perCol);
    if (count <= 0) break;
    columns.push(box(x, top, colW, count * rowH + Math.floor((count - 1) / 5) * gap));
    for (let i = 0; i < count; i++) {
      const y = top + (i + 0.5) * rowH + Math.floor(i / 5) * gap;
      rows.push(box(x, y - rowH / 2, colW, rowH));
      bubbles.push(Array.from({ length: spec.options }, (_, o) => ({ x: mx(x + numW + (o + 0.5) * pitch), y })));
    }
  }

  const levels = a4 ? 6 : 5;
  const span = height - 2 * inset;
  const ys = Array.from({ length: levels }, (_, i) => inset + (span * (i + 1)) / (levels + 1));
  const sideMarks = [ys.map((y) => ({ x: inset, y })), ys.map((y) => ({ x: width - inset, y }))];

  const gridBottom = Math.max(...columns.map((c) => c.y + c.h));
  const innerX: number[] = [];
  const clear = markSize / 2 + 1.6;
  if (columns.length > 1) for (let c = 1; c < columns.length; c++) innerX.push(startX + c * colW + (c - 0.5) * gutter);
  else for (const x of [startX - 7, startX + colW + 7]) if (x > L && x < R) innerX.push(x);
  const innerMarks: Pt[] = [];
  if (columns.length === 1 || gutter >= clear * 2)
    for (const x of innerX) for (const y of ys) if (y > top + 2 && y < gridBottom + 2) innerMarks.push({ x: mx(x), y });

  return {
    spec, width, height, finders, finderR, sideMarks, innerMarks, markSize, code,
    bubbles, bubbleR: pitch * 0.355, pitch, rows, columns,
    idBubbles, idBox, writtenBubbles, writtenBox, smallR, smallPitch,
    header, fields, name, score, guide,
  };
}

/** Picks the largest bubbles that fit, then the column count that best fills the page. */
function fitGrid(spec: SheetSpec, w: number, h: number, a4: boolean) {
  const max = a4 ? 9.6 : 8.6;
  const min = a4 ? 6.4 : 5.8;
  const minGutter = a4 ? 6.4 : 5.6;
  for (let pitch = max; pitch >= min - 1e-9; pitch -= 0.1) {
    let best: { pitch: number; cols: number; perCol: number; colW: number; gap: number; cost: number } | null = null;
    const colW = pitch * 1.3 + spec.options * pitch;
    const gap = pitch * 0.4;
    for (let cols = 1; cols <= 6; cols++) {
      let perCol = Math.ceil(spec.questions / cols);
      if (cols > 1) perCol = Math.ceil(perCol / 5) * 5;
      if (cols > 1 && perCol * (cols - 1) >= spec.questions) continue;
      const used = cols * colW + (cols - 1) * minGutter;
      if (used > w || perCol * pitch + Math.floor((perCol - 1) / 5) * gap > h) continue;
      const cost = Math.abs(used / w - 0.82) + (cols === 1 && spec.questions > 12 ? 0.3 : 0);
      if (!best || cost < best.cost) best = { pitch, cols, perCol, colW, gap, cost };
    }
    if (best) {
      // Short tests get airier rows instead of an empty half page.
      const free = (h - Math.floor((best.perCol - 1) / 5) * best.gap) / best.perCol;
      return { ...best, rowH: Math.min(free, pitch * 1.34) };
    }
  }
  return null;
}
