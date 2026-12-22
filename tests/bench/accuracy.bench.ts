import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { decideAnswers, needsReview } from '../../src/core/decide';
import { newExam, specOf, type Exam } from '../../src/core/model';
import { scanGray } from '../../src/core/scan';
import { sheetOps } from '../../src/core/sheet';
import { fillBubble, photograph, rasterize, seeded, viewCorners, type Style } from '../../src/core/simulate';

/**
 * Photographs thousands of random simulated sheets with the virtual camera and
 * compares what the scanner reads with what was marked.
 *
 *   npm run bench            600 sheets per condition
 *   SHEETS=100 npm run bench quicker look
 */
const SHEETS = Number(process.env.SHEETS ?? 600);
const S = 6;

interface Condition {
  name: string;
  tilt: number;
  curl: number;
  shadow: number;
  blur: number;
  noise: number;
  zoom: [number, number];
  styles: Style[];
}

const conditions: Condition[] = [
  { name: 'Good light, held roughly level', tilt: 10, curl: 1, shadow: 0, blur: 0.5, noise: 3, zoom: [0.85, 1], styles: ['solid', 'scribble'] },
  { name: 'Classroom: tilt, shadow, curled paper', tilt: 20, curl: 3, shadow: 0.4, blur: 0.8, noise: 5, zoom: [0.75, 0.98], styles: ['solid', 'scribble', 'pencil'] },
  { name: 'Hard: steep tilt, dark shadow, strong curl, blur', tilt: 28, curl: 5, shadow: 0.55, blur: 1.2, noise: 8, zoom: [0.7, 0.92], styles: ['solid', 'scribble', 'pencil'] },
  { name: 'Ticks and crosses instead of filled circles', tilt: 15, curl: 2, shadow: 0.3, blur: 0.7, noise: 4, zoom: [0.8, 0.98], styles: ['cross', 'tick'] },
];

const randomExam = (r: () => number): Exam => {
  const paper = r() < 0.6 ? 'a4' : 'a5';
  const count = 10 + 5 * Math.floor(r() * (paper === 'a4' ? 11 : 6));
  const options = 3 + Math.floor(r() * 3);
  return newExam({
    paper,
    lang: r() < 0.7 ? 'ar' : 'en',
    code: Math.floor(r() * 0xffffff),
    questions: Array.from({ length: count }, () => (r() < 0.15 ? { options: 2, tf: true, weight: 1 } : { options, weight: 1 })),
    writtenMax: r() < 0.3 ? 20 : 0,
  });
};

const table: string[] = [];

for (const c of conditions)
  it(
    c.name,
    () => {
      const r = seeded(1000 + conditions.indexOf(c));
      const span = (a: number) => (r() * 2 - 1) * a;
      const t = { sheets: 0, missed: 0, questions: 0, right: 0, flagged: 0, wrong: 0, ms: [] as number[], wrongStudent: 0 };
      const misses: string[] = [];
      for (let i = 0; i < SHEETS; i++) {
        const e = randomExam(r);
        const student = 1 + Math.floor(r() * 1000);
        let made;
        try {
          made = sheetOps(e, { student: { n: student, name: 'Student' } });
        } catch {
          continue; // This random combination does not fit on the page.
        }
        const { layout: l, ops } = made;
        const page = rasterize(l, ops, S);
        const style = c.styles[Math.floor(r() * c.styles.length)];
        const truth = l.bubbles.map((row, q) => {
          const k = r();
          const n = e.questions[q].options;
          if (k < 0.03) return 0;
          const o = Math.floor(r() * n);
          fillBubble(page, S, row[o], l.bubbleR, style, r);
          let mask = 1 << o;
          if (k > 0.98) {
            const second = (o + 1 + Math.floor(r() * (n - 1))) % n;
            fillBubble(page, S, row[second], l.bubbleR, style, r);
            mask |= 1 << second;
          } else if (k > 0.95) fillBubble(page, S, row[(o + 1) % n], l.bubbleR, 'ghost', r);
          return mask;
        });
        const [width, height] = [1080, 1440];
        // The camera screen shows the teacher when a corner is cut off, so only
        // framings with all four corners visible are counted.
        let view, corners;
        do {
          const zoom = c.zoom[0] + r() * (c.zoom[1] - c.zoom[0]);
          view = { zoom, pitch: span(c.tilt), yaw: span(c.tilt), roll: span(8) + (r() < 0.1 ? 180 : 0) };
          corners = viewCorners(l, width, height, view);
        } while (corners.some((p) => p.x < -8 || p.y < -8 || p.x > width + 8 || p.y > height + 8));
        const shot = {
          width, height, corners,
          curl: span(c.curl), curlPhase: span(0.8), shadow: r() * c.shadow, shadowAt: 0.3 + r() * 0.8,
          falloff: r() * 0.3, exposure: 0.75 + r() * 0.3, blur: r() * c.blur, noise: r() * c.noise,
        };
        const img = photograph(page, l, shot, r);
        const t0 = performance.now();
        const [hit] = scanGray(img);
        t.ms.push(performance.now() - t0);
        t.sheets++;
        if (!hit) {
          t.missed++;
          misses.push(JSON.stringify({ i, view, curl: shot.curl.toFixed(1), blur: shot.blur.toFixed(2), paper: e.paper }));
          continue;
        }
        const h = hit.reading.header;
        if (h.examId !== e.code || h.student !== student) t.wrongStudent++;
        const a = decideAnswers(hit.reading.fills, specOf(e).options, e.questions.map((q) => q.options));
        a.forEach((x, q) => {
          t.questions++;
          if (needsReview(x.mark)) t.flagged++;
          else if (x.mask === truth[q]) t.right++;
          else {
            t.wrong++;
            misses.push(`wrong i${i} q${q + 1} read ${x.mask} truth ${truth[q]} marks ${hit.reading.marks.toFixed(2)} sharp ${hit.reading.sharpness.toFixed(2)} ${style} curl ${shot.curl.toFixed(1)} blur ${shot.blur.toFixed(2)} fills ${Array.from(hit.reading.fills.slice(q * specOf(e).options, (q + 1) * specOf(e).options), (f) => f.toFixed(2))}`);
          }
        });
      }
      const pc = (a: number, b: number) => `${((a / b) * 100).toFixed(3).replace(/\.?0+$/, '')}%`;
      const ms = t.ms.sort((a, b) => a - b)[t.ms.length >> 1];
      const row = `| ${c.name} | ${t.sheets} | ${pc(t.sheets - t.missed, t.sheets)} | ${t.questions.toLocaleString('en')} | ${pc(t.right, t.questions)} | ${pc(t.flagged, t.questions)} | ${t.wrong} (${pc(t.wrong, t.questions)}) | ${ms.toFixed(0)} ms |`;
      table.push(row);
      console.log(row + (misses.length ? '\n' + misses.slice(0, 14).join('\n') : ''));
      expect(t.wrongStudent).toBe(0);
    },
    3_600_000,
  );

it('writes the report', () => {
  const head = ['| Condition | Sheets | Found in one frame | Answers | Read correctly | Sent to review | Read wrongly | Median time |', '|---|---|---|---|---|---|---|---|'];
  if (process.env.REPORT) writeFileSync(process.env.REPORT, [...head, ...table].join('\n') + '\n');
});
