import { useEffect, useMemo, useState } from 'preact/hooks';
import { layoutFor } from '../core/layout';
import { bits, specOf, type Exam, type Result, type Student } from '../core/model';
import { sheetOps } from '../core/sheet';
import { useImage } from '../lib/store';
import { fontsReady, opsToSvg } from './paint';

export function useFonts() {
  const [ready, set] = useState(false);
  useEffect(() => void fontsReady().then(() => set(true)), []);
  return ready;
}

export const sheetSvg = (e: Exam, student: Student | null, version: number) => {
  const { layout, ops } = sheetOps(e, { student, version });
  return opsToSvg(ops, layout.width, layout.height);
};

export function SheetPreview({ exam, student = null, version = 0 }: { exam: Exam; student?: Student | null; version?: number }) {
  const ready = useFonts();
  const svg = useMemo(() => {
    if (!ready || !layoutFor(specOf(exam))) return '';
    return sheetSvg(exam, student, version);
  }, [ready, exam, student, version]);
  return <div class={`sheet ${exam.paper}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/**
 * A graded sheet: the photo when there is one, otherwise the sheet redrawn from
 * the stored answers, with the marking on top.
 */
export function GradedSheet({ exam, result, onPick }: { exam: Exam; result: Result; onPick?: (q: number, o: number) => void }) {
  const photo = useImage(result.id, 'sheet');
  const layout = layoutFor(specOf(exam));
  const key = exam.keys[result.version] ?? exam.keys[0];
  if (!layout) return null;
  const student = exam.roster.find((s) => s.n === result.student) ?? null;
  const r = layout.bubbleR;
  return (
    <div class={`sheet graded ${exam.paper}`} style={{ aspectRatio: `${layout.width} / ${layout.height}` }}>
      {photo && <img src={photo} alt="" />}
      {photo === null && <SheetPreview exam={exam} student={student} version={result.version} />}
      <svg class="marks" viewBox={`0 0 ${layout.width} ${layout.height}`}>
        {layout.bubbles.map((row, q) => {
          const question = exam.questions[q];
          const a = result.answers[q] ?? 0;
          const single = bits(a) === 1;
          return row.slice(0, question.options).map((b, o) => {
            const chosen = !!((a >> o) & 1);
            const right = !!((key[q] >> o) & 1);
            const good = question.void || (chosen && right && single);
            return (
              <g key={`${q}.${o}`} onClick={onPick && (() => onPick(q, o))} class={onPick ? 'pick' : ''}>
                {onPick && <circle cx={b.x} cy={b.y} r={layout.pitch * 0.48} fill="transparent" />}
                {chosen && photo === null && <circle cx={b.x} cy={b.y} r={r * 0.86} fill="#2b3040" />}
                {chosen && !question.void && <circle cx={b.x} cy={b.y} r={r * 1.24} fill="none" stroke={good ? 'var(--good)' : 'var(--bad)'} stroke-width={r * 0.3} />}
                {!chosen && right && !question.void && <circle cx={b.x} cy={b.y} r={r * 1.2} fill="none" stroke="var(--good)" stroke-width={r * 0.2} stroke-dasharray={`${r * 0.5} ${r * 0.42}`} />}
              </g>
            );
          });
        })}
      </svg>
    </div>
  );
}
