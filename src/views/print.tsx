import { useState } from 'preact/hooks';
import { keyReady, versionLetter, type Exam, type Student } from '../core/model';
import { sheets, tr } from '../lib/i18n';
import { Button, Choice, Stepper } from '../ui/kit';
import { fontsReady } from '../ui/paint';
import { SheetPreview, sheetSvg } from '../ui/sheets';

interface Job {
  student: Student | null;
  version: number;
}

/** Neighbours in the class list get different forms. */
function jobs(e: Exam, mode: 'names' | 'blank', copies: number): Job[] {
  if (mode === 'names') return e.roster.map((student, i) => ({ student, version: i % e.versions }));
  return Array.from({ length: copies * e.versions }, (_, i) => ({ student: null, version: i % e.versions }));
}

export async function printPages(html: string[], style = '') {
  await fontsReady();
  const root = document.getElementById('print')!;
  root.innerHTML = `<style>${style}</style>${html.join('')}`;
  const title = document.title;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const done = () => {
    root.innerHTML = '';
    document.title = title;
    removeEventListener('afterprint', done);
  };
  addEventListener('afterprint', done);
  print();
}

/** Every page is portrait A4; half-page sheets are laid on their side. */
export function examPages(e: Exam, list: Job[]): string[] {
  const svgs = list.map((j) => sheetSvg(e, j.student, j.version));
  if (e.paper === 'a4') return svgs.map((s) => `<div class="pp">${s}</div>`);
  const out: string[] = [];
  for (let i = 0; i < svgs.length; i += 2) out.push(`<div class="pp half"><div>${svgs[i]}</div><div>${svgs[i + 1] ?? ''}</div></div>`);
  return out;
}

export function Print({ exam }: { exam: Exam }) {
  const named = exam.roster.length > 0 && !exam.idDigits;
  const [mode, setMode] = useState<'names' | 'blank'>(named ? 'names' : 'blank');
  const [copies, setCopies] = useState(exam.paper === 'a5' ? 2 : 1);
  const [busy, setBusy] = useState(false);
  const real = named ? mode : 'blank';
  const list = jobs(exam, real, copies);
  const papers = exam.paper === 'a5' ? Math.ceil(list.length / 2) : list.length;

  return (
    <div class="split">
      <div class="form">
        {!keyReady(exam) && (
          <p class="note">
            {tr('المفتاح لم يكتمل بعد. تستطيع الطباعة الآن وإكماله لاحقاً، قبل التصحيح.', 'The key is not complete. You can print now and finish it before grading.')}
          </p>
        )}
        <section>
          <h2>{tr('ماذا تطبع؟', 'What to print')}</h2>
          {named && (
            <Choice
              label={tr('الأوراق', 'Sheets')}
              value={mode}
              options={[
                { v: 'names', t: tr(`ورقة باسم كل طالب (${exam.roster.length})`, `One per student (${exam.roster.length})`) },
                { v: 'blank', t: tr('أوراق بلا اسم', 'Sheets without names') },
              ]}
              onChange={setMode}
            />
          )}
          {real === 'blank' && (
            <div class="line">
              <span>{exam.versions > 1 ? tr('نسخ من كل نموذج', 'Copies of each form') : tr('عدد النسخ', 'Copies')}</span>
              <Stepper label={tr('عدد النسخ', 'Copies')} value={copies} min={1} max={200} onChange={setCopies} />
            </div>
          )}
          <p class="big">{exam.paper === 'a5' ? tr(`${sheets(list.length)} على ${papers} من ورق A4`, `${sheets(list.length)} on ${papers} A4 pages`) : sheets(list.length)}</p>
          <Button
            kind="primary"
            icon="printer"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              await fontsReady();
              document.title = `${exam.title || tr('ورقة إجابة', 'Answer sheet')} ${exam.klass}`.trim();
              await printPages(examPages(exam, list));
              setBusy(false);
            }}
          >
            {tr('اطبع أو احفظ PDF', 'Print or save as PDF')}
          </Button>
        </section>
        <section class="tips">
          <h2>{tr('لقراءة أدق', 'For the best reading')}</h2>
          <ul>
            <li>{tr('اختر مقاس A4 في نافذة الطباعة. التصغير البسيط من الطابعة لا يضر.', 'Choose A4 in the print window. Slight shrinking by the printer does no harm.')}</li>
            <li>{tr('الطباعة بالأسود تكفي، والتصوير على آلة النسخ يعمل أيضاً ما دامت الزوايا الأربع ظاهرة.', 'Black and white is enough. Photocopies work too, as long as all four corners are visible.')}</li>
            <li>{exam.paper === 'a5' ? tr('قصّ الورقة من المنتصف قبل توزيعها.', 'Cut each page down the middle before handing it out.') : tr('جرّب ورقة واحدة وصوّرها قبل طباعة الصف كله.', 'Print and scan one sheet before printing the whole class.')}</li>
            {real === 'blank' && !exam.idDigits && <li>{tr('يكتب الطالب اسمه بخطه، وبعد التصحيح تختار صاحب الورقة من صورة الاسم.', 'Students write their name by hand. After grading you match each sheet from a picture of the name.')}</li>}
          </ul>
        </section>
        <Button icon="camera" href={`#/exam/${exam.uid}/scan`}>{tr('التالي: التصحيح', 'Next: grade')}</Button>
      </div>
      <aside class="aside stack">
        {(exam.versions > 1 ? list.slice(0, Math.min(3, exam.versions)) : list.slice(0, 1)).map((j, i) => (
          <figure key={i}>
            <SheetPreview exam={exam} student={j.student} version={j.version} />
            {exam.versions > 1 && <figcaption>{tr('النموذج', 'Form')} {versionLetter(j.version, exam.lang)}</figcaption>}
          </figure>
        ))}
      </aside>
    </div>
  );
}
