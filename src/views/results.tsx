import { useMemo, useState } from 'preact/hooks';
import { BANDS, bandOf, isRight, keyReady, maskLabel, scoreOf, versionLetter, type Exam, type Result } from '../core/model';
import { analyse } from '../core/stats';
import { writeXlsx, type Cell, type Sheet } from '../core/xlsx';
import { count, day, num, pct, questionsN, sheets, students, tr } from '../lib/i18n';
import { download } from '../lib/media';
import { resultsOf, saveResult, useImage, useStore } from '../lib/store';
import { Button, Empty, Icon, TextInput } from '../ui/kit';
import { Paper, Review, StudentSelect } from './paper';
import { printPages } from './print';
import { doubtsOf, nameOf, ScoreText } from './scan';

type Order = 'number' | 'score' | 'name';

export const band = (p: number) => tr(BANDS[bandOf(p)].ar, BANDS[bandOf(p)].en);

export function Results({ exam }: { exam: Exam }) {
  const results = useStore(() => resultsOf(exam.uid));
  const [open, setOpen] = useState<string | null>(null);
  const [review, setReview] = useState(false);
  const [order, setOrder] = useState<Order>('number');
  const ready = keyReady(exam);

  const doubts = results.reduce((n, r) => n + doubtsOf(exam, r).length, 0);
  const lost = results.filter((r) => !nameOf(exam, r));
  const seen = new Map<number, number>();
  results.forEach((r) => r.student && seen.set(r.student, (seen.get(r.student) ?? 0) + 1));
  const twice = [...seen].filter(([, n]) => n > 1).map(([s]) => s);

  const rows = useMemo(() => {
    const known = results.filter((r) => nameOf(exam, r));
    const list = known.map((r) => ({ n: r.student, name: nameOf(exam, r), result: r as Result | null, percent: scoreOf(exam, r).percent }));
    const done = new Set(known.map((r) => r.student));
    const absent = exam.roster.filter((s) => !done.has(s.n)).map((s) => ({ n: s.n, name: s.name, result: null, percent: -1 }));
    const by = {
      number: (a: (typeof list)[0], b: (typeof list)[0]) => a.n - b.n,
      score: (a: (typeof list)[0], b: (typeof list)[0]) => b.percent - a.percent || a.n - b.n,
      name: (a: (typeof list)[0], b: (typeof list)[0]) => a.name.localeCompare(b.name, exam.lang),
    }[order];
    return [...list, ...absent].sort(by);
  }, [results, exam, order]);

  if (!results.length)
    return (
      <Empty icon="list" title={tr('لا توجد نتائج بعد', 'No results yet')}>
        <p>{tr('صوّر أوراق الطلاب أو ارفعها، فتظهر الدرجات هنا.', 'Scan or upload the students’ sheets and their marks appear here.')}</p>
        <Button kind="primary" icon="camera" href={`#/exam/${exam.uid}/scan`}>{tr('ابدأ التصحيح', 'Start grading')}</Button>
      </Empty>
    );

  const missing = rows.filter((r) => !r.result).length;
  return (
    <div class="results">
      {!ready && <p class="note warn">{tr('المفتاح غير مكتمل، فالدرجات مخفية.', 'The key is not complete, so marks are hidden.')} <a href={`#/exam/${exam.uid}/key`}>{tr('أكمل المفتاح', 'Finish the key')}</a></p>}

      {doubts > 0 && (
        <button type="button" class="todo-card" onClick={() => setReview(true)}>
          <Icon name="eye" size={34} />
          <span>
            <b>{tr(`بانتظار نظرتك: ${questionsN(doubts)}`, `${questionsN(doubts)} need your eyes`)}</b>
            {tr('تظليل خفيف أو مزدوج. لم أخمّن فيها، والقرار لك.', 'Faint or double marks. Nothing was guessed; you decide.')}
          </span>
          <em>{tr('راجعها الآن', 'Check them now')}</em>
        </button>
      )}

      {lost.length > 0 && (
        <section class="lost">
          <h2>{tr(`${sheets(lost.length)} بلا صاحب`, `${sheets(lost.length)} without a name`)}</h2>
          <ul>{lost.map((r) => <Lost key={r.id} exam={exam} result={r} onOpen={() => setOpen(r.id)} />)}</ul>
        </section>
      )}

      {twice.length > 0 && (
        <p class="note warn">
          {tr('أكثر من ورقة للطالب نفسه: ', 'More than one sheet for the same student: ')}
          {twice.map((n) => exam.roster.find((s) => s.n === n)?.name ?? n).join(tr('، ', ', '))}.{' '}
          {tr('افتح الورقتين وصحّح الاسم أو احذف الزائدة.', 'Open both and fix the name or delete the extra one.')}
        </p>
      )}

      <div class="bar">
        <div class="tabs small" role="group" aria-label={tr('الترتيب', 'Sort by')}>
          {([['number', tr('الرقم', 'Number')], ['name', tr('الاسم', 'Name')], ['score', tr('الدرجة', 'Mark')]] as [Order, string][]).map(([v, t]) => (
            <button key={v} type="button" aria-pressed={order === v} onClick={() => setOrder(v)}>{t}</button>
          ))}
        </div>
        <div class="bar-actions">
          <Button icon="printer" onClick={() => printReport(exam, rows)}>{tr('اطبع الكشف', 'Print the list')}</Button>
          <Button kind="primary" icon="download" onClick={() => exportXlsx(exam, results)}>Excel</Button>
        </div>
      </div>

      <table class="table">
        <thead>
          <tr>
            <th>{tr('م', '#')}</th>
            <th>{tr('الاسم', 'Name')}</th>
            {exam.versions > 1 && <th>{tr('النموذج', 'Form')}</th>}
            {exam.writtenMax > 0 && <th>{tr('المقالي', 'Written')}</th>}
            <th>{tr('الدرجة', 'Mark')}</th>
            <th class="wide-only">{tr('النسبة', 'Percent')}</th>
            <th>{tr('التقدير', 'Grade')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ n, name, result, percent }) =>
            result ? (
              <tr key={result.id} onClick={() => setOpen(result.id)}>
                <td>{n}</td>
                <td>
                  <button type="button" class="link">{name}</button>
                  {doubtsOf(exam, result).length > 0 && <span class="flag"><Icon name="warn" size={16} />{doubtsOf(exam, result).length}</span>}
                </td>
                {exam.versions > 1 && <td>{versionLetter(result.version, exam.lang)}</td>}
                {exam.writtenMax > 0 && (
                  <td onClick={(e) => e.stopPropagation()}>
                    <Written exam={exam} result={result} />
                  </td>
                )}
                <td><ScoreText exam={exam} result={result} /></td>
                <td class="wide-only">{ready && <span class="meter"><i style={{ '--p': percent / 100 }} /><b>{pct(percent)}</b></span>}</td>
                <td>{ready && band(percent)}</td>
              </tr>
            ) : (
              <tr key={`x${n}`} class="absent">
                <td>{n}</td>
                <td>{name}</td>
                <td colSpan={9}>{tr('لم تُصحّح ورقته', 'No sheet yet')}</td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      <p class="hint">{tr(`صُحّحت ${sheets(results.length)}`, `Graded ${sheets(results.length)}`)}{missing > 0 && ` · ${count(missing, ['بقي طالب واحد', 'بقي طالبان', 'بقي # طلاب', 'بقي # طالباً'], ['# student left', '# students left'])}`}</p>

      {open && <Paper exam={exam} id={open} onClose={() => setOpen(null)} />}
      {review && <Review exam={exam} onClose={() => setReview(false)} />}
    </div>
  );
}

