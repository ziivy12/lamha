import { useMemo, useState } from 'preact/hooks';
import { BANDS, keyReady, maskLabel, optionLabel, versionLetter, type Exam } from '../core/model';
import { analyse, MIN_FOR_ITEMS, type ItemStat } from '../core/stats';
import { num, pct, students, tr } from '../lib/i18n';
import { resultsOf, useStore } from '../lib/store';
import { Button, Choice, Empty, Icon, type IconName } from '../ui/kit';

/** What to tell the teacher about a question, or null when there is nothing. */
export function advice(e: Exam, i: ItemStat): { icon: IconName; tone: 'bad' | 'warn'; title: string; text: string } | null {
  const q = e.questions[i.q];
  const lure = i.lure >= 0 ? optionLabel(q, i.lure, e.lang) : '';
  const key = maskLabel(q, e.keys[i.version][i.q], e.lang);
  const share = i.lure >= 0 ? pct((i.counts[i.lure] / i.n) * 100) : '';
  const n = i.q + 1;
  switch (i.verdict) {
    case 'key':
      return {
        icon: 'key', tone: 'bad',
        title: tr(`السؤال ${n}: راجع المفتاح`, `Question ${n}: check the key`),
        text: tr(`اختار ${share} من الطلاب (${lure})، والمفتاح يقول (${key}). اتفاقهم على إجابة واحدة قد يعني خطأً في المفتاح لا في فهمهم. إن عدّلته تُحسب الدرجات من جديد فوراً.`, `${share} of students chose ${lure}, but the key says ${key}. When a class agrees like this, the key itself may be wrong. Fix it and all marks update at once.`),
      };
    case 'misconception':
      return {
        icon: 'bulb', tone: 'warn',
        title: tr(`السؤال ${n}: خطأ مشترك`, `Question ${n}: a shared mistake`),
        text: tr(`وقع ${share} من الطلاب في الخيار (${lure}) نفسه، وأصاب ${pct(i.ease * 100)} فقط. هناك فكرة تحتاج إعادة شرح.`, `${share} of students fell for ${lure}, and only ${pct(i.ease * 100)} got it right. One idea here needs teaching again.`),
      };
    case 'inverted':
      return {
        icon: 'warn', tone: 'warn',
        title: tr(`السؤال ${n}: أخطأ فيه المتقنون أكثر`, `Question ${n}: strong students missed it more`),
        text: tr('أصاب فيه أصحاب الدرجات الأقل أكثر من غيرهم. غالباً صياغته ملتبسة.', 'Lower-scoring students did better on it than the rest. Its wording may be ambiguous.'),
      };
    case 'hard':
      return {
        icon: 'warn', tone: 'warn',
        title: tr(`السؤال ${n}: صعب على أغلب الصف`, `Question ${n}: hard for most of the class`),
        text: tr(`أصاب ${pct(i.ease * 100)} فقط، والإجابات الخاطئة موزّعة، وهذا يشبه التخمين أكثر من الفهم الخاطئ.`, `Only ${pct(i.ease * 100)} got it right and wrong answers are spread out, which looks more like guessing than one misunderstanding.`),
      };
    default:
      return null;
  }
}

