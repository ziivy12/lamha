import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { capacity, layoutFor } from '../core/layout';
import { examMax, specOf, type Exam, type Question } from '../core/model';
import { namesFromFile, namesFromText } from '../core/names';
import { marksN, num, students, tr } from '../lib/i18n';
import { resultsOf, saveExam, useStore } from '../lib/store';
import { Button, Choice, Field, Stepper, Switch, TextInput, toast } from '../ui/kit';
import { SheetPreview } from '../ui/sheets';

const SCHOOL = 'lamha:school';
export const lastSchool = () => localStorage.getItem(SCHOOL) ?? '';

/** Grows or trims questions and keeps every version's key the same length. */
function resize(e: Exam, count: number): Partial<Exam> {
  const model: Question = e.questions.findLast((q) => !q.tf) ?? { options: 4, weight: 1 };
  const questions = Array.from({ length: count }, (_, i) => e.questions[i] ?? { options: model.options, weight: 1 });
  return { questions, keys: e.keys.map((k) => questions.map((_, i) => k[i] ?? 0)) };
}

/** Changes the option count and drops key answers that no longer exist. */
export function withOptions(e: Exam, change: (q: Question, i: number) => Question): Partial<Exam> {
  const questions = e.questions.map(change);
  return { questions, keys: e.keys.map((k) => k.map((m, i) => m & ((1 << questions[i].options) - 1))) };
}

