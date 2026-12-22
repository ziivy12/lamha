import type { Paper, SheetSpec } from './code';
import type { Answer, Mark } from './decide';

export type Lang = 'ar' | 'en';

export interface Question {
  options: number;
  /** True/false questions print their own letters. */
  tf?: boolean;
  weight: number;
  /** Cancelled: every student gets the marks. */
  void?: boolean;
}

export interface Student {
  n: number;
  name: string;
}

export interface Exam {
  uid: string;
  /** 24-bit number printed in the data strip. */
  code: number;
  title: string;
  subject: string;
  klass: string;
  school: string;
  date: string;
  lang: Lang;
  numerals: 'latn' | 'arab';
  paper: Paper;
  questions: Question[];
  versions: number;
  /** keys[version][question] = bitmask of accepted options. */
  keys: number[][];
  /** Marks for hand-graded questions; 0 = none. */
  writtenMax: number;
  idDigits: 0 | 2 | 3;
  roster: Student[];
  demo?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Result {
  id: string;
  exam: string;
  /** Roster number; 0 when not identified yet. */
  student: number;
  version: number;
  answers: number[];
  marks: Mark[];
  written: number | null;
  /** Questions the teacher has confirmed or corrected by hand. */
  checked: number[];
  at: number;
}

export const uid = () => {
  const b = crypto.getRandomValues(new Uint8Array(9));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_');
};

export const examCode = () => crypto.getRandomValues(new Uint32Array(1))[0] & 0xffffff;

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function newExam(p: Partial<Exam> = {}): Exam {
  const now = Date.now();
  const questions = p.questions ?? Array.from({ length: 20 }, () => ({ options: 4, weight: 1 }));
  const versions = p.versions ?? 1;
  return {
    uid: uid(),
    code: examCode(),
    title: '',
    subject: '',
    klass: '',
    school: '',
    date: today(),
    lang: 'ar',
    numerals: 'latn',
    paper: 'a4',
    questions,
    versions,
    keys: Array.from({ length: versions }, () => questions.map(() => 0)),
    writtenMax: 0,
    idDigits: 0,
    roster: [],
    createdAt: now,
    updatedAt: now,
    ...p,
  };
}

export const specOf = (e: Exam): SheetSpec => ({
  paper: e.paper,
  questions: e.questions.length,
  options: Math.max(2, ...e.questions.map((q) => q.options)),
  idDigits: e.idDigits,
  written: e.writtenMax > 0,
  rtl: e.lang === 'ar',
});

const AR = ['أ', 'ب', 'ج', 'د', 'هـ', 'و'];
const EN = ['A', 'B', 'C', 'D', 'E', 'F'];

export const versionLetter = (v: number, lang: Lang) => (lang === 'ar' ? AR : EN)[v];

export function optionLabel(q: Question, o: number, lang: Lang): string {
  if (q.tf) return lang === 'ar' ? ['ص', 'خ'][o] : ['T', 'F'][o];
  return (lang === 'ar' ? AR : EN)[o];
}

export const maskLabel = (q: Question, mask: number, lang: Lang) =>
  Array.from({ length: q.options }, (_, o) => o)
    .filter((o) => (mask >> o) & 1)
    .map((o) => optionLabel(q, o, lang))
    .join(lang === 'ar' ? '، ' : ', ');

export const bits = (m: number) => {
  let n = 0;
  for (; m; m &= m - 1) n++;
  return n;
};

export const examMax = (e: Exam) => e.questions.reduce((s, q) => s + q.weight, 0) + e.writtenMax;

export const keyMissing = (e: Exam, v: number) => e.questions.filter((q, i) => !q.void && !e.keys[v]?.[i]).length;

export const keyReady = (e: Exam) => Array.from({ length: e.versions }, (_, v) => keyMissing(e, v)).every((n) => n === 0);

export const isRight = (q: Question, key: number, answer: number) => !!q.void || (bits(answer) === 1 && (key & answer) !== 0);

export interface Score {
  choice: number;
  written: number;
  total: number;
  max: number;
  percent: number;
  right: number;
  /** The written part exists but has not been entered. */
  pending: boolean;
}

export function scoreOf(e: Exam, r: Pick<Result, 'answers' | 'version' | 'written'>): Score {
  const key = e.keys[r.version] ?? e.keys[0];
  let choice = 0;
  let right = 0;
  e.questions.forEach((q, i) => {
    if (isRight(q, key[i], r.answers[i] ?? 0)) {
      choice += q.weight;
      right++;
    }
  });
  const written = Math.min(e.writtenMax, r.written ?? 0);
  const max = examMax(e);
  const total = Math.round((choice + written) * 100) / 100;
  return {
    choice,
    written,
    total,
    max,
    right,
    percent: max ? (total / max) * 100 : 0,
    pending: e.writtenMax > 0 && r.written === null,
  };
}

export const splitAnswers = (a: Answer[]) => ({ answers: a.map((x) => x.mask), marks: a.map((x) => x.mark) });

/** Grade bands used in Omani schools for grades 5–12. */
export const BANDS = [
  { min: 90, ar: 'أ', en: 'A' },
  { min: 80, ar: 'ب', en: 'B' },
  { min: 65, ar: 'ج', en: 'C' },
  { min: 50, ar: 'د', en: 'D' },
  { min: 0, ar: 'هـ', en: 'E' },
] as const;

export const bandOf = (percent: number) => BANDS.findIndex((b) => percent >= b.min - 1e-9);
