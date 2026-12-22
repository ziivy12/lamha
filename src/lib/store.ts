import { useEffect, useState } from 'preact/hooks';
import type { Exam, Result } from '../core/model';

/**
 * Everything lives in this browser's IndexedDB. Exams and results are mirrored
 * in memory; sheet images are read from disk only when shown.
 */

export interface Images {
  id: string;
  sheet?: Blob;
  name?: Blob;
}

const exams = new Map<string, Exam>();
const results = new Map<string, Map<string, Result>>();
const listeners = new Set<() => void>();
const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('lamha') : null;

const wrap = <T,>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

let opening: Promise<IDBDatabase> | null = null;
const open = () =>
  (opening ??= new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open('lamha', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('exams', { keyPath: 'uid' });
      r.result.createObjectStore('results', { keyPath: 'id' }).createIndex('exam', 'exam');
      r.result.createObjectStore('images', { keyPath: 'id' });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));

async function write(stores: string[], work: (tx: IDBTransaction) => void) {
  const db = await open();
  await new Promise<void>((ok, no) => {
    const tx = db.transaction(stores, 'readwrite');
    tx.oncomplete = () => ok();
    tx.onerror = tx.onabort = () => no(tx.error);
    work(tx);
  });
}

const notify = () => listeners.forEach((f) => f());
const announce = () => {
  notify();
  channel?.postMessage('changed');
};

export async function load() {
  const tx = (await open()).transaction(['exams', 'results']);
  const [es, rs] = await Promise.all([wrap(tx.objectStore('exams').getAll()), wrap(tx.objectStore('results').getAll())]);
  exams.clear();
  results.clear();
  for (const e of es as Exam[]) exams.set(e.uid, e);
  for (const r of rs as Result[]) bucket(r.exam).set(r.id, r);
  notify();
}
if (channel) channel.onmessage = () => void load();

function bucket(exam: string) {
  let b = results.get(exam);
  if (!b) results.set(exam, (b = new Map()));
  return b;
}

export const allExams = () => [...exams.values()].sort((a, b) => b.updatedAt - a.updatedAt);
export const getExam = (uid: string) => exams.get(uid);
export const examByCode = (code: number) => [...exams.values()].find((e) => e.code === code);
export const resultsOf = (uid: string) => [...(results.get(uid)?.values() ?? [])].sort((a, b) => a.at - b.at);

export async function saveExam(e: Exam, touch = true) {
  const next = touch ? { ...e, updatedAt: Date.now() } : e;
  exams.set(next.uid, next);
  notify();
  await write(['exams'], (tx) => tx.objectStore('exams').put(next));
  announce();
}

export async function saveResult(r: Result, images?: Omit<Images, 'id'>) {
  bucket(r.exam).set(r.id, r);
  notify();
  await write(['results', 'images'], (tx) => {
    tx.objectStore('results').put(r);
    if (images) tx.objectStore('images').put({ ...images, id: r.id });
  });
  announce();
}

export async function removeResult(r: Result) {
  bucket(r.exam).delete(r.id);
  notify();
  await write(['results', 'images'], (tx) => {
    tx.objectStore('results').delete(r.id);
    tx.objectStore('images').delete(r.id);
  });
  announce();
}

export async function removeExam(uid: string) {
  const ids = resultsOf(uid).map((r) => r.id);
  exams.delete(uid);
  results.delete(uid);
  notify();
  await write(['exams', 'results', 'images'], (tx) => {
    tx.objectStore('exams').delete(uid);
    for (const id of ids) {
      tx.objectStore('results').delete(id);
      tx.objectStore('images').delete(id);
    }
  });
  announce();
}

export async function imagesOf(id: string): Promise<Images | undefined> {
  return wrap((await open()).transaction('images').objectStore('images').get(id));
}

/* ---------- backup ---------- */

interface Backup {
  app: 'lamha';
  version: 1;
  at: number;
  exams: Exam[];
  results: Result[];
}

export function backup(): Backup {
  return { app: 'lamha', version: 1, at: Date.now(), exams: allExams().filter((e) => !e.demo), results: [...exams.values()].filter((e) => !e.demo).flatMap((e) => resultsOf(e.uid)) };
}

const isExam = (e: unknown): e is Exam => {
  const x = e as Exam;
  return !!x && typeof x.uid === 'string' && typeof x.code === 'number' && Array.isArray(x.questions) && x.questions.length > 0 && Array.isArray(x.keys) && Array.isArray(x.roster);
};
const isResult = (r: unknown): r is Result => {
  const x = r as Result;
  return !!x && typeof x.id === 'string' && typeof x.exam === 'string' && Array.isArray(x.answers) && Array.isArray(x.marks) && Array.isArray(x.checked);
};

/** Adds everything from a backup file; the newer copy of an exam wins. */
export async function restore(data: unknown): Promise<number> {
  const b = data as Partial<Backup>;
  if (b?.app !== 'lamha' || !Array.isArray(b.exams) || !Array.isArray(b.results)) throw new Error('not a backup');
  const es = b.exams.filter(isExam).filter((e) => (exams.get(e.uid)?.updatedAt ?? 0) <= e.updatedAt);
  const known = new Set([...exams.keys(), ...es.map((e) => e.uid)]);
  const rs = b.results.filter(isResult).filter((r) => known.has(r.exam) && (results.get(r.exam)?.get(r.id)?.at ?? 0) <= r.at);
  await write(['exams', 'results'], (tx) => {
    es.forEach((e) => tx.objectStore('exams').put(e));
    rs.forEach((r) => tx.objectStore('results').put(r));
  });
  await load();
  channel?.postMessage('changed');
  return es.length;
}

/* ---------- hooks ---------- */

export function useStore<T>(select: () => T): T {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  return select();
}

/** An object URL for one stored image, released when no longer shown. */
export function useImage(id: string | undefined, which: 'sheet' | 'name'): string | null | undefined {
  const [url, set] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    set(undefined);
    if (id)
      imagesOf(id).then((i) => {
        const blob = i?.[which];
        if (!live) return;
        made = blob ? URL.createObjectURL(blob) : null;
        set(made);
      });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id, which]);
  return url;
}