export function Setup({ exam }: { exam: Exam }) {
  const graded = useStore(() => resultsOf(exam.uid).length);
  const set = (p: Partial<Exam>) => void saveExam({ ...exam, ...p });
  /** Settings that move bubbles on the page; refused when nothing would fit. */
  const setLayout = (p: Partial<Exam>) => {
    const next = { ...exam, ...p };
    if (!layoutFor(specOf(next))) {
      const max = capacity(specOf(next));
      return toast(tr(`أقصى ما يتسع له هذا التصميم ${max} سؤالاً. قلّل الأسئلة أو اختر ورقة A4.`, `This design holds at most ${max} questions. Use fewer questions or A4 paper.`), { bad: true });
    }
    set(p);
  };
  const spec = specOf(exam);
  const max = useMemo(() => capacity(spec), [spec.paper, spec.options, spec.idDigits, spec.written, spec.rtl]);
  const mc = exam.questions.find((q) => !q.tf);

  return (
    <div class="split">
      <div class="form">
        {graded > 0 && (
          <p class="note warn">
            {tr('صُحّحت أوراق لهذا الاختبار. تغيير عدد الأسئلة أو شكل الورقة يعني طباعة أوراق جديدة، أما الأسماء والدرجات فعدّلها كما تشاء.', 'Sheets were already graded. Changing the question count or paper means printing new sheets; names and marks are safe to edit.')}
          </p>
        )}
        <section>
          <h2>{tr('الاختبار', 'Test')}</h2>
          <div class="grid2">
            <Field label={tr('عنوان الاختبار', 'Title')} wide>
              {(id) => <TextInput id={id} value={exam.title} onValue={(title) => set({ title })} maxLength={80} placeholder={tr('مثال: اختبار الوحدة الثالثة', 'e.g. Unit 3 test')} />}
            </Field>
            <Field label={tr('المادة', 'Subject')}>{(id) => <TextInput id={id} value={exam.subject} onValue={(subject) => set({ subject })} maxLength={40} />}</Field>
            <Field label={tr('الصف والشعبة', 'Class')}>{(id) => <TextInput id={id} value={exam.klass} onValue={(klass) => set({ klass })} maxLength={20} placeholder="5/1" />}</Field>
            <Field label={tr('المدرسة', 'School')}>
              {(id) => (
                <TextInput
                  id={id}
                  value={exam.school}
                  maxLength={70}
                  onValue={(school) => {
                    localStorage.setItem(SCHOOL, school);
                    set({ school });
                  }}
                />
              )}
            </Field>
            <Field label={tr('التاريخ', 'Date')}>{(id) => <TextInput id={id} type="date" value={exam.date} onValue={(date) => set({ date })} />}</Field>
          </div>
        </section>

        <section>
          <h2>{tr('الأسئلة', 'Questions')}</h2>
          <div class="line">
            <span>{tr('عدد الأسئلة الموضوعية', 'Number of choice questions')}</span>
            <Stepper label={tr('عدد الأسئلة', 'Number of questions')} value={exam.questions.length} min={1} max={max} onChange={(n) => setLayout(resize(exam, n))} />
          </div>
          <Choice
            label={tr('الخيارات في كل سؤال', 'Options per question')}
            value={mc?.options ?? 2}
            options={[3, 4, 5, 6].map((v) => ({ v, t: String(v) }))}
            onChange={(n) => setLayout(withOptions(exam, (q) => (q.tf ? q : { ...q, options: n })))}
          />
          <Choice
            label={tr('عدد النماذج (لمنع الغش)', 'Forms (to prevent copying)')}
            value={exam.versions}
            options={[1, 2, 3, 4].map((v) => ({ v, t: v === 1 ? tr('نموذج واحد', 'One form') : String(v) }))}
            onChange={(versions) => set({ versions, keys: Array.from({ length: Math.max(versions, exam.keys.length) }, (_, v) => exam.keys[v] ?? exam.questions.map(() => 0)) })}
          />
          <Switch on={exam.writtenMax > 0} onChange={(on) => setLayout({ writtenMax: on ? 10 : 0 })}>
            {tr('فيه أسئلة مقالية أصحّحها بيدي', 'It also has written questions I mark by hand')}
          </Switch>
          {exam.writtenMax > 0 && (
            <div class="line sub">
              <span>{tr('درجة المقالي. تظلّلها أنت أسفل الورقة فتُجمع تلقائياً.', 'Marks for the written part. You bubble the score at the foot of the sheet and it is added up.')}</span>
              <Stepper label={tr('درجة المقالي', 'Written marks')} value={exam.writtenMax} min={1} max={99} onChange={(writtenMax) => set({ writtenMax })} />
            </div>
          )}
          <p class="hint">{tr(`الدرجة الكلية: ${num(examMax(exam), 2)}. تغيّر درجة كل سؤال من صفحة المفتاح.`, `Total: ${num(examMax(exam), 2)}. Change the marks of single questions on the Key page.`)}</p>
        </section>

        <section>
          <h2>{tr('الطلاب', 'Students')}</h2>
          <Choice
            label={tr('كيف تعرف الورقة صاحبها؟', 'How does a sheet know its student?')}
            value={exam.idDigits ? 'digits' : 'names'}
            options={[
              { v: 'names', t: tr('اسم كل طالب مطبوع على ورقته', 'Each name printed on its sheet') },
              { v: 'digits', t: tr('ورقة واحدة تصوّرها، ويظلّل الطالب رقمه', 'One sheet to photocopy; students fill in their number') },
            ]}
            onChange={(v) => setLayout({ idDigits: v === 'names' ? 0 : exam.roster.length > 99 ? 3 : 2 })}
          />
          <Roster exam={exam} onChange={(roster) => setLayout({ roster, idDigits: exam.idDigits ? (roster.length > 99 ? 3 : 2) : 0 })} />
        </section>

        <section>
          <h2>{tr('الورقة', 'Paper')}</h2>
          <Choice
            label={tr('المقاس', 'Size')}
            value={exam.paper}
            options={[
              { v: 'a4', t: tr('صفحة A4 كاملة', 'Full A4 page') },
              { v: 'a5', t: tr('نصف صفحة: ورقتان في كل A4', 'Half page: two per A4') },
            ]}
            onChange={(paper) => setLayout({ paper })}
          />
          <Choice
            label={tr('لغة الورقة', 'Sheet language')}
            value={exam.lang}
            options={[
              { v: 'ar', t: 'عربي  أ ب ج د' },
              { v: 'en', t: 'English  A B C D' },
            ]}
            onChange={(lang) => set({ lang })}
          />
          {exam.lang === 'ar' && (
            <Choice
              label={tr('الأرقام', 'Digits')}
              value={exam.numerals}
              options={[
                { v: 'latn', t: '1 2 3' },
                { v: 'arab', t: '١ ٢ ٣' },
              ]}
              onChange={(numerals) => set({ numerals })}
            />
          )}
        </section>
        <Button kind="primary" icon="key" href={`#/exam/${exam.uid}/key`}>{tr('التالي: مفتاح الإجابة', 'Next: answer key')}</Button>
      </div>
      <aside class="aside">
        <SheetPreview exam={exam} student={exam.idDigits ? null : exam.roster[0]} />
        <p class="hint center">{tr('هكذا تُطبع الورقة', 'This is what gets printed')}{exam.writtenMax ? '' : ` · ${marksN(examMax(exam))}`}</p>
      </aside>
    </div>
  );
}

