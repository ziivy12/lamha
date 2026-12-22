import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { decideAnswers } from '../core/decide';
import { homography, project, type Mat3, type Pt } from '../core/geometry';
import { bits, newExam, scoreOf, specOf, type Exam } from '../core/model';
import { sheetOps } from '../core/sheet';
import { viewCorners, type View } from '../core/simulate';
import { toGray } from '../core/vision';
import { num, tr, useLang } from '../lib/i18n';
import { Scanner } from '../lib/scanner';
import { SCRIBBLE } from '../ui/kit';
import { paintOps } from '../ui/paint';
import { useFonts } from '../ui/sheets';

/**
 * The live demo. The visitor sees a page drawn on a canvas; the engine gets a
 * simulated photograph of that page, taken from the same angle, and everything
 * drawn on top comes from what it read.
 */

const KEY = [1, 2, 0, 3, 1, 2, 3, 0, 2, 1, 0, 1, 3, 2, 0, 1, 2, 3, 1, 0];
const START = [1, 2, 0, 3, 1, 0, 3, 0, 2, 1, 0, 1, 3, 2, 3, 1, 2, 3, 1, -1];
/** Canvas pixels per millimetre. */
const S = 7;
/** Size of the simulated photograph. */
const SHOT = { width: 720, height: 900 };

interface Seen {
  masks: number[];
  /** Where the engine found each bubble, in page millimetres. */
  at: Pt[];
  radius: number;
  ms: number;
}

const demoExam = (lang: 'ar' | 'en'): Exam =>
  newExam({
    code: 0x51de,
    paper: 'a5',
    lang,
    title: tr('اختبار قصير', 'Quick quiz'),
    school: tr('جرّب بنفسك', 'Try it yourself'),
    klass: '5/1',
    questions: KEY.map(() => ({ options: 4, weight: 1 })),
    keys: [KEY.map((o) => 1 << o)],
  });

const matrix = (h: Mat3) => `matrix3d(${[h[0], h[3], 0, h[6], h[1], h[4], 0, h[7], 0, 0, 1, 0, h[2], h[5], 0, 1].map((v) => v.toFixed(8)).join()})`;

