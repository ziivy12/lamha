import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import qrcode from 'qrcode-generator';
import { bits, keyReady, scoreOf, type Exam, type Result } from '../core/model';
import { gradeFiles, useBatch, type Batch, type Why } from '../lib/batch';
import { count, num, questionsN, sheets, tr } from '../lib/i18n';
import { chime, grab, pages, unlockSound } from '../lib/media';
import { discard, endPair, hostPair, pairUrl, pushResults, usePair } from '../lib/pairing';
import { interpret, keep, sameSheet, Scanner, Tracker, type Kept, type Live, type Read } from '../lib/scanner';
import { examByCode, getExam, resultsOf, saveResult, useImage, useStore } from '../lib/store';
import { Button, Empty, Icon, Modal, toast } from '../ui/kit';
import { Paper } from './paper';

type Trouble = { kind: 'foreign'; other?: Exam } | { kind: 'old' } | null;

/* ---------- drawing on the picture ---------- */

function drawMarks(ctx: CanvasRenderingContext2D, exam: Exam, live: Live, k: number, ox: number, oy: number) {
  const { reading: r, answers } = live.read;
  const css = getComputedStyle(document.documentElement);
  const [good, bad, pen] = ['--good-live', '--bad-live', '--pen-live'].map((v) => css.getPropertyValue(v));
  const settled = live.phase !== 'reading';
  const key = exam.keys[Math.min(r.header.version, exam.versions - 1)];
  const n = r.header.options;
  ctx.lineCap = 'round';

  const c = r.corners.map((p) => ({ x: p.x * k + ox, y: p.y * k + oy }));
  ctx.strokeStyle = settled ? good : pen;
  ctx.lineWidth = 4;
  c.forEach((p, i) => {
    const a = c[(i + 1) % 4];
    const b = c[(i + 3) % 4];
    const at = (q: { x: number; y: number }, t: number) => [p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t] as const;
    ctx.beginPath();
    ctx.moveTo(...at(a, 0.1));
    ctx.lineTo(p.x, p.y);
    ctx.lineTo(...at(b, 0.07));
    ctx.stroke();
  });

  const radius = r.radius * k;
  answers.forEach((a, q) => {
    if (exam.questions[q].void) return;
    for (let o = 0; o < exam.questions[q].options; o++) {
      const chosen = !!((a.mask >> o) & 1);
      const right = !!((key[q] >> o) & 1);
      if (!chosen && !right) continue;
      const i = (q * n + o) * 2;
      ctx.beginPath();
      ctx.arc(r.points[i] * k + ox, r.points[i + 1] * k + oy, radius * (chosen ? 1.3 : 1.15), 0, Math.PI * 2);
      ctx.lineWidth = Math.max(1.6, radius * (chosen ? 0.36 : 0.2));
      ctx.strokeStyle = !key[q] ? pen : right && bits(a.mask) <= 1 ? good : chosen ? bad : good;
      ctx.setLineDash(chosen ? [] : [radius * 0.5, radius * 0.6]);
      ctx.stroke();
    }
  });
  ctx.setLineDash([]);
}

/* ---------- camera ---------- */

interface CameraProps {
  exam: Exam;
  scanner: Scanner;
  onDone: (read: Read, index: number) => Promise<void> | void;
  tracker: Tracker;
  children?: (live: Live | null, trouble: Trouble) => ComponentChildren;
}

