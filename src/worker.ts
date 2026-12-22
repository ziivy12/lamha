import { rectify, scanGray, scanImage, type Detected, type SheetReading } from './core/scan';
import { photograph, seeded, type Shot } from './core/simulate';
import type { Layout } from './core/layout';
import type { Gray } from './core/vision';
import type { Pt } from './core/geometry';

export interface RawImage {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

export type Request =
  | { id: number; op: 'scan'; image: RawImage }
  /** Flattened sheet and name strip from the most recent scan. */
  | { id: number; op: 'flatten'; index: number; width: number }
  /** Live demo: photograph a drawn page, then read the photograph. */
  | { id: number; op: 'page'; page: Gray }
  | { id: number; op: 'demo'; layout: Layout; shot: Shot };

export interface Reply {
  id: number;
  error?: string;
  readings?: SheetReading[];
  ms?: number;
  sheet?: RawImage;
  name?: RawImage;
  /** Demo only: where each bubble was found, in page millimetres. */
  found?: Pt[];
}

let last: { image: RawImage; hits: Detected[] } | null = null;
let page: Gray | null = null;
const rand = seeded(7);

self.onmessage = ({ data: q }: MessageEvent<Request>) => {
  const reply: Reply = { id: q.id };
  const transfer: Transferable[] = [];
  try {
    if (q.op === 'scan') {
      const t = performance.now();
      const hits = scanImage(q.image);
      reply.ms = performance.now() - t;
      reply.readings = hits.map((h) => h.reading);
      last = { image: q.image, hits };
    } else if (q.op === 'flatten') {
      const hit = last?.hits[q.index];
      if (last && hit) {
        const l = hit.pose.layout;
        reply.sheet = rectify(last.image, hit.pose, { x: 0, y: 0, w: l.width, h: l.height }, q.width);
        reply.name = rectify(last.image, hit.pose, l.name, 420);
        transfer.push(reply.sheet.data.buffer, reply.name.data.buffer);
      }
    } else if (q.op === 'page') page = q.page;
    else if (q.op === 'demo' && page) {
      const shot = photograph(page, q.layout, q.shot, rand);
      const t = performance.now();
      const hits = scanGray(shot);
      reply.ms = performance.now() - t;
      reply.readings = hits.map((h) => h.reading);
    }
  } catch (e) {
    reply.error = String(e);
  }
  (self as unknown as Worker).postMessage(reply, transfer);
};