export function Hero() {
  const lang = useLang();
  const fonts = useFonts();
  const exam = useMemo(() => demoExam(lang), [lang]);
  const { layout, ops } = useMemo(() => sheetOps(exam, { student: { n: 7, name: tr('سالم بن أحمد', 'Sam Archer') } }), [exam, fonts]);
  const stage = useRef<HTMLDivElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const picks = useRef([...START]);
  const [seen, setSeen] = useState<Seen | null>(null);
  const [touched, setTouched] = useState(false);
  const api = useRef<{ press: (e: PointerEvent) => void } | null>(null);

  useEffect(() => {
    if (!fonts) return;
    const box = stage.current!;
    const c = canvas.current!;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const scanner = new Scanner();
    const scribble = new Path2D(SCRIBBLE);
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    c.width = layout.width * S;
    c.height = layout.height * S;

    let alive = true;
    let visible = true;
    let dirty = true;
    let busy = false;
    let lastAsk = 0;
    let size = { w: box.clientWidth, h: box.clientHeight };
    let anim: { q: number; o: number; t0: number } | null = null;
    let h: Mat3 | null = null;
    const aim = { x: 0, y: 0 };
    const now: View = { zoom: 0.9, pitch: 16, yaw: -14, roll: 3 };

    const mark = (q: number, o: number, part: number) => {
      const b = layout.bubbles[q][o];
      const k = (layout.bubbleR / 10) * 0.98;
      ctx.save();
      ctx.setTransform(S * k, 0, 0, S * k, b.x * S, b.y * S);
      ctx.strokeStyle = '#26327e';
      ctx.lineWidth = 3.1;
      ctx.lineCap = ctx.lineJoin = 'round';
      const len = 170;
      ctx.setLineDash([len * part, len]);
      ctx.stroke(scribble);
      ctx.restore();
    };
    const draw = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.setTransform(S, 0, 0, S, 0, 0);
      paintOps(ctx, ops);
      const t = anim ? Math.min(1, (performance.now() - anim.t0) / 260) : 1;
      picks.current.forEach((o, q) => o >= 0 && mark(q, o, anim?.q === q ? t : 1));
      if (anim && t >= 1) {
        anim = null;
        dirty = true;
      }
    };
    draw();

    const ask = async () => {
      busy = true;
      lastAsk = performance.now();
      if (dirty) {
        dirty = false;
        const img = ctx.getImageData(0, 0, c.width, c.height);
        await scanner.demoPage(toGray(img.data, c.width, c.height));
      }
      const corners = viewCorners(layout, SHOT.width, SHOT.height, now);
      const reply = await scanner.demo(layout, { ...SHOT, corners, blur: 0.4, noise: 3, falloff: 0.2, exposure: 0.95 });
      busy = false;
      if (!alive) return;
      const r = reply.readings?.[0];
      if (!r) return;
      const back = homography(corners, [{ x: 0, y: 0 }, { x: layout.width, y: 0 }, { x: layout.width, y: layout.height }, { x: 0, y: layout.height }])!;
      const at = Array.from({ length: r.points.length / 2 }, (_, i) => project(back, r.points[i * 2], r.points[i * 2 + 1]));
      const n = specOf(exam).options;
      setSeen({
        masks: decideAnswers(r.fills, n, exam.questions.map((q) => q.options)).map((a) => a.mask),
        at,
        radius: layout.bubbleR,
        ms: reply.ms ?? 0,
      });
    };

    const place = () => {
      const corners = viewCorners(layout, size.w, size.h, now);
      const [W, H] = [layout.width * 5, layout.height * 5];
      const m = homography([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], corners);
      if (m && plane.current) {
        plane.current.style.transform = matrix(m);
        h = m;
      }
    };

    const frame = (t: number) => {
      if (!alive) return;
      if (visible) {
        const sway = still ? 0 : 1;
        const s = t / 1000;
        const to = {
          pitch: 13 + aim.y * -12 + Math.sin(s * 0.7) * 3 * sway,
          yaw: -10 + aim.x * 16 + Math.sin(s * 0.53 + 1) * 5 * sway,
          roll: 2.5 + Math.sin(s * 0.41) * 1.6 * sway,
        };
        const e = still ? 1 : 0.07;
        now.pitch += (to.pitch - now.pitch) * e;
        now.yaw += (to.yaw - now.yaw) * e;
        now.roll += (to.roll - now.roll) * e;
        place();
        if (anim) draw();
        // Reading a few times a second is plenty and keeps phones cool.
        if (!busy && !anim && (dirty || (!still && t - lastAsk > 420))) void ask();
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);

    const resize = new ResizeObserver(() => {
      size = { w: box.clientWidth, h: box.clientHeight };
      place();
    });
    resize.observe(box);
    const watch = new IntersectionObserver(([x]) => (visible = x.isIntersecting));
    watch.observe(box);
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      aim.x = (e.clientX / innerWidth) * 2 - 1;
      aim.y = (e.clientY / innerHeight) * 2 - 1;
    };
    addEventListener('pointermove', move, { passive: true });

    api.current = {
      press: (e) => {
        const back = h && invert(h, layout.width * 5, layout.height * 5);
        if (!back) return;
        const r = box.getBoundingClientRect();
        const p = project(back, e.clientX - r.left, e.clientY - r.top);
        const [x, y] = [p.x / 5, p.y / 5];
        let best = { q: -1, o: -1, d: layout.pitch * 0.75 };
        layout.bubbles.forEach((row, q) => row.forEach((b, o) => {
          const d = Math.hypot(b.x - x, b.y - y);
          if (d < best.d) best = { q, o, d };
        }));
        if (best.q < 0) return;
        setTouched(true);
        if (picks.current[best.q] === best.o) {
          picks.current[best.q] = -1;
          draw();
          dirty = true;
        } else {
          picks.current[best.q] = best.o;
          anim = { q: best.q, o: best.o, t0: performance.now() };
        }
      },
    };

    return () => {
      alive = false;
      resize.disconnect();
      watch.disconnect();
      removeEventListener('pointermove', move);
      scanner.stop();
    };
  }, [fonts, exam, layout, ops]);

  const score = seen && scoreOf(exam, { answers: seen.masks, version: 0, written: null });
  return (
    <div class="demo">
      <div class="demo-stage" ref={stage} onPointerDown={(e) => api.current?.press(e)}>
        <div class="plane" ref={plane} style={{ width: `${layout.width * 5}px`, height: `${layout.height * 5}px` }}>
          <canvas ref={canvas} />
          <svg viewBox={`0 0 ${layout.width} ${layout.height}`} aria-hidden="true">
            {seen?.masks.map((m, q) =>
              [0, 1, 2, 3].map((o) => {
                const chosen = !!((m >> o) & 1);
                const right = KEY[q] === o;
                if (!chosen && !right) return null;
                const p = seen.at[q * 4 + o];
                const good = right && bits(m) <= 1;
                return (
                  <circle
                    key={`${q}.${o}.${chosen}`}
                    class={chosen ? 'found' : 'hint-ring'}
                    cx={p.x} cy={p.y} r={seen.radius * (chosen ? 1.28 : 1.16)}
                    fill="none"
                    stroke={good ? 'var(--good-live)' : 'var(--bad-live)'}
                    stroke-width={seen.radius * (chosen ? 0.34 : 0.2)}
                    stroke-dasharray={chosen ? undefined : `${seen.radius * 0.5} ${seen.radius * 0.6}`}
                  />
                );
              }),
            )}
            {score && (
              <g key={score.total} class="written">
                <rect x={layout.score.x} y={layout.score.y} width={layout.score.w} height={layout.score.h} rx={1.6} fill="var(--mark)" />
                <text x={layout.score.x + layout.score.w / 2} y={layout.score.y + layout.score.h * 0.76} text-anchor="middle" direction="ltr" font-weight="900" font-size={layout.score.h * 0.74} fill="var(--on-mark)">
                  {num(score.total)}<tspan font-size={layout.score.h * 0.42} font-weight="700">/{KEY.length}</tspan>
                </text>
              </g>
            )}
          </svg>
        </div>
      </div>
      <p class="demo-note" aria-live="polite">
        {!seen ? tr('أجهّز المحرك…', 'Starting the engine…') : touched ? (
          <>{tr('قرأ جهازك الصفحة في', 'Your device read the page in')} <b>{Math.max(1, Math.round(seen.ms))} ms</b></>
        ) : tr('اضغط أي دائرة على الورقة، وشاهد الدرجة تتغيّر', 'Tap any bubble on the sheet and watch the mark change')}
      </p>
    </div>
  );
}

function invert(h: Mat3, W: number, H: number): Mat3 | null {
  const src = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  return homography(src.map((p) => project(h, p.x, p.y)), src);
}