function Camera({ exam, scanner, onDone, tracker, children }: CameraProps) {
  const video = useRef<HTMLVideoElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [trouble, setTrouble] = useState<Trouble>(null);
  const [torch, setTorch] = useState<boolean | null>(null);
  const [tries, setTries] = useState(0);
  const [shape, setShape] = useState<number | null>(null);
  const latest = useRef({ exam, onDone });
  latest.current = { exam, onDone };

  useEffect(() => {
    let running = true;
    let stream: MediaStream | null = null;
    let lock: WakeLockSentinel | null = null;
    const awake = async () => {
      if (document.visibilityState === 'visible') lock = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
    };

    const paint = (l: Live | null) => {
      const c = over.current;
      const v = video.current;
      if (!c || !v) return;
      const dpr = Math.min(2, devicePixelRatio);
      const [w, h] = [c.clientWidth, c.clientHeight];
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      const ctx = c.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!l) return;
      // The picture is scaled like `object-fit: cover`.
      const cover = Math.max(w / v.videoWidth, h / v.videoHeight);
      const image = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight));
      drawMarks(ctx, latest.current.exam, l, cover / image, (w - v.videoWidth * cover) / 2, (h - v.videoHeight * cover) / 2);
    };

    const loop = async () => {
      while (running) {
        const v = video.current;
        if (!v || v.readyState < 2 || !v.videoWidth || document.hidden) {
          await new Promise((r) => setTimeout(r, 120));
          continue;
        }
        const reply = await scanner.scan(grab(v, v.videoWidth, v.videoHeight, 1600));
        if (!running) return;
        const e = latest.current.exam;
        const all = reply.readings ?? [];
        const index = all.findIndex((r) => sameSheet(e, r));
        const stranger = index < 0 ? all[0] : undefined;
        const next: Trouble = !stranger ? null : stranger.header.examId === e.code ? { kind: 'old' } : { kind: 'foreign', other: examByCode(stranger.header.examId) };
        setTrouble((t) => (t?.kind === next?.kind ? t : next));
        const state = tracker.push(all[index], performance.now());
        paint(state);
        setLive(state);
        // Saving uses the picture just read, so it finishes before the next frame.
        if (state?.phase === 'done') await latest.current.onDone(state.read, index);
        await new Promise((r) => requestAnimationFrame(r));
      }
    };

    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotSupportedError');
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          // 4:3 is close to the shape of a page; never crop the picture to get it.
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 }, resizeMode: { ideal: 'none' } } as MediaTrackConstraints,
        });
        if (!running) return stream.getTracks().forEach((t) => t.stop());
        const track = stream.getVideoTracks()[0];
        const can = (track.getCapabilities?.() ?? {}) as { torch?: boolean; focusMode?: string[] };
        if (can.torch) setTorch(false);
        if (can.focusMode?.includes('continuous')) void track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {});
        track.onended = () => running && setError('lost');
        const v = video.current!;
        v.srcObject = stream;
        await v.play().catch(() => {});
        void awake();
        document.addEventListener('visibilitychange', awake);
        setError(null);
        void loop();
      } catch (e) {
        if (running) setError((e as DOMException).name);
      }
    })();

    return () => {
      running = false;
      stream?.getTracks().forEach((t) => t.stop());
      document.removeEventListener('visibilitychange', awake);
      void lock?.release().catch(() => {});
    };
  }, [tries]);

  const light = async () => {
    const track = (video.current?.srcObject as MediaStream | null)?.getVideoTracks()[0];
    try {
      await track?.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch {
      setTorch(null);
    }
  };

  if (error)
    return (
      <div class="stage off">
        <Empty icon="camera" title={error === 'NotAllowedError' ? tr('الكاميرا محجوبة عن هذا الموقع', 'The camera is blocked for this site') : error === 'NotFoundError' ? tr('لا توجد كاميرا في هذا الجهاز', 'This device has no camera') : tr('تعذّر تشغيل الكاميرا', 'The camera could not start')}>
          <p>
            {error === 'NotAllowedError'
              ? tr('اسمح بالكاميرا من إعدادات الموقع في المتصفح، ثم أعد المحاولة.', 'Allow the camera in your browser’s site settings, then try again.')
              : tr('أغلق أي تطبيق آخر يستخدم الكاميرا، أو ارفع صور الأوراق بدلاً من ذلك.', 'Close any other app using the camera, or upload photos of the sheets instead.')}
          </p>
          <Button icon="refresh" onClick={() => setTries(tries + 1)}>{tr('أعد المحاولة', 'Try again')}</Button>
        </Empty>
      </div>
    );

  return (
    <div class={`stage ${live?.phase ?? ''}`} style={shape ? { '--shape': shape } : undefined}>
      <video ref={video} playsInline muted onResize={(e) => setShape(e.currentTarget.videoWidth / e.currentTarget.videoHeight || null)} />
      <canvas ref={over} />
      {torch !== null && <Button class={`torch ${torch ? 'on' : ''}`} icon="flash" aria-pressed={torch} aria-label={tr('الإضاءة', 'Light')} onClick={light} />}
      {children?.(live, trouble)}
    </div>
  );
}

