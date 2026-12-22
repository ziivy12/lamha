import { useEffect, useState } from 'preact/hooks';
import type { Exam } from '../core/model';
import { pages } from './media';
import { pushResults } from './pairing';
import { interpret, keep, sameSheet, Scanner } from './scanner';
import { getExam } from './store';

export type Why = 'file' | 'foreign' | 'old' | 'corners';

/**
 * Grading a pile of uploaded sheets. It lives outside the page that started it,
 * so moving to the results halfway does not lose the rest of the pile.
 */
export interface Batch {
  running: boolean;
  /** Pages looked at, out of all pages in the files. */
  done: number;
  total: number;
  /** Sheets graded. */
  good: number;
  failed: { label: string; why: Why }[];
}

const batches = new Map<string, Batch>();
/** Files added while a batch is running join the end of it. */
const queues = new Map<string, File[][]>();
const listeners = new Set<() => void>();

const set = (uid: string, p: Partial<Batch>) => {
  batches.set(uid, { ...batches.get(uid)!, ...p });
  listeners.forEach((f) => f());
};

export function useBatch(uid: string): Batch | undefined {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  return batches.get(uid);
}

const warn = (e: BeforeUnloadEvent) => e.preventDefault();

/** Resolves with the finished batch, or nothing if the files joined a running one. */
export async function gradeFiles({ uid }: Exam, files: File[]): Promise<Batch | undefined> {
  if (!files.length) return;
  if (batches.get(uid)?.running) {
    queues.get(uid)!.push(files);
    set(uid, { total: batches.get(uid)!.total + files.length });
    return;
  }
  const queue = [files];
  queues.set(uid, queue);
  set(uid, { running: true, done: 0, total: files.length, good: 0, failed: [] });
  addEventListener('beforeunload', warn);
  const scanner = new Scanner();
  const fail = (label: string, why: Why) => set(uid, { failed: [...batches.get(uid)!.failed, { label, why }] });
  try {
    for (let next = queue.shift(); next; next = queue.shift()) {
      // A PDF turns out to be many pages once it is opened.
      let known = next.length;
      const count = (n: number) => {
        set(uid, { total: batches.get(uid)!.total + n - known });
        known = n;
      };
      for await (const p of pages(next, count)) {
        const exam = getExam(uid);
        if (!exam) return;
        if ('error' in p) fail(p.label, 'file');
        else {
          const all = (await scanner.scan(p.image)).readings ?? [];
          const mine = all.flatMap((r, i) => (sameSheet(exam, r) ? [i] : []));
          for (const i of mine) await keep(exam, interpret(exam, all[i]), scanner, i);
          if (mine.length) set(uid, { good: batches.get(uid)!.good + mine.length });
          else fail(p.label, !all[0] ? 'corners' : all[0].header.examId === exam.code ? 'old' : 'foreign');
        }
        set(uid, { done: batches.get(uid)!.done + 1 });
        pushResults(uid);
      }
    }
  } finally {
    scanner.stop();
    set(uid, { running: false });
    if (![...batches.values()].some((b) => b.running)) removeEventListener('beforeunload', warn);
  }
  return batches.get(uid);
}