function Lost({ exam, result, onOpen }: { exam: Exam; result: Result; onOpen: () => void }) {
  const pic = useImage(result.id, 'name');
  return (
    <li>
      {pic ? <img src={pic} alt={tr('الاسم بخط الطالب', 'Handwritten name')} /> : <span class="hint">{tr('لا توجد صورة للاسم', 'No picture of the name')}</span>}
      <StudentSelect exam={exam} result={result} />
      <Button small icon="eye" onClick={onOpen}>{tr('افتح', 'Open')}</Button>
    </li>
  );
}

function Written({ exam, result }: { exam: Exam; result: Result }) {
  return (
    <TextInput
      class={`input tiny ${result.written === null ? 'todo' : ''}`}
      inputMode="decimal"
      aria-label={tr(`درجة المقالي: ${nameOf(exam, result)}`, `Written marks: ${nameOf(exam, result)}`)}
      value={result.written === null ? '' : num(result.written, 2)}
      placeholder="–"
      onValue={(v) => {
        const n = parseFloat(v.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[,٫]/, '.'));
        const written = v.trim() === '' ? null : Number.isFinite(n) ? Math.min(exam.writtenMax, Math.max(0, n)) : result.written;
        if (written !== result.written) void saveResult({ ...result, written, at: Date.now() });
      }}
    />
  );
}