function useScanner() {
  const ref = useRef<Scanner | null>(null);
  ref.current ??= new Scanner();
  useEffect(() => () => ref.current?.stop(), []);
  return ref.current;
}

/* ---------- reading a single sheet (for the key) ---------- */

export function Capture({ exam, title, onClose, onRead }: { exam: Exam; title: string; onClose: () => void; onRead: (r: Read) => void }) {
  const scanner = useScanner();
  const tracker = useRef(new Tracker(() => exam)).current;
  const file = useRef<HTMLInputElement>(null);
  const blind = useRef({ ...exam, keys: exam.keys.map((k) => k.map(() => 0)) }).current;
  const read = async (f: File | undefined) => {
    if (!f) return;
    for await (const p of pages([f], () => {})) {
      const r = 'image' in p ? (await scanner.scan(p.image)).readings?.find((x) => sameSheet(exam, x)) : undefined;
      if (r) return onRead(interpret(exam, r));
    }
    toast(tr('لم أجد ورقة هذا الاختبار في الصورة. تأكد أن الزوايا الأربع ظاهرة.', 'No sheet from this test in that picture. Make sure all four corners are visible.'), { bad: true });
  };
  return (
    <Modal title={title} onClose={onClose} foot={<Button icon="gallery" onClick={() => file.current?.click()}>{tr('من صورة أو PDF', 'From a photo or PDF')}</Button>}>
      <input ref={file} type="file" hidden accept="image/*,application/pdf" onChange={(e) => void read(e.currentTarget.files?.[0])} />
      <Camera exam={blind} scanner={scanner} tracker={tracker} onDone={(r) => onRead(r)}>
        {(live, trouble) => <Hint live={live} trouble={trouble} />}
      </Camera>
    </Modal>
  );
}

function Hint({ live, trouble }: { live: Live | null; trouble: Trouble }) {
  let text = '';
  if (trouble?.kind === 'foreign')
    return (
      <div class="hintbar warn">
        <span>{trouble.other ? tr(`هذه الورقة من «${trouble.other.title || 'اختبار آخر'}»`, `This sheet is from “${trouble.other.title || 'another test'}”`) : tr('هذه الورقة من اختبار غير موجود على هذا الجهاز', 'This sheet’s test is not on this device')}</span>
        {trouble.other && <a href={`#/exam/${trouble.other.uid}/scan`}>{tr('انتقل إليه', 'Open it')}</a>}
      </div>
    );
  if (trouble?.kind === 'old') text = tr('طُبعت هذه الورقة قبل تغيير إعدادات الاختبار. اطبع نسخة جديدة.', 'This sheet was printed before the test settings changed. Print a new copy.');
  else if (!live) text = tr('ضع الورقة داخل الشاشة، والزوايا الأربع ظاهرة', 'Fit the sheet on screen with all four corners visible');
  else if (live.phase === 'reading')
    text = live.read.reading.sharpness < 0.3 ? tr('الصورة غير واضحة. ثبّت الجوال أو قرّبه.', 'Blurry. Hold still or move closer.') : live.read.doubts ? tr('ثبّت الجوال قليلاً، فيها إجابات غير واضحة', 'Hold still, some answers are unclear') : tr('أقرأ الورقة…', 'Reading…');
  else return null;
  return <div class={`hintbar ${trouble ? 'warn' : ''}`}><span>{text}</span></div>;
}

/* ---------- grading ---------- */

const WHY_NOT: Record<Why, [ar: string, en: string]> = {
  file: ['تعذّر فتح الملف', 'the file could not be opened'],
  foreign: ['ورقة اختبار آخر', 'from another test'],
  old: ['مطبوعة بإعدادات قديمة', 'printed with old settings'],
  corners: ['لم تظهر الزوايا الأربع بوضوح', 'the four corners are not clearly visible'],
};

export const progressText = (b: Batch) => tr(`أصحّح ${Math.min(b.done + 1, b.total)} من ${b.total}`, `Grading ${Math.min(b.done + 1, b.total)} of ${b.total}`);