export function Analysis({ exam }: { exam: Exam }) {
  const results = useStore(() => resultsOf(exam.uid));
  const s = useMemo(() => analyse(exam, results), [exam, results.length, results]);
  const [v, setV] = useState(0);

  if (!results.length || !keyReady(exam))
    return (
      <Empty icon="chart" title={results.length ? tr('أكمل المفتاح ليظهر التحليل', 'Finish the key to see the analysis') : tr('يظهر التحليل بعد التصحيح', 'The analysis appears once you grade')}>
        <Button kind="primary" icon={results.length ? 'key' : 'camera'} href={`#/exam/${exam.uid}/${results.length ? 'key' : 'scan'}`}>
          {results.length ? tr('أكمل المفتاح', 'Finish the key') : tr('ابدأ التصحيح', 'Start grading')}
        </Button>
      </Empty>
    );

  const versions = [...new Set(s.items.map((i) => i.version))];
  const version = versions.includes(v) ? v : versions[0];
  const items = s.items.filter((i) => i.version === version);
  const RANK = { key: 0, misconception: 1, inverted: 2, hard: 3 } as Record<string, number>;
  const notes = s.items.flatMap((i) => {
    const a = advice(exam, i);
    return a ? [{ i, a }] : [];
  }).sort((x, y) => RANK[x.i.verdict] - RANK[y.i.verdict]);
  const top = Math.max(...s.histogram, 1);
  const max = s.scores[0].score.max;
  const wide = Math.max(...exam.questions.map((q) => q.options));

  return (
    <div class="analysis">
      <div class="stats">
        <div class="hero-stat">
          <span>{tr('متوسط الصف', 'Class average')}</span>
          <p class="score big"><b>{num(s.mean, 1)}</b><small>/{num(max, 2)}</small></p>
        </div>
        <Stat label={tr('اجتازوا نصف الدرجة', 'Passed (half marks)')} value={pct(s.passed * 100)} />
        <Stat label={tr('أعلى درجة', 'Highest')} value={num(s.max, 2)} />
        <Stat label={tr('أقل درجة', 'Lowest')} value={num(s.min, 2)} />
        <Stat label={tr('الوسيط', 'Median')} value={num(s.median, 2)} />
      </div>

      {notes.length > 0 && (
        <section>
          <h2>{tr('ما يستحق انتباهك', 'Worth your attention')}</h2>
          <ul class="advice">
            {notes.map(({ i, a }) => (
              <li key={`${i.version}.${i.q}`} class={a.tone}>
                <Icon name={a.icon} size={30} />
                <div>
                  <h3>{a.title}{exam.versions > 1 && ` (${tr('النموذج', 'form')} ${versionLetter(i.version, exam.lang)})`}</h3>
                  <p>{a.text}</p>
                  {i.verdict === 'key' && <Button small icon="key" href={`#/exam/${exam.uid}/key`}>{tr('افتح المفتاح', 'Open the key')}</Button>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {s.n < MIN_FOR_ITEMS && <p class="note">{tr(`ملاحظات الأسئلة تظهر بعد ${MIN_FOR_ITEMS} أوراق على الأقل. العدد الأقل لا يكفي للحكم.`, `Notes on questions appear after at least ${MIN_FOR_ITEMS} sheets. Fewer are not enough to judge.`)}</p>}

      <div class="two">
        <section>
          <h2>{tr('توزيع الدرجات', 'Spread of marks')}</h2>
          <div class="hist" role="img" aria-label={tr('عدد الطلاب في كل عشرة بالمئة', 'Students per ten percent')}>
            {s.histogram.map((n, i) => (
              <div key={i} data-tip={`${i * 10}–${i === 9 ? 100 : i * 10 + 9}%: ${students(n)}`} tabIndex={0}>
                {n > 0 && n === top && <b>{n}</b>}
                <i style={{ blockSize: `${(n / top) * 100}%` }} />
              </div>
            ))}
          </div>
          <div class="hist-x">{[0, 20, 40, 60, 80, 100].map((x) => <span key={x}>{x}%</span>)}</div>
        </section>
        <section>
          <h2>{tr('التقديرات', 'Grades')}</h2>
          <ul class="bands">
            {BANDS.map((b, i) => (
              <li key={i}>
                <span>{tr(b.ar, b.en)} <small>{i ? `${b.min}–${BANDS[i - 1].min - 1}` : '90+'}</small></span>
                <i><b style={{ inlineSize: `${(s.bands[i] / s.n) * 100}%` }} /></i>
                <span>{s.bands[i]}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section>
        <div class="line">
          <h2>{tr('كل الأسئلة', 'Every question')}</h2>
          {versions.length > 1 && <Choice label={tr('النموذج', 'Form')} value={version} options={versions.map((x) => ({ v: x, t: versionLetter(x, exam.lang) }))} onChange={setV} />}
        </div>
        <p class="hint">{tr('كم طالباً اختار كل خيار. الإطار الأخضر هو الإجابة الصحيحة، وكلما قوي اللون زاد العدد.', 'How many students chose each option. The green frame marks the right answer; a stronger colour means more students.')}</p>
        <div class="scroll">
          <table class="items">
            <thead>
              <tr>
                <th>{tr('السؤال', 'Question')}</th>
                <th class="ease-h">{tr('نسبة الصواب', 'Correct')}</th>
                {Array.from({ length: wide }, (_, o) => <th key={o}>{optionLabel({ options: 6, weight: 1 }, o, exam.lang)}</th>)}
                <th>{tr('فارغ', 'Blank')}</th>
                <th>{tr('التمييز', 'Discrimination')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.q}>
                  <th scope="row">{i.q + 1}</th>
                  <td><span class="meter"><i style={{ '--p': i.ease }} /><b>{pct(i.ease * 100)}</b></span></td>
                  {Array.from({ length: wide }, (_, o) => {
                    if (o >= i.counts.length) return <td key={o} />;
                    const share = i.counts[o] / i.n;
                    return (
                      <td key={o}>
                        <span class={`cell ${(exam.keys[version][i.q] >> o) & 1 ? 'right' : ''} ${share > 0.78 ? 'dark' : ''}`} style={{ '--k': `${Math.round(share * 92)}%` }}>
                          {i.counts[o]}
                          {exam.questions[i.q].tf && <small>{optionLabel(exam.questions[i.q], o, exam.lang)}</small>}
                        </span>
                      </td>
                    );
                  })}
                  <td>{i.blank + i.multi || ''}</td>
                  <td>{i.power === null ? '' : i.power >= 0.3 ? tr('جيد', 'good') : i.power >= 0.1 ? tr('مقبول', 'fair') : tr('ضعيف', 'weak')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="hint">
          {tr('التمييز: هل يفرّق السؤال بين من أتقن ومن لم يتقن؟', 'Discrimination: does the question tell students who know the material from those who do not?')}
          {s.reliability !== null && ` ${tr(`ثبات الاختبار كله (KR-20): ${num(s.reliability, 2)}، والأفضل أن يتجاوز 0.7.`, `Reliability of the whole test (KR-20): ${num(s.reliability, 2)}; above 0.7 is good.`)}`}
        </p>
      </section>
    </div>
  );
}

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div>
    <span>{label}</span>
    <p>{value}</p>
  </div>
);
