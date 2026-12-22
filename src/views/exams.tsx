import { useRef, useState } from 'preact/hooks';
import { examCode, examMax, keyReady, newExam, scoreOf, uid, type Exam } from '../core/model';
import { day, getLang, num, questionsN, sheets, tr } from '../lib/i18n';
import { download } from '../lib/media';
import { endPair } from '../lib/pairing';
import { allExams, backup, removeExam, restore, resultsOf, saveExam, useStore } from '../lib/store';
import { Button, Empty, toast } from '../ui/kit';
import { lastSchool } from './setup';

export async function createExam() {
  // Ask the browser not to clear this site's data when space runs low.
  void navigator.storage?.persist?.();
  const e = newExam({ lang: getLang(), school: lastSchool() });
  await saveExam(e);
  location.hash = `#/exam/${e.uid}/setup`;
}

export function Exams() {
  const exams = useStore(allExams);
  const file = useRef<HTMLInputElement>(null);
  const mine = exams.filter((e) => !e.demo);

  const load = async (f: File | undefined) => {
    if (!f) return;
    try {
      const n = await restore(JSON.parse(await f.text()));
      toast(n ? tr(`استُعيدت الاختبارات: ${n}`, `Tests restored: ${n}`) : tr('كل ما في الملف موجود هنا أصلاً.', 'Everything in that file is already here.'));
    } catch {
      toast(tr('هذا الملف ليس نسخة احتياطية من «لمحة».', 'That file is not a Lamha backup.'), { bad: true });
    }
  };

  return (
    <main class="page">
      <div class="page-head">
        <h1>{tr('اختباراتي', 'My tests')}</h1>
        <Button kind="primary" icon="add" onClick={() => void createExam()}>{tr('اختبار جديد', 'New test')}</Button>
      </div>
      {exams.length === 0 ? (
        <Empty icon="file" title={tr('ابدأ بأول اختبار', 'Start with your first test')}>
          <p>{tr('اكتب عنوانه وعدد أسئلته، ثم حدّد الإجابات الصحيحة واطبع الأوراق.', 'Give it a title and a question count, mark the right answers, and print the sheets.')}</p>
          <Button icon="chart" href="#/demo">{tr('أو تصفّح صفاً تجريبياً', 'Or explore a sample class')}</Button>
        </Empty>
      ) : (
        <ul class="exams">{exams.map((e) => <Row key={e.uid} exam={e} />)}</ul>
      )}
      <section class="keepsafe">
        <div>
          <h2>{tr('نسخة احتياطية', 'Backup')}</h2>
          <p>{tr('الاختبارات محفوظة في هذا المتصفح فقط. احفظ منها ملفاً من حين لآخر، أو انقلها به إلى جهاز آخر. لا يشمل الملف صور الأوراق.', 'Tests are kept in this browser only. Save a file now and then, or use it to move to another device. It does not include pictures of sheets.')}</p>
        </div>
        <div class="bar-actions">
          <Button icon="download" disabled={!mine.length} onClick={() => download(new Blob([JSON.stringify(backup())], { type: 'application/json' }), `lamha-${new Date().toISOString().slice(0, 10)}.json`)}>{tr('احفظ نسخة', 'Save a backup')}</Button>
          <Button icon="upload" onClick={() => file.current?.click()}>{tr('استعد من ملف', 'Restore')}</Button>
          <input ref={file} type="file" hidden accept="application/json,.json" onChange={(e) => { void load(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
        </div>
      </section>
    </main>
  );
}

function Row({ exam }: { exam: Exam }) {
  const results = useStore(() => resultsOf(exam.uid));
  const [sure, setSure] = useState(false);
  const ready = keyReady(exam);
  const mean = results.length ? results.reduce((s, r) => s + scoreOf(exam, r).total, 0) / results.length : 0;
  const next = results.length ? 'results' : ready ? 'scan' : exam.title ? 'key' : 'setup';
  const copy = async () => {
    const e: Exam = { ...exam, uid: uid(), code: examCode(), demo: undefined, title: exam.title, klass: '', roster: [], createdAt: Date.now() };
    await saveExam(e);
    location.hash = `#/exam/${e.uid}/setup`;
    toast(tr('نُسخت الأسئلة والمفتاح. أضف الصف الجديد.', 'Questions and key copied. Add the new class.'));
  };
  return (
    <li>
      <a href={`#/exam/${exam.uid}/${next}`}>
        <h3>{exam.title || tr('اختبار بلا عنوان', 'Untitled test')}{exam.demo && <small class="tag">{tr('تجريبي', 'Sample')}</small>}</h3>
        <p>{[exam.subject, exam.klass, questionsN(exam.questions.length), exam.date && day(exam.date)].filter(Boolean).join(' · ')}</p>
      </a>
      <div class="exam-state">
        {results.length > 0 ? (
          <>
            <span>{exam.roster.length ? tr(`${results.length} من ${exam.roster.length} ورقة`, `${results.length} of ${exam.roster.length} sheets`) : sheets(results.length)}</span>
            {ready && <span>{tr('المتوسط', 'Average')} <span class="score"><b>{num(mean)}</b><small>/{num(examMax(exam), 2)}</small></span></span>}
          </>
        ) : <span class="hint">{ready ? tr('جاهز للتصحيح', 'Ready to grade') : tr('ينقصه المفتاح', 'Needs its key')}</span>}
      </div>
      <div class="exam-acts">
        {!exam.demo && <Button small kind="quiet" icon="copy" onClick={() => void copy()}>{tr('كرّره لصف آخر', 'Reuse for another class')}</Button>}
        <Button small kind={sure ? 'danger' : 'quiet'} icon="trash" onBlur={() => setSure(false)} onClick={() => (sure ? (endPair(exam.uid), void removeExam(exam.uid)) : setSure(true))}>
          {sure ? (results.length ? tr(`احذفه مع ${sheets(results.length)}`, `Delete with ${sheets(results.length)}`) : tr('أكّد الحذف', 'Confirm')) : tr('احذف', 'Delete')}
        </Button>
      </div>
    </li>
  );
}