export function Scan({ exam }: { exam: Exam }) {
  const coarse = matchMedia('(pointer: coarse)').matches;
  const pair = usePair(exam.uid);
  const scanner = useScanner();
  const tracker = useRef(new Tracker(() => getExam(exam.uid) ?? exam)).current;
  const results = useStore(() => resultsOf(exam.uid));
  const [on, setOn] = useState(false);
  const [shown, setShown] = useState<Kept | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const batch = useBatch(exam.uid);
  const [qr, setQr] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const ready = keyReady(exam);
  const current = shown && results.find((r) => r.id === shown.result.id);

  const save = async (read: Read, index: number) => {
    setShown(await keep(exam, read, scanner, index));
    chime(read.doubts || !read.student ? 'check' : 'good');
    pushResults(exam.uid);
  };

  const upload = async (files: File[]) => {
    const b = await gradeFiles(exam, files);
    if (b?.good) toast(tr(`صُحّحت ${sheets(b.good)}`, `Graded ${sheets(b.good)}`), { action: { label: tr('النتائج', 'Results'), run: () => (location.hash = `#/exam/${exam.uid}/results`) } });
    else if (b && !b.failed.length) toast(tr('لا توجد صفحات في هذا الملف.', 'There are no pages in that file.'), { bad: true });
  };

  const start = () => {
    unlockSound();
    setOn(true);
    requestAnimationFrame(() => stage.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };

  return (
    <div class="scan">
      {!ready && (
        <p class="note warn">
          {tr('مفتاح الإجابة غير مكتمل. تستطيع التصوير الآن، وتُحسب الدرجات تلقائياً عند إكماله.', 'The answer key is not complete. You can scan now; marks are worked out as soon as you finish it.')}{' '}
          <a href={`#/exam/${exam.uid}/key`}>{tr('أكمل المفتاح', 'Finish the key')}</a>
        </p>
      )}
      <div class="scan-main" ref={stage}>
        {on ? (
          <Camera exam={exam} scanner={scanner} tracker={tracker} onDone={save}>
            {(live, trouble) => (
              <>
                <Hint live={live} trouble={trouble} />
                {live && live.phase !== 'reading' && current && (
                  <ScoreCard
                    exam={exam}
                    result={current}
                    replaced={!!shown?.before}
                    onOpen={() => setOpen(current.id)}
                    onUndo={() => {
                      const { before } = shown!;
                      if (before) void saveResult({ ...before.result, at: Date.now() }, before.images).then(() => pushResults(exam.uid));
                      else void discard(current);
                      setShown(null);
                      tracker.release();
                    }}
                  />
                )}
                <Button class="stop" icon="close" aria-label={tr('إيقاف', 'Stop')} onClick={() => setOn(false)}>{tr('إيقاف', 'Stop')}</Button>
              </>
            )}
          </Camera>
        ) : (
          <div
            class={`ways ${drag ? 'drag' : ''}`}
            onDragOver={(e) => (e.preventDefault(), setDrag(true))}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              void upload([...(e.dataTransfer?.files ?? [])]);
            }}
          >
            {batch?.running ? (
              <div class="progress">
                <h2>{progressText(batch)}</h2>
                <progress value={batch.done} max={batch.total} />
              </div>
            ) : (
              <>
                {coarse ? (
                  <Way icon="camera" primary title={tr('صوّر بالكاميرا', 'Use the camera')} text={tr('وجّه الجوال على الأوراق واحدة بعد الأخرى، بلا أي ضغط.', 'Point at one sheet after another. No tapping needed.')} onClick={start} />
                ) : (
                  <Way icon="devices" primary title={tr('صحّح بجوالك', 'Grade with your phone')} text={tr('امسح رمزاً، فيصير جوالك هو الماسح وتظهر الدرجات هنا مباشرة.', 'Scan a code: your phone becomes the scanner and marks appear here live.')} onClick={() => { hostPair(exam.uid); setQr(true); }} />
                )}
                <Way icon="gallery" title={tr('ارفع صوراً أو ملف PDF', 'Upload photos or a PDF')} text={tr('كل أوراق الصف دفعة واحدة من ماسح المدرسة أو من صور الجوال.', 'A whole class at once, from the school scanner or your photos.')} onClick={() => file.current?.click()} />
                {!coarse && <Way icon="camera" title={tr('كاميرا هذا الجهاز', 'This device’s camera')} text={tr('كاميرا المستندات أو كاميرا الحاسوب.', 'A document camera or webcam.')} onClick={start} />}
              </>
            )}
          </div>
        )}
        <input ref={file} type="file" hidden multiple accept="image/*,application/pdf" onChange={(e) => { void upload([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ''; }} />
      </div>

      {pair && <PairBar exam={exam} onShow={() => setQr(true)} />}
      {batch && batch.failed.length > 0 && (
        <div class="note warn">
          <b>{tr(`لم تُقرأ ${sheets(batch.failed.length)}:`, `Could not read ${sheets(batch.failed.length)}:`)}</b>
          <ul>{batch.failed.map((f, i) => <li key={i}><bdi>{f.label}</bdi>: {tr(...WHY_NOT[f.why])}</li>)}</ul>
        </div>
      )}

      <section class="tray">
        <header class="line">
          <h2>{exam.roster.length ? tr(`${results.length} من ${exam.roster.length}`, `${results.length} of ${exam.roster.length}`) : sheets(results.length)}</h2>
          {results.length > 0 && <Button icon="list" href={`#/exam/${exam.uid}/results`}>{tr('كل النتائج', 'All results')}</Button>}
        </header>
        {results.length === 0 ? <p class="hint">{tr('تظهر الأوراق المصحّحة هنا أولاً بأول.', 'Graded sheets appear here as you go.')}</p> : (
          <ul class="recent">{results.slice(-12).reverse().map((r) => <Recent key={r.id} exam={exam} result={r} onOpen={() => setOpen(r.id)} />)}</ul>
        )}
      </section>

      {open && <Paper exam={exam} id={open} onClose={() => setOpen(null)} />}
      {qr && <PairModal exam={exam} onClose={() => setQr(false)} />}
    </div>
  );
}

const Way = ({ icon, title, text, onClick, primary }: { icon: 'camera' | 'gallery' | 'devices'; title: string; text: string; onClick: () => void; primary?: boolean }) => (
  <button type="button" class={`way ${primary ? 'primary' : ''}`} onClick={onClick}>
    <Icon name={icon} size={primary ? 44 : 32} />
    <b>{title}</b>
    <span>{text}</span>
  </button>
);

export const nameOf = (e: Exam, r: Result) => e.roster.find((s) => s.n === r.student)?.name ?? (r.student ? tr(`رقم ${r.student}`, `No. ${r.student}`) : '');
export const doubtsOf = (e: Exam, r: Result) => r.marks.flatMap((m, q) => (m !== 'ok' && m !== 'blank' && !e.questions[q]?.void && !r.checked.includes(q) ? [q] : []));

export const ScoreText = ({ exam, result }: { exam: Exam; result: Result }) => {
  const s = scoreOf(exam, result);
  return keyReady(exam) ? (
    <span class="score">
      <b>{num(s.total, 2)}</b>
      <small>/{num(s.max, 2)}</small>
    </span>
  ) : null;
};

function ScoreCard({ exam, result, replaced, onOpen, onUndo }: { exam: Exam; result: Result; replaced: boolean; onOpen: () => void; onUndo: () => void }) {
  const doubts = doubtsOf(exam, result).length;
  const name = nameOf(exam, result);
  return (
    <div class="scorecard" key={result.id + result.at}>
      <ScoreText exam={exam} result={result} />
      <div>
        <b class="who">{name || tr('من صاحب الورقة؟', 'Whose sheet is this?')}</b>
        <span>
          {doubts ? tr(`راجع ${questionsN(doubts)}`, `${questionsN(doubts)} to check`) : replaced ? tr('حُدّثت النتيجة السابقة', 'Earlier result updated') : tr('تم. ضع الورقة التالية', 'Done. Next sheet')}
        </span>
      </div>
      {doubts || !name ? <Button small kind="primary" onClick={onOpen}>{tr('راجع', 'Check')}</Button> : <Button small onClick={onUndo}>{tr('تراجع', 'Undo')}</Button>}
    </div>
  );
}

function Recent({ exam, result, onOpen }: { exam: Exam; result: Result; onOpen: () => void }) {
  const name = nameOf(exam, result);
  const pic = useImage(name ? undefined : result.id, 'name');
  const doubts = doubtsOf(exam, result).length;
  return (
    <li>
      <button type="button" onClick={onOpen}>
        <ScoreText exam={exam} result={result} />
        {name ? <span class="who">{name}</span> : pic ? <img src={pic} alt={tr('الاسم بخط الطالب', 'Handwritten name')} /> : <span class="who">{tr('بلا اسم', 'No name')}</span>}
        {doubts > 0 && <span class="flag"><Icon name="warn" size={16} />{doubts}</span>}
      </button>
    </li>
  );
}

/* ---------- linking ---------- */

function PairBar({ exam, onShow }: { exam: Exam; onShow: () => void }) {
  const p = usePair(exam.uid)!;
  const phone = p.side === 'phone';
  const text =
    p.state === 'live'
      ? phone
        ? p.waiting ? tr(`أرسل إلى الحاسوب: ${sheets(p.waiting)}`, `Sending to the computer: ${sheets(p.waiting)}`) : tr('متصل بالحاسوب، والنتائج تصل إليه أولاً بأول', 'Linked: results reach the computer as you scan')
        : tr('الجوال متصل. صوّر الأوراق وستظهر هنا.', 'Phone linked. Scan sheets and they appear here.')
      : p.state === 'offline'
        ? tr('لا يوجد اتصال. كمّل التصحيح، وتُرسل النتائج عند عودته.', 'No connection. Keep grading; results are sent when it is back.')
        : phone
          ? tr('بانتظار الحاسوب. اترك صفحة الاختبار مفتوحة عليه.', 'Waiting for the computer. Keep this test open there.')
          : tr('بانتظار الجوال', 'Waiting for the phone');
  return (
    <div class={`pairbar ${p.state}`}>
      <i />
      <span>{text}</span>
      {!phone && p.state !== 'live' && <Button small onClick={onShow}>{tr('أظهر الرمز', 'Show code')}</Button>}
      <Button small kind="quiet" onClick={() => endPair(exam.uid)}>{tr('افصل', 'Unlink')}</Button>
    </div>
  );
}

function PairModal({ exam, onClose }: { exam: Exam; onClose: () => void }) {
  const p = usePair(exam.uid);
  const n = useStore(() => resultsOf(exam.uid).length);
  const first = useRef(n).current;
  if (!p) return null;
  const url = pairUrl(p.id);
  const code = qrcode(0, 'M');
  code.addData(url);
  code.make();
  const size = code.getModuleCount();
  let d = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (code.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  const live = p.state === 'live';
  return (
    <Modal title={tr('صحّح بجوالك', 'Grade with your phone')} onClose={onClose}>
      <div class="pair">
        {live ? (
          <div class="linked">
            <Icon name="check" size={72} />
            <h3>{tr('جوالك متصل', 'Your phone is linked')}</h3>
            <p>{n > first ? count(n - first, ['وصلت ورقة واحدة', 'وصلت ورقتان', 'وصلت # أوراق', 'وصلت # ورقة'], ['# sheet received', '# sheets received']) : tr('ابدأ التصوير منه. النتائج تصل إلى هنا مباشرة.', 'Start scanning on it. Results arrive here live.')}</p>
            <Button kind="primary" href={`#/exam/${exam.uid}/results`}>{tr('شاهد النتائج', 'Watch the results')}</Button>
          </div>
        ) : (
          <>
            <svg class="qr" viewBox={`-3 -3 ${size + 6} ${size + 6}`} role="img" aria-label="QR"><path d={d} /></svg>
            <div>
              <h3>{tr('افتح كاميرا الجوال ووجّهها على الرمز', 'Open your phone’s camera and point it at the code')}</h3>
              <p>{tr('ينتقل الاختبار والأسماء إلى جوالك مشفّرة، والمفتاح داخل هذا الرمز فقط. لا تشاركه مع أحد.', 'The test and names go to your phone encrypted, and the key exists only in this code. Do not share it.')}</p>
              <p class="hint">{p.state === 'offline' ? tr('لا يوجد اتصال بالإنترنت على هذا الجهاز.', 'This device is offline.') : tr('اترك هذه الصفحة مفتوحة أثناء التصحيح.', 'Keep this page open while you grade.')}</p>
              <Button small icon="copy" onClick={() => navigator.clipboard.writeText(url).then(() => toast(tr('نُسخ الرابط', 'Link copied')))}>{tr('انسخ الرابط', 'Copy the link')}</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