/* ---------- Excel ---------- */

const fileName = (e: Exam) => [e.title || tr('نتائج', 'Results'), e.klass].filter(Boolean).join(' - ');

function exportXlsx(e: Exam, results: Result[]) {
  const rtl = tr('1', '') === '1';
  const st = analyse(e, results);
  const sorted = [...st.scores].sort((a, b) => (a.result.student || 1e6) - (b.result.student || 1e6));
  const head = (...t: (string | false)[]): Cell[] => t.filter((x) => x !== false).map((v) => ({ v: v as string, tone: 'head' }));
  const opt = <T,>(on: boolean, v: T) => (on ? [v] : []);
  const multi = e.versions > 1;
  const wr = e.writtenMax > 0;
  const done = new Set(results.map((r) => r.student));

  // The marks column is named after the test, so that gradebook tools can match it.
  const first: Sheet = {
    name: tr('الدرجات', 'Marks'),
    rtl,
    freeze: 1,
    widths: [6, 38, 24, ...opt(multi, 10), ...opt(wr, 14), ...opt(wr, 12), 12, 10],
    rows: [
      head(tr('م', 'No.'), tr('اسم الطالب', 'Student name'), `${e.title.trim() || tr('الدرجة', 'Mark')} (${num(st.scores[0]?.score.max ?? 0, 2)})`, multi && tr('النموذج', 'Form'), wr && tr('الموضوعي', 'Choice'), wr && tr('المقالي', 'Written'), tr('النسبة', 'Percent'), tr('التقدير', 'Grade')),
      ...sorted.map(({ result: r, score: s }): Cell[] => [
        r.student || null,
        nameOf(e, r) || tr('بلا اسم', 'No name'),
        { v: s.total, tone: 'strong', format: 'decimal' },
        ...opt<Cell>(multi, versionLetter(r.version, e.lang)),
        ...opt<Cell>(wr, { v: s.choice, format: 'decimal' }),
        ...opt<Cell>(wr, { v: r.written, format: 'decimal', tone: r.written === null ? 'warn' : 'plain' }),
        { v: s.percent / 100, format: 'percent' },
        band(s.percent),
      ]),
      ...e.roster.filter((s) => !done.has(s.n)).map((s): Cell[] => [s.n, s.name, { v: null, tone: 'warn' }]),
    ],
  };

  const answers: Sheet = {
    name: tr('الإجابات', 'Answers'),
    rtl,
    freeze: 1,
    widths: [6, 38, ...opt(multi, 10), ...e.questions.map(() => 6)],
    rows: [
      head(tr('م', 'No.'), tr('اسم الطالب', 'Student name'), multi && tr('النموذج', 'Form'), ...e.questions.map((_, i) => String(i + 1))),
      ...Array.from({ length: e.versions }, (_, v): Cell[] => [
        null,
        { v: tr(`المفتاح${multi ? ` ${versionLetter(v, e.lang)}` : ''}`, `Key${multi ? ` ${versionLetter(v, e.lang)}` : ''}`), tone: 'strong' },
        ...opt<Cell>(multi, versionLetter(v, e.lang)),
        ...e.questions.map((q, i): Cell => ({ v: q.void ? tr('ملغى', 'void') : maskLabel(q, e.keys[v][i], e.lang), tone: 'strong' })),
      ]),
      ...sorted.map(({ result: r }): Cell[] => [
        r.student || null,
        nameOf(e, r) || tr('بلا اسم', 'No name'),
        ...opt<Cell>(multi, versionLetter(r.version, e.lang)),
        ...e.questions.map((q, i): Cell => ({ v: maskLabel(q, r.answers[i], e.lang) || '–', tone: isRight(q, e.keys[r.version][i], r.answers[i]) ? 'good' : 'bad' })),
      ]),
    ],
  };

  const letters = Math.max(...e.questions.map((q) => q.options));
  const items: Sheet = {
    name: tr('تحليل الأسئلة', 'Question analysis'),
    rtl,
    freeze: 1,
    widths: [10, ...opt(multi, 10), 14, 14, 16, ...Array.from({ length: letters }, () => 8), 9, 14],
    rows: [
      head(tr('السؤال', 'Question'), multi && tr('النموذج', 'Form'), tr('المفتاح', 'Key'), tr('نسبة الصواب', 'Correct'), tr('معامل التمييز', 'Discrimination'), ...Array.from({ length: letters }, (_, o) => tr(`خيار ${o + 1}`, `Option ${o + 1}`)), tr('فارغ', 'Blank'), tr('أكثر من خيار', 'Double')),
      ...st.items.map((i): Cell[] => [
        i.q + 1,
        ...opt<Cell>(multi, versionLetter(i.version, e.lang)),
        maskLabel(e.questions[i.q], e.keys[i.version][i.q], e.lang),
        { v: i.ease, format: 'percent', tone: i.ease < 0.35 ? 'bad' : i.ease < 0.55 ? 'warn' : 'good' },
        i.power === null ? null : { v: Math.round(i.power * 100) / 100, format: 'decimal' },
        ...Array.from({ length: letters }, (_, o): Cell => (o < i.counts.length ? { v: i.counts[o], tone: (e.keys[i.version][i.q] >> o) & 1 ? 'good' : 'plain' } : null)),
        i.blank,
        i.multi,
      ]),
    ],
  };
  const bytes = writeXlsx([first, answers, items]);
  download(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${fileName(e)}.xlsx`);
}

/* ---------- printed list ---------- */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function printReport(e: Exam, rows: { n: number; name: string; result: Result | null; percent: number }[]) {
  const st = analyse(e, rows.flatMap((r) => (r.result ? [r.result] : [])));
  const PER = 34;
  const html: string[] = [];
  const pageCount = Math.ceil(rows.length / PER);
  for (let p = 0; p < pageCount; p++)
    html.push(`<div class="pp list"><h1>${esc(e.title || tr('نتائج الاختبار', 'Test results'))}</h1>
<p>${[e.school, e.subject, e.klass && `${tr('الصف', 'Class')} ${e.klass}`, e.date && day(e.date), `${tr('المتوسط', 'Average')} ${num(st.mean, 1)}`, students(st.n)].filter(Boolean).map((x) => esc(String(x))).join(' · ')}</p>
<table><thead><tr><th>${tr('م', '#')}</th><th>${tr('الاسم', 'Name')}</th><th>${tr('الدرجة', 'Mark')}</th><th>${tr('النسبة', 'Percent')}</th><th>${tr('التقدير', 'Grade')}</th></tr></thead><tbody>
${rows.slice(p * PER, (p + 1) * PER).map((r) => {
      const s = r.result && scoreOf(e, r.result);
      return `<tr><td>${r.n}</td><td>${esc(r.name)}</td><td>${s ? `<bdi dir="ltr"><b>${num(s.total, 2)}</b> / ${num(s.max, 2)}</bdi>` : '–'}</td><td>${s ? pct(s.percent) : ''}</td><td>${s ? band(s.percent) : ''}</td></tr>`;
    }).join('')}
</tbody></table>${pageCount > 1 ? `<footer>${p + 1} / ${pageCount}</footer>` : ''}</div>`);
  document.title = fileName(e);
  void printPages(html);
}
