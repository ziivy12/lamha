import { useEffect, useMemo, useState } from 'preact/hooks';
import { layoutFor } from '../core/layout';
import { bandOf, BANDS, bits, isRight, optionLabel, scoreOf, specOf, versionLetter, type Exam, type Result } from '../core/model';
import { num, pct, questionsN, tr } from '../lib/i18n';
import { shareOrSave } from '../lib/media';
import { discard } from '../lib/pairing';
import { imagesOf, resultsOf, saveResult, useImage, useStore } from '../lib/store';
import { Bubble, Button, Icon, Modal, Stepper, toast } from '../ui/kit';
import { paintOps } from '../ui/paint';
import { GradedSheet, sheetSvg, useFonts } from '../ui/sheets';
import { doubtsOf, nameOf } from './scan';
import { sheetOps } from '../core/sheet';

/** Records a decision made by the teacher; it is never questioned again. */
export function decideByHand(r: Result, q: number, mask: number): Result {
  const answers = [...r.answers];
  answers[q] = mask;
  return { ...r, answers, checked: [...new Set([...r.checked, q])], at: Date.now() };
}

export function StudentSelect({ exam, result, id }: { exam: Exam; result: Result; id?: string }) {
  const taken = new Set(resultsOf(exam.uid).filter((r) => r.id !== result.id).map((r) => r.student));
  if (!exam.roster.length)
    return <Stepper label={tr('رقم الطالب', 'Student number')} value={result.student} min={0} max={999} onChange={(student) => void saveResult({ ...result, student, at: Date.now() })} />;
  return (
    <select id={id} class="input" value={String(result.student)} onChange={(e) => void saveResult({ ...result, student: +e.currentTarget.value, at: Date.now() })}>
      <option value="0">{tr('اختر الطالب', 'Choose the student')}</option>
      {exam.roster.map((s) => (
        <option key={s.n} value={String(s.n)}>
          {s.n}. {s.name}
          {taken.has(s.n) ? tr(' (له ورقة)', ' (has a sheet)') : ''}
        </option>
      ))}
    </select>
  );
}

