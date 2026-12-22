import { useEffect, useState } from 'preact/hooks';
import type { Exam, Result } from '../core/model';
import { b64, dropLink, Link, newLink, savedLink, saveLink, unb64, type LinkId, type LinkState, type Message } from './link';
import { getExam, imagesOf, removeResult, resultsOf, saveExam, saveResult, type Images } from './store';

/**
 * Keeps a computer and a phone on the same exam. The computer owns the exam and
 * sends it over; the phone grades and sends results until each one is confirmed,
 * so sheets scanned while offline arrive later.
 */
export interface Pair {
  uid: string;
  id: LinkId;
  side: 'phone' | 'computer';
  state: LinkState;
  /** Results not confirmed by the computer yet. */
  waiting: number;
  link: Link;
}

const pairs = new Map<string, Pair>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

export function usePair(uid: string): Pair | undefined {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  return pairs.get(uid);
}

export const pairUrl = (id: LinkId) => `${location.origin}${location.pathname}#/link/${id.room}/${id.key}`;

/* ---------- computer ---------- */

export function hostPair(uid: string): Pair {
  const old = pairs.get(uid);
  if (old) return old;
  const saved = savedLink(uid);
  const id = saved?.side === 'computer' ? { room: saved.room, key: saved.key } : newLink();
  saveLink(uid, { ...id, side: 'computer' });
  let sent = 0;
  const sendExam = () => {
    const exam = getExam(uid);
    if (exam) {
      sent = exam.updatedAt;
      void link.send({ t: 'exam', exam });
    }
  };
  const link: Link = new Link(
    id,
    async (m) => {
      if (m.t === 'hello') sendExam();
      else if (m.t === 'ping') {
        if ((getExam(uid)?.updatedAt ?? 0) > sent) sendExam();
      } else if (m.t === 'result' && m.result.exam === uid && getExam(uid)) {
        const mine = resultsOf(uid).find((r) => r.id === m.result.id);
        if (!mine || mine.at < m.result.at) await saveResult(m.result, { sheet: blob(m.sheet), name: blob(m.name) });
        void link.send({ t: 'ack', id: m.result.id, at: m.result.at });
      } else if (m.t === 'drop') {
        const mine = resultsOf(uid).find((r) => r.id === m.id);
        // Kept if it was changed here after the phone last sent it.
        if (mine && mine.at <= m.at) await removeResult(mine);
        void link.send({ t: 'dropped', id: m.id });
      }
    },
    (state) => update(uid, { state }),
  );
  const pair: Pair = { uid, id, side: 'computer', state: 'connecting', waiting: 0, link };
  pairs.set(uid, pair);
  changed();
  return pair;
}

/* ---------- phone ---------- */

const ACKED = (uid: string) => `lamha:sent:${uid}`;
const acked = (uid: string): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(ACKED(uid)) ?? '{}');
  } catch {
    return {};
  }
};
const unsent = (uid: string) => {
  const done = acked(uid);
  return resultsOf(uid).filter((r) => (done[r.id] ?? 0) < r.at);
};

const DROPS = (uid: string) => `lamha:drop:${uid}`;
const drops = (uid: string): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(DROPS(uid)) ?? '{}');
  } catch {
    return {};
  }
};

/** Deletes a result here and, if a linked computer has a copy, there too. */
export async function discard(r: Result) {
  await removeResult(r);
  if (savedLink(r.exam)?.side !== 'phone') return;
  localStorage.setItem(DROPS(r.exam), JSON.stringify({ ...drops(r.exam), [r.id]: r.at }));
  void flush(r.exam);
}

let flushing = false;
async function flush(uid: string) {
  const p = pairs.get(uid);
  if (!p || p.side !== 'phone') return;
  update(uid, { waiting: unsent(uid).length });
  if (p.state !== 'live' || flushing) return;
  flushing = true;
  try {
    for (const [id, at] of Object.entries(drops(uid))) await p.link.send({ t: 'drop', id, at });
    for (const r of unsent(uid)) await sendResult(p, r);
  } finally {
    flushing = false;
  }
}

async function sendResult(p: Pair, result: Result) {
  const i = await imagesOf(result.id);
  await p.link.send({ t: 'result', result, sheet: await text(await smaller(i?.sheet)), name: await text(i?.name) });
}

/** Opens the link from the QR code. Resolves with the exam once it arrives. */
export function joinPair(id: LinkId, onExam: (e: Exam) => void, known = ''): () => void {
  let uid = known;
  const link: Link = new Link(
    id,
    async (m: Message) => {
      if (m.t === 'exam') {
        uid = m.exam.uid;
        const mine = getExam(uid);
        if (!mine || mine.updatedAt < m.exam.updatedAt) await saveExam(m.exam, false);
        saveLink(uid, { ...id, side: 'phone' });
        if (!pairs.has(uid)) pairs.set(uid, { uid, id, side: 'phone', state: 'live', waiting: 0, link });
        changed();
        onExam(getExam(uid)!);
        void flush(uid);
      } else if (m.t === 'ack') {
        localStorage.setItem(ACKED(uid), JSON.stringify({ ...acked(uid), [m.id]: m.at }));
        update(uid, { waiting: unsent(uid).length });
      } else if (m.t === 'dropped') {
        const { [m.id]: _, ...rest } = drops(uid);
        localStorage.setItem(DROPS(uid), JSON.stringify(rest));
      } else if (m.t === 'hello') void link.send({ t: 'hello' });
      else if (m.t === 'ping' && uid) void flush(uid);
    },
    (state) => {
      if (uid) update(uid, { state });
      if (state === 'live' && uid) void flush(uid);
    },
  );
  if (known) pairs.set(known, { uid: known, id, side: 'phone', state: 'connecting', waiting: unsent(known).length, link });
  return () => {
    if (!pairs.has(uid)) link.close();
  };
}

/** Reconnects a phone that was linked before the page was closed. */
export function resumePair(uid: string) {
  if (pairs.has(uid)) return;
  const saved = savedLink(uid);
  if (saved?.side === 'phone') joinPair(saved, () => {}, uid);
  else if (saved?.side === 'computer') hostPair(uid);
}

export const pushResults = (uid: string) => void flush(uid);

export function endPair(uid: string) {
  pairs.get(uid)?.link.close();
  pairs.delete(uid);
  dropLink(uid);
  localStorage.removeItem(ACKED(uid));
  localStorage.removeItem(DROPS(uid));
  changed();
}

function update(uid: string, p: Partial<Pair>) {
  const pair = pairs.get(uid);
  if (!pair) return;
  Object.assign(pair, p);
  changed();
}

/* ---------- images ---------- */

const text = async (b: Blob | undefined) => (b ? b64(new Uint8Array(await b.arrayBuffer())) : undefined);
const blob = (s: string | undefined): Images['sheet'] => (s ? new Blob([unb64(s) as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }) : undefined);

/** The computer only needs enough detail to judge a doubtful bubble. */
async function smaller(b: Blob | undefined): Promise<Blob | undefined> {
  if (!b) return;
  const bmp = await createImageBitmap(b);
  const c = document.createElement('canvas');
  c.width = Math.min(720, bmp.width);
  c.height = Math.round((bmp.height * c.width) / bmp.width);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return new Promise((ok) => c.toBlob((x) => ok(x ?? b), 'image/jpeg', 0.55));
}
