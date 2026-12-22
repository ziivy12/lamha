import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import type { Exam, Result } from '../core/model';

/**
 * Links a phone to the computer that owns the exam.
 *
 * Messages travel over a public broadcast channel, so they are encrypted end to
 * end with AES-GCM. The key is generated on the computer and handed over in the
 * QR code after the "#", a part of the address browsers never send to a server.
 * Nothing is stored in between: both pages must be open.
 */
const HOST = 'ndivzngrcfqasrrnbqpc.supabase.co';
const PUBLIC_KEY = 'sb_publishable_MTvYpnPzklb7ZXlTWj15VA_6vOChQQ0';

export type Message =
  | { t: 'hello' }
  | { t: 'exam'; exam: Exam }
  | { t: 'result'; result: Result; name?: string; sheet?: string }
  | { t: 'ack'; id: string; at: number }
  /** The phone deleted a result it had already sent. */
  | { t: 'drop'; id: string; at: number }
  | { t: 'dropped'; id: string }
  | { t: 'ping' }
  | { t: 'bye' };

export interface LinkId {
  room: string;
  key: string;
}

export const b64 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const newLink = (): LinkId => ({
  room: b64(crypto.getRandomValues(new Uint8Array(12))),
  key: b64(crypto.getRandomValues(new Uint8Array(16))),
});

const importKey = (raw: string) => crypto.subtle.importKey('raw', unb64(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function seal(key: CryptoKey, m: Message): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = deflateSync(strToU8(JSON.stringify(m))) as Uint8Array<ArrayBuffer>;
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, body));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return b64(out);
}

export async function unseal(key: CryptoKey, s: string): Promise<Message> {
  const raw = unb64(s);
  const body = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, key, raw.subarray(12));
  return JSON.parse(strFromU8(inflateSync(new Uint8Array(body))));
}

export type LinkState = 'connecting' | 'waiting' | 'live' | 'offline';

const PART = 90_000;
const PING = 8_000;

export class Link {
  state: LinkState = 'connecting';
  private ws: WebSocket | null = null;
  private key: Promise<CryptoKey>;
  private ref = 1;
  private joined = false;
  private closed = false;
  private retry = 0;
  private lastSeen = 0;
  private timers: number[] = [];
  private parts = new Map<string, string[]>();
  private topic: string;

  constructor(
    id: LinkId,
    private onMessage: (m: Message) => void,
    private onState: (s: LinkState) => void,
  ) {
    this.topic = `realtime:lamha-${id.room}`;
    this.key = importKey(id.key);
    this.connect();
    this.timers.push(
      window.setInterval(() => {
        this.raw('phoenix', 'heartbeat', {});
        if (this.state === 'live' && Date.now() - this.lastSeen > PING * 2.5) this.set('waiting');
      }, 5_000),
      window.setInterval(() => void this.send({ t: 'ping' }), PING),
    );
  }

  private set(s: LinkState) {
    if (s !== this.state) this.onState((this.state = s));
  }

  private raw(topic: string, event: string, payload: unknown): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify({ topic, event, payload, ref: String(this.ref++), join_ref: '1' }));
    return true;
  }

  private connect() {
    if (this.closed) return;
    const ws = (this.ws = new WebSocket(`wss://${HOST}/realtime/v1/websocket?apikey=${PUBLIC_KEY}&vsn=1.0.0`));
    ws.onopen = () =>
      this.raw(this.topic, 'phx_join', {
        config: { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [], private: false },
      });
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data as string);
      if (m.topic !== this.topic) return;
      if (m.event === 'phx_reply' && m.payload?.status === 'ok' && !this.joined) {
        this.joined = true;
        this.retry = 0;
        this.set('waiting');
        void this.send({ t: 'hello' });
      } else if (m.event === 'broadcast') void this.receive(m.payload?.payload);
      else if (m.event === 'phx_error' || m.event === 'phx_close') ws.close();
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.joined = false;
      if (this.closed) return;
      this.set('offline');
      this.timers.push(window.setTimeout(() => this.connect(), Math.min(15_000, 800 * 2 ** this.retry++)));
    };
  }

  private async receive(p: { d?: string; i?: string; n?: number; k?: number } | undefined) {
    if (!p?.d) return;
    let data = p.d;
    if (p.i && p.n && p.k !== undefined) {
      const got = this.parts.get(p.i) ?? [];
      got[p.k] = p.d;
      this.parts.set(p.i, got);
      if (Object.keys(got).length < p.n) return;
      this.parts.delete(p.i);
      data = got.join('');
    }
    try {
      const m = await unseal(await this.key, data);
      this.lastSeen = Date.now();
      if (m.t === 'bye') return this.set('waiting');
      this.set('live');
      this.onMessage(m);
    } catch {
      // Not from our partner; ignore.
    }
  }

  async send(m: Message): Promise<boolean> {
    if (!this.joined) return false;
    const d = await seal(await this.key, m);
    const cast = (payload: object) => this.raw(this.topic, 'broadcast', { type: 'broadcast', event: 'm', payload });
    if (d.length <= PART) return cast({ d });
    const i = b64(crypto.getRandomValues(new Uint8Array(6)));
    const n = Math.ceil(d.length / PART);
    let ok = true;
    for (let k = 0; k < n; k++) ok = cast({ d: d.slice(k * PART, (k + 1) * PART), i, n, k }) && ok;
    return ok;
  }

  close() {
    void this.send({ t: 'bye' }).finally(() => {
      this.closed = true;
      this.timers.forEach((t) => (clearInterval(t), clearTimeout(t)));
      this.ws?.close();
    });
  }
}

/* ---------- which exams are linked, on either side ---------- */

const KEY = (uid: string) => `lamha:link:${uid}`;

export function savedLink(uid: string): (LinkId & { side: 'phone' | 'computer' }) | null {
  try {
    return JSON.parse(localStorage.getItem(KEY(uid)) ?? 'null');
  } catch {
    return null;
  }
}
export const saveLink = (uid: string, l: LinkId & { side: 'phone' | 'computer' }) => localStorage.setItem(KEY(uid), JSON.stringify(l));
export const dropLink = (uid: string) => localStorage.removeItem(KEY(uid));
