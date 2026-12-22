/**
 * The data strip printed at the foot of every sheet.
 *
 * 8 data bytes (56 bits of header + CRC-8) are protected by 6 Reed–Solomon
 * parity bytes over GF(256). Up to 2 damaged bytes are repaired; the unused
 * correction capacity, the CRC and the magic nibble keep false positives out,
 * so "the strip decodes" is also how the scanner knows it is looking at a sheet
 * and which way up it is.
 */

export type Paper = 'a4' | 'a5';

export interface SheetSpec {
  paper: Paper;
  questions: number;
  /** Bubble columns reserved per question (2–6). */
  options: number;
  /** 0 = the student is encoded in the strip, 2–3 = the student bubbles a number. */
  idDigits: 0 | 2 | 3;
  /** Whether the sheet has the teacher's written-section score box. */
  written: boolean;
  rtl: boolean;
}

export interface SheetHeader extends SheetSpec {
  examId: number;
  /** 1-based roster number, 0 when unknown. */
  student: number;
  /** 0–3 → forms A–D. */
  version: number;
}

export const CODE_COLS = 28;
export const CODE_ROWS = 4;
export const MAX_QUESTIONS = 100;
export const MAX_STUDENTS = 1023;

const MAGIC = 0xa;
const DATA = 8;
const PARITY = 6;
const TOTAL = DATA + PARITY;
const MAX_FIX = 2;

/* ---------- GF(256) ---------- */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const div = (a: number, b: number) => (a ? EXP[(LOG[a] + 255 - LOG[b]) % 255] : 0);

const GENERATOR = (() => {
  let g = [1];
  for (let i = 0; i < PARITY; i++) {
    const next = new Array<number>(g.length + 1).fill(0);
    g.forEach((c, j) => {
      next[j] ^= c;
      next[j + 1] ^= mul(c, EXP[i]);
    });
    g = next;
  }
  return g;
})();

function rsEncode(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(TOTAL);
  out.set(data);
  for (let i = 0; i < DATA; i++) {
    const f = out[i];
    if (f) for (let j = 1; j < GENERATOR.length; j++) out[i + j] ^= mul(GENERATOR[j], f);
  }
  out.set(data);
  return out;
}

function syndromes(word: Uint8Array): number[] {
  return Array.from({ length: PARITY }, (_, i) => {
    let s = 0;
    for (const b of word) s = mul(s, EXP[i]) ^ b;
    return s;
  });
}

/** Repairs up to MAX_FIX bytes. Returns the number repaired, or -1. */
function rsCorrect(word: Uint8Array): number {
  const s = syndromes(word);
  if (s.every((v) => v === 0)) return 0;

  // One error: S1/S0 = S2/S1 = … = α^position.
  if (s.every((v) => v !== 0)) {
    const x = div(s[1], s[0]);
    if (s.every((v, i) => i === 0 || v === mul(s[i - 1], x))) {
      const pos = TOTAL - 1 - LOG[x];
      if (pos >= 0) {
        word[pos] ^= s[0];
        return 1;
      }
    }
  }
  if (MAX_FIX < 2) return -1;

  // Two errors: solve S[i+2] = a·S[i+1] + b·S[i] and check it on every syndrome.
  const det = mul(s[1], s[1]) ^ mul(s[0], s[2]);
  if (!det) return -1;
  const a = div(mul(s[1], s[2]) ^ mul(s[0], s[3]), det);
  const b = div(mul(s[2], s[2]) ^ mul(s[1], s[3]), det);
  for (let i = 0; i + 2 < PARITY; i++) if (s[i + 2] !== (mul(a, s[i + 1]) ^ mul(b, s[i]))) return -1;

  const roots: number[] = [];
  for (let p = 0; p < TOTAL; p++) {
    const x = EXP[TOTAL - 1 - p];
    if ((mul(x, x) ^ mul(a, x) ^ b) === 0) roots.push(p);
  }
  if (roots.length !== 2) return -1;
  const [x1, x2] = roots.map((p) => EXP[TOTAL - 1 - p]);
  const e2 = div(s[1] ^ mul(s[0], x1), x1 ^ x2);
  word[roots[0]] ^= s[0] ^ e2;
  word[roots[1]] ^= e2;
  return syndromes(word).every((v) => v === 0) ? 2 : -1;
}

function crc8(bytes: Uint8Array): number {
  let c = 0x5a;
  for (const b of bytes) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0x2f) & 0xff : (c << 1) & 0xff;
  }
  return c;
}

/* ---------- header <-> bits ---------- */

const FIELDS: [name: string, bits: number][] = [
  ['magic', 4],
  ['exam', 24],
  ['student', 10],
  ['version', 2],
  ['paper', 1],
  ['questions', 7],
  ['options', 3],
  ['id', 2],
  ['written', 1],
  ['rtl', 1],
  ['spare', 1],
];

/** Breaks up long runs so local thresholding always sees both colours. */
const maskBit = (i: number) => ((i % CODE_COLS) * 5 + ((i / CODE_COLS) | 0) * 3 + ((i * i) % 7)) & 1;

export function encodeHeader(h: SheetHeader): Uint8Array {
  const values: Record<string, number> = {
    magic: MAGIC,
    exam: h.examId & 0xffffff,
    student: h.student,
    version: h.version,
    paper: h.paper === 'a5' ? 1 : 0,
    questions: h.questions,
    options: h.options - 2,
    id: h.idDigits === 0 ? 0 : h.idDigits - 1,
    written: h.written ? 1 : 0,
    rtl: h.rtl ? 1 : 0,
    spare: 0,
  };
  const data = new Uint8Array(DATA);
  let bit = 0;
  for (const [name, size] of FIELDS) {
    const v = values[name];
    if (v < 0 || v >= 2 ** size) throw new RangeError(`${name}=${v} does not fit in ${size} bits`);
    for (let i = size - 1; i >= 0; i--, bit++) if ((v >> i) & 1) data[bit >> 3] |= 128 >> (bit & 7);
  }
  data[DATA - 1] = crc8(data.subarray(0, DATA - 1));
  const word = rsEncode(data);
  const cells = new Uint8Array(CODE_COLS * CODE_ROWS);
  for (let i = 0; i < cells.length; i++) cells[i] = ((word[i >> 3] >> (7 - (i & 7))) & 1) ^ maskBit(i);
  return cells;
}

export function decodeHeader(cells: ArrayLike<number>): (SheetHeader & { fixed: number }) | null {
  const word = new Uint8Array(TOTAL);
  for (let i = 0; i < TOTAL * 8; i++) if (cells[i] ^ maskBit(i)) word[i >> 3] |= 128 >> (i & 7);
  const fixed = rsCorrect(word);
  if (fixed < 0 || crc8(word.subarray(0, DATA - 1)) !== word[DATA - 1]) return null;

  const v: Record<string, number> = {};
  let bit = 0;
  for (const [name, size] of FIELDS) {
    let n = 0;
    for (let i = 0; i < size; i++, bit++) n = (n << 1) | ((word[bit >> 3] >> (7 - (bit & 7))) & 1);
    v[name] = n;
  }
  if (v.magic !== MAGIC || v.spare || v.questions < 1 || v.questions > MAX_QUESTIONS || v.options > 4 || v.id > 2) return null;
  return {
    examId: v.exam,
    student: v.student,
    version: v.version,
    paper: v.paper ? 'a5' : 'a4',
    questions: v.questions,
    options: v.options + 2,
    idDigits: (v.id === 0 ? 0 : v.id + 1) as 0 | 2 | 3,
    written: !!v.written,
    rtl: !!v.rtl,
    fixed,
  };
}