function Roster({ exam, onChange }: { exam: Exam; onChange: (r: Exam['roster']) => void }) {
  const toText = (r: Exam['roster']) => r.map((s) => s.name).join('\n');
  const [text, setText] = useState(toText(exam.roster));
  const file = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [drag, setDrag] = useState(false);
  useEffect(() => {
    if (document.activeElement !== area.current) setText(toText(exam.roster));
  }, [exam.roster]);

  const commit = (names: string[]) => onChange(names.map((name, i) => ({ n: i + 1, name })));
  const take = async (f: File | undefined) => {
    if (!f) return;
    try {
      const names = await namesFromFile(f);
      if (!names.length) return toast(tr('لم أجد عمود أسماء في هذا الملف. انسخ الأسماء والصقها هنا بدلاً من ذلك.', 'No column of names found in this file. Copy the names and paste them here instead.'), { bad: true });
      commit(names);
      setText(names.join('\n'));
      toast(tr(`أُضيفت الأسماء: ${students(names.length)}. راجعها قبل الطباعة.`, `Added ${students(names.length)}. Check them before printing.`));
    } catch (e) {
      const old = (e as Error).message === 'xls';
      toast(old ? tr('هذا ملف Excel قديم (xls). احفظه بصيغة xlsx ثم أعد المحاولة.', 'This is an old .xls file. Save it as .xlsx and try again.') : tr('تعذّر فتح الملف. جرّب ملف xlsx أو csv، أو الصق الأسماء.', 'Could not open that file. Try .xlsx or .csv, or paste the names.'), { bad: true });
    }
  };

  return (
    <div
      class={`roster ${drag ? 'drag' : ''}`}
      onDragOver={(e) => (e.preventDefault(), setDrag(true))}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        void take(e.dataTransfer?.files[0]);
      }}
    >
      <div class="line">
        <label for="roster">{tr('أسماء الطلاب، اسم في كل سطر', 'Student names, one per line')}</label>
        <Button small icon="upload" onClick={() => file.current?.click()}>{tr('من ملف Excel', 'From Excel')}</Button>
      </div>
      <input ref={file} type="file" hidden accept=".xlsx,.csv,.txt,.xls" onChange={(e) => { void take(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
      <textarea
        id="roster"
        ref={area}
        class="input"
        rows={7}
        spellcheck={false}
        value={text}
        placeholder={tr('الصق القائمة هنا من Excel أو من أي مكان', 'Paste the list here from Excel or anywhere else')}
        onInput={(e) => {
          setText(e.currentTarget.value);
          commit(namesFromText(e.currentTarget.value));
        }}
        onBlur={() => setText(toText(exam.roster))}
      />
      <p class="hint">
        {exam.roster.length
          ? students(exam.roster.length)
          : exam.idDigits
            ? tr('من دون أسماء تظهر النتائج بأرقام الطلاب.', 'Without names, results are listed by number.')
            : tr('من دون أسماء تُطبع أوراق فارغة، وتختار صاحب كل ورقة بعد التصحيح.', 'Without names, blank sheets are printed and you choose who each belongs to after grading.')}
      </p>
    </div>
  );
}
