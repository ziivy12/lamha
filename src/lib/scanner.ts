import { decideAnswers, decideNumber, decideWritten, needsReview, type Answer } from '../core/decide';
import type { Layout } from '../core/layout';
import { specOf, splitAnswers, uid, type Exam, type Result } from '../core/model';
import type { SheetReading } from '../core/scan';
import type { Shot } from '../core/simulate';
import type { Gray } from '../core/vision';
import type { RawImage, Reply, Request } from '../worker';
import { getExam, imagesOf, resultsOf, saveResult, type Images } from './store';

type Body = Request extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never;

/** Promise wrapper around the vision worker. */
export class Scanner {
  private worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
  private next = 1;
  private waiting = new Map<number, (r: Reply) => void>();

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      this.waiting.get(data.id)?.(data);
      this.waiting.delete(data.id);
    };
  }

  private call(body: Body, transfer: Transferable[] = []): Promise<Reply> {
    const id = this.next++;
    return new Promise((ok) => {
      this.waiting.set(id, ok);
      this.worker.postMessage({ ...body, id } as Request, transfer);
    });
  }

  scan = (image: RawImage) => this.call({ op: 'scan', image }, [image.data.buffer]);
  flatten = (index: number, width = 1000) => this.call({ op: 'flatten', index, width });
  demoPage = (page: Gray) => this.call({ op: 'page', page }, [page.data.buffer as ArrayBuffer]);
  demo = (layout: Layout, shot: Shot) => this.call({ op: 'demo', layout, shot });
  stop = () => this.worker.terminate();
}

/* ---------- from measurements to a result ---------- */

export interface Read {
  reading: SheetReading;
  answers: Answer[];
  student: number;
  written: number | null;
  /** Things a person should look at. */
  doubts: number;
}

export function interpret(e: Exam, r: SheetReading): Read {
  const answers = decideAnswers(r.fills, r.header.options, e.questions.map((q) => q.options));
  const written = decideWritten(r.writtenFills);
  const bubbled = r.header.student || (decideNumber(r.idFills, r.header.idDigits) ?? 0);
  // A number outside the class list is a slip of the pen, not a student.
  const student = e.roster.length && bubbled > e.roster.length ? 0 : bubbled;
  return {
    reading: r,
    answers,
    student,
    written: e.writtenMax && written.score !== null && written.sure ? Math.min(e.writtenMax, written.score) : null,
    doubts: answers.filter((a, i) => !e.questions[i].void && needsReview(a.mark)).length,
  };
}

/** Whether a scanned sheet was printed with the exam's current settings. */
export function sameSheet(e: Exam, r: SheetReading): boolean {
  const s = specOf(e);
  const h = r.header;
  return h.examId === e.code && h.questions === s.questions && h.options === s.options && h.paper === s.paper && h.rtl === s.rtl && h.idDigits === s.idDigits && h.written === s.written;
}

const differences = (a: Answer[], b: Answer[]) => a.reduce((n, x, i) => n + (x.mask !== b[i]?.mask ? 1 : 0), 0);

export type Phase = 'reading' | 'done' | 'held';

export interface Live {
  phase: Phase;
  read: Read;
}

/**
 * Watches the camera's readings over time. A sheet is accepted once several
 * frames, averaged together, keep giving the same answers; it is then held so
 * that the same sheet is not graded twice while it stays in view.
 */
export class Tracker {
  private key = '';
  private sum: SheetReading | null = null;
  private n = 0;
  private prev: Read | null = null;
  private accepted: { key: string; read: Read } | null = null;
  private seen = 0;

  constructor(private exam: () => Exam) {}

  /** Forget the held sheet, e.g. when the teacher removes the result. */
  release() {
    this.accepted = null;
    this.restart();
  }

  private restart() {
    this.sum = this.prev = null;
    this.n = 0;
  }

  push(r: SheetReading | undefined, now: number): Live | null {
    if (!r) {
      if (now - this.seen > 600) this.restart();
      return null;
    }
    const gone = now - this.seen > 600;
    this.seen = now;
    const e = this.exam();
    const single = interpret(e, r);
    const key = `${r.header.examId}/${r.header.student}/${r.header.version}`;
    const limit = Math.max(2, Math.ceil(r.header.questions * 0.15));

    if (this.accepted?.key === key) {
      const change = differences(single.answers, this.accepted.read.answers);
      const other = single.student && this.accepted.read.student && single.student !== this.accepted.read.student;
      if (change <= limit && !other) return { phase: 'held', read: { ...this.accepted.read, reading: r } };
    }

    if (key !== this.key || gone || (this.prev && differences(single.answers, this.prev.answers) > limit)) this.restart();
    this.key = key;
    this.n++;
    if (!this.sum) this.sum = { ...r, fills: r.fills.slice(), idFills: r.idFills.slice(), writtenFills: r.writtenFills.slice() };
    else for (const f of ['fills', 'idFills', 'writtenFills'] as const) r[f].forEach((v, i) => (this.sum![f][i] += v));

    const mean = (f: Float32Array) => f.map((v) => v / this.n);
    const read = {
      ...interpret(e, { ...r, fills: mean(this.sum.fills), idFills: mean(this.sum.idFills), writtenFills: mean(this.sum.writtenFills) }),
    };
    read.reading = r;
    const steady = this.prev && differences(read.answers, this.prev.answers) === 0 && read.student === this.prev.student;
    this.prev = read;

    const clear = read.doubts === 0 && (read.student > 0 || !r.header.idDigits);
    if (steady && r.sharpness > 0.3 && this.n >= (clear ? 2 : 6)) {
      this.accepted = { key, read };
      this.restart();
      return { phase: 'done', read };
    }
    return { phase: 'reading', read };
  }
}

/* ---------- saving ---------- */

export async function toJpeg(img: RawImage, quality = 0.72): Promise<Blob | undefined> {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d')!.putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return new Promise((ok) => c.toBlob((b) => ok(b ?? undefined), 'image/jpeg', quality));
}

export interface Kept {
  result: Result;
  /** What this scan replaced, so that it can be put back. */
  before?: { result: Result; images?: Images };
}

/**
 * Stores a reading. A named sheet scanned again replaces its earlier result, but
 * keeps the written score if the new scan has none.
 */
export async function keep(e: Exam, read: Read, scanner: Scanner, index: number): Promise<Kept> {
  const flat = await scanner.flatten(index);
  const images = { sheet: flat.sheet && (await toJpeg(flat.sheet)), name: flat.name && (await toJpeg(flat.name)) };
  const { answers, marks } = splitAnswers(read.answers);
  const named = read.reading.header.student > 0;
  const same = (a: Result) => a.answers.reduce((n, m, i) => n + (m !== answers[i] ? 1 : 0), 0) <= 2;
  // Photocopied sheets carry no name, so a rescan is recognised by its answers.
  const old = resultsOf(e.uid).find((r) => r.student > 0 && r.student === read.student && (named || same(r)));
  const before = old && { result: old, images: await imagesOf(old.id) };
  const result: Result = {
    id: old?.id ?? uid(),
    exam: e.uid,
    student: read.student,
    version: Math.min(read.reading.header.version, e.versions - 1),
    answers,
    marks,
    written: read.written ?? old?.written ?? null,
    checked: [],
    at: Date.now(),
  };
  // The exam may have been deleted in another tab meanwhile.
  if (getExam(e.uid)) await saveResult(result, images);
  return { result, before };
}