export function Paper({ exam, id, onClose }: { exam: Exam; id: string; onClose: () => void }) {
  const list = useStore(() => resultsOf(exam.uid));
  const [at, setAt] = useState(id);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const order = useMemo(() => [...list].sort((a, b) => (a.student || 1e6) - (b.student || 1e6)), [list]);
  const i = order.findIndex((r) => r.id === at);
  const r = order[i];
  const pic = useImage(r?.id, 'name');
  useEffect(() => {
    if (!r) onClose();
  }, [!r]);
  useEffect(() => setConfirm(false), [at]);
  if (!r) return null;

  const s = scoreOf(exam, r);
  const doubts = doubtsOf(exam, r);
  const name = nameOf(exam, r);
  const key = exam.keys[r.version] ?? exam.keys[0];
  const wrong = exam.questions.flatMap((q, k) => (isRight(q, key[k], r.answers[k]) ? [] : [k + 1]));
  const pick = (q: number, o: number) => {
    const old = r.answers[q] ?? 0;
    void saveResult(decideByHand(r, q, (old >> o) & 1 ? old & ~(1 << o) : 1 << o));
  };

  return (
    <Modal wide onClose={onClose} title={name || tr('ورقة بلا اسم', 'Sheet without a name')}>
      <div class="paper">
        <div class="paper-sheet">
          <GradedSheet exam={exam} result={r} onPick={pick} />
          <p class="hint center">{tr('لتصحيح قراءة خاطئة، اضغط الدائرة الصحيحة على الورقة.', 'To fix a misread answer, tap the right bubble on the sheet.')}</p>
        </div>
        <div class="paper-side">
          <div class="paper-score">
            <span class="score big"><b>{num(s.total, 2)}</b><small>/{num(s.max, 2)}</small></span>
            <span>{pct(s.percent)} · {tr(BANDS[bandOf(s.percent)].ar, BANDS[bandOf(s.percent)].en)}</span>
          </div>
          <div class="field">
            <label for="who">{tr('الطالب', 'Student')}</label>
            {!name && pic && <img class="namepic" src={pic} alt={tr('الاسم بخط الطالب', 'Handwritten name')} />}
            <StudentSelect exam={exam} result={r} id="who" />
          </div>
          {exam.versions > 1 && (
            <div class="field">
              <label for="form">{tr('النموذج', 'Form')}</label>
              <select id="form" class="input" value={String(r.version)} onChange={(e) => void saveResult({ ...r, version: +e.currentTarget.value, at: Date.now() })}>
                {Array.from({ length: exam.versions }, (_, v) => <option key={v} value={String(v)}>{versionLetter(v, exam.lang)}</option>)}
              </select>
            </div>
          )}
          {exam.writtenMax > 0 && (
            <div class="line">
              <span>{tr(`المقالي من ${exam.writtenMax}`, `Written, out of ${exam.writtenMax}`)}{r.written === null && <em class="todo-text"> {tr('لم تُدخل', 'not entered')}</em>}</span>
              <Stepper label={tr('درجة المقالي', 'Written marks')} value={r.written ?? 0} min={0} max={exam.writtenMax} step={0.5} onChange={(written) => void saveResult({ ...r, written, at: Date.now() })} />
            </div>
          )}
          <dl class="facts">
            <div><dt>{tr('صحيحة', 'Right')}</dt><dd>{s.right}</dd></div>
            <div><dt>{tr('خاطئة أو فارغة', 'Wrong or blank')}</dt><dd>{wrong.length}</dd></div>
          </dl>
          {wrong.length > 0 && <p class="hint">{tr('الأسئلة التي خسرها:', 'Questions missed:')} {wrong.join(tr('، ', ', '))}</p>}
          {doubts.length > 0 && (
            <div class="note warn">
              <b>{tr(`تحتاج نظرتك ${questionsN(doubts.length)}:`, `${questionsN(doubts.length)} to check:`)}</b> {doubts.map((q) => q + 1).join(tr('، ', ', '))}
              <Button small onClick={() => void saveResult({ ...r, checked: [...new Set([...r.checked, ...doubts])], at: Date.now() })}>{tr('القراءة صحيحة', 'They were read correctly')}</Button>
            </div>
          )}
          <div class="actions">
            <Button
              icon="share"
              busy={busy}
              onClick={async () => {
                setBusy(true);
                const b = await gradedImage(exam, r).catch(() => null);
                setBusy(false);
                if (b) void shareOrSave(b, `${name || tr('ورقة', 'sheet')} - ${exam.title || tr('اختبار', 'test')}.jpg`);
                else toast(tr('تعذّر تجهيز الصورة.', 'The picture could not be prepared.'), { bad: true });
              }}
            >
              {tr('شارك الورقة المصحّحة', 'Share the graded sheet')}
            </Button>
            <Button kind={confirm ? 'danger' : 'quiet'} icon="trash" onClick={() => (confirm ? void discard(r) : setConfirm(true))}>
              {confirm ? tr('اضغط مرة أخرى للحذف', 'Tap again to delete') : tr('احذف هذه النتيجة', 'Delete this result')}
            </Button>
          </div>
          <div class="pager">
            <Button small disabled={i <= 0} onClick={() => setAt(order[i - 1].id)}>{tr('السابق', 'Previous')}</Button>
            <span>{i + 1} / {order.length}</span>
            <Button small disabled={i >= order.length - 1} onClick={() => setAt(order[i + 1].id)}>{tr('التالي', 'Next')}</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** The sheet with the marking and the score painted on, ready to send home. */
async function gradedImage(e: Exam, r: Result): Promise<Blob | null> {
  const l = layoutFor(specOf(e))!;
  const c = document.createElement('canvas');
  c.width = 1400;
  c.height = Math.round((1400 * l.height) / l.width);
  const ctx = c.getContext('2d')!;
  const k = c.width / l.width;
  const photo = (await imagesOf(r.id))?.sheet;
  const key = e.keys[r.version] ?? e.keys[0];
  if (photo) {
    const b = await createImageBitmap(photo);
    ctx.drawImage(b, 0, 0, c.width, c.height);
    b.close();
  } else {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.scale(k, k);
  if (!photo) {
    paintOps(ctx, sheetOps(e, { student: e.roster.find((s) => s.n === r.student), version: r.version }).ops);
    ctx.fillStyle = '#2b3040';
    l.bubbles.forEach((row, q) => row.forEach((b, o) => {
      if (!((r.answers[q] >> o) & 1)) return;
      ctx.beginPath();
      ctx.arc(b.x, b.y, l.bubbleR * 0.86, 0, 7);
      ctx.fill();
    }));
  }
  l.bubbles.forEach((row, q) => {
    if (e.questions[q].void) return;
    row.slice(0, e.questions[q].options).forEach((b, o) => {
      const chosen = (r.answers[q] >> o) & 1;
      const right = (key[q] >> o) & 1;
      if (!chosen && !right) return;
      ctx.beginPath();
      ctx.arc(b.x, b.y, l.bubbleR * 1.22, 0, 7);
      ctx.lineWidth = l.bubbleR * (chosen ? 0.32 : 0.2);
      ctx.strokeStyle = right && bits(r.answers[q]) <= 1 ? '#0b8f5a' : chosen ? '#d92d3a' : '#0b8f5a';
      ctx.setLineDash(chosen ? [] : [l.bubbleR * 0.5, l.bubbleR * 0.6]);
      ctx.stroke();
    });
  });
  ctx.setLineDash([]);
  const s = scoreOf(e, r);
  const b = l.score;
  ctx.fillStyle = '#ffe45c';
  ctx.beginPath();
  ctx.roundRect(b.x, b.y, b.w, b.h, 1.6);
  ctx.fill();
  ctx.fillStyle = '#12141d';
  ctx.textAlign = 'center';
  ctx.direction = 'ltr';
  const size = Math.min(b.h * 0.62, b.w / 5);
  ctx.font = `900 ${size}px "Thmanyah Sans"`;
  ctx.fillText(`${num(s.total, 2)} / ${num(s.max, 2)}`, b.x + b.w / 2, b.y + b.h / 2 + size * 0.34);
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.86));
}

/* ---------- going through every doubtful answer ---------- */

const WHY = {
  multi: ['ظُلّل أكثر من خيار', 'More than one bubble is filled'],
  faint: ['التظليل خفيف', 'The mark is faint'],
  erased: ['أثر خيار ممسوح بجانب الإجابة', 'Traces of an erased answer'],
  ok: ['', ''],
  blank: ['', ''],
} as const;

export function Review({ exam, onClose }: { exam: Exam; onClose: () => void }) {
  const all = useStore(() => resultsOf(exam.uid));
  const [queue] = useState(() => all.flatMap((r) => doubtsOf(exam, r).map((q) => ({ id: r.id, q }))));
  const [at, setAt] = useState(0);
  const item = queue[at];
  const r = item && all.find((x) => x.id === item.id);

  const choose = (mask: number) => {
    if (!r) return;
    void saveResult(decideByHand(r, item.q, mask));
    setAt(at + 1);
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (!r) return;
      const n = '0123456'.indexOf(e.key);
      if (n === 0) choose(0);
      else if (n > 0 && n <= exam.questions[item.q].options) choose(1 << (n - 1));
      else if (e.key === 'Backspace' && at) setAt(at - 1);
    };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  });
  // A result deleted elsewhere is skipped.
  useEffect(() => {
    if (item && !r) setAt(at + 1);
  }, [item, r]);

  if (!item)
    return (
      <Modal title={tr('المراجعة', 'Review')} onClose={onClose}>
        <div class="linked">
          <Icon name="check" size={72} />
          <h3>{tr('راجعت كل الإجابات', 'Every answer is checked')}</h3>
          <Button kind="primary" onClick={onClose}>{tr('ارجع إلى النتائج', 'Back to results')}</Button>
        </div>
      </Modal>
    );
  if (!r) return null;
  const q = exam.questions[item.q];
  return (
    <Modal
      title={tr(`${at + 1} من ${queue.length}`, `${at + 1} of ${queue.length}`)}
      onClose={onClose}
      foot={<><Button disabled={!at} onClick={() => setAt(at - 1)}>{tr('السابق', 'Back')}</Button><Button onClick={() => choose(0)}>{tr('اتركه فارغاً', 'Count as blank')}</Button></>}
    >
      <div class="review">
        <p><b>{nameOf(exam, r) || tr('ورقة بلا اسم', 'Sheet without a name')}</b> · {tr(`السؤال ${item.q + 1}`, `Question ${item.q + 1}`)} · {tr(WHY[r.marks[item.q]][0], WHY[r.marks[item.q]][1])}</p>
        <RowCrop exam={exam} result={r} q={item.q} />
        <p>{tr('ماذا اختار الطالب؟', 'What did the student choose?')}</p>
        <div class="opts big" dir={exam.lang === 'ar' ? 'rtl' : 'ltr'}>
          {Array.from({ length: q.options }, (_, o) => (
            <Bubble key={`${at}.${o}`} on={false} label={optionLabel(q, o, exam.lang)} onClick={() => choose(1 << o)} />
          ))}
        </div>
      </div>
    </Modal>
  );
}

function RowCrop({ exam, result, q }: { exam: Exam; result: Result; q: number }) {
  const photo = useImage(result.id, 'sheet');
  const fonts = useFonts();
  const l = layoutFor(specOf(exam))!;
  const b = l.rows[q];
  const pad = l.pitch * 0.35;
  const drawn = photo === null && fonts ? sheetSvg(exam, null, result.version).replace('<svg ', `<svg width="${l.width}" height="${l.height}" `) : '';
  return (
    <svg class="crop" viewBox={`${b.x - pad} ${b.y - pad} ${b.w + pad * 2} ${b.h + pad * 2}`}>
      {photo && <image href={photo} width={l.width} height={l.height} preserveAspectRatio="none" />}
      {drawn && <g dangerouslySetInnerHTML={{ __html: drawn }} />}
      {drawn && l.bubbles[q].map((p, o) => ((result.answers[q] >> o) & 1 ? <circle key={o} cx={p.x} cy={p.y} r={l.bubbleR * 0.86} fill={result.marks[q] === 'faint' ? '#9aa0b4' : '#2b3040'} /> : null))}
    </svg>
  );
}
