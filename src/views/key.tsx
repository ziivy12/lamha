import { useState } from 'preact/hooks';
import { layoutFor } from '../core/layout';
import { bits, keyMissing, optionLabel, specOf, versionLetter, type Exam, type Question } from '../core/model';
import { questionsN, tr } from '../lib/i18n';
import { saveExam } from '../lib/store';
import { Bubble, Button, Choice, Stepper, Switch, toast } from '../ui/kit';
import { Capture } from './scan';
import { withOptions } from './setup';

/** Letters a teacher may type for each option, in either language. */
const LETTERS = ['أاa1١ص', 'بb2٢خ', 'جc3٣', 'دd4٤', 'هةe5٥', 'وf6٦'];

export function parseKey(text: string, questions: Question[]): number[] {
  const out: number[] = [];
  for (const ch of text.toLowerCase().replace(/ه[ـ]+/g, 'ه')) {
    const q = questions[out.length];
    if (!q) break;
    if (ch === '-' || ch === '_') {
      out.push(0);
      continue;
    }
    let o = LETTERS.findIndex((l) => l.includes(ch));
    if (q.tf) {
      if (ch === 't') o = 0;
      else if (ch === 'f') o = 1;
    } else if (ch === 'ص' || ch === 'خ') o = -1;
    if (o >= 0 && o < q.options) out.push(1 << o);
  }
  return out;
}

export function Key({ exam }: { exam: Exam }) {
  const [v, setV] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [typed, setTyped] = useState('');
  const [camera, setCamera] = useState(false);
  const version = Math.min(v, exam.versions - 1);
  const key = exam.keys[version];
  const missing = keyMissing(exam, version);

  const setKey = (k: number[]) => saveExam({ ...exam, keys: exam.keys.map((old, i) => (i === version ? k : old)) });
  const choose = (q: number, o: number) => {
    const many = bits(key[q]) > 1 || open === q;
    const next = [...key];
    // With the row's options open, several answers can be accepted.
    next[q] = many ? key[q] ^ (1 << o) : key[q] === 1 << o ? 0 : 1 << o;
    void setKey(next);
  };
  const setQ = (i: number, p: Partial<Question>) => {
    const next = { ...exam, ...withOptions(exam, (q, k) => (k === i ? { ...q, ...p } : q)) };
    if (!layoutFor(specOf(next))) return toast(tr('لا تتسع الورقة لخيارات أكثر مع هذا العدد من الأسئلة.', 'The sheet has no room for more options with this many questions.'), { bad: true });
    void saveExam(next);
  };

  return (
    <div class="keypage">
      <div class="keyhead">
        <div>
          <h2>{missing ? tr(`بقي ${questionsN(missing)}`, `${questionsN(missing)} left`) : tr('المفتاح كامل', 'The key is complete')}</h2>
          <p class="hint">{tr('اضغط الإجابة الصحيحة لكل سؤال، أو اكتبها متتابعة في الخانة.', 'Tap the right answer for each question, or type them all in a row.')}</p>
        </div>
        {exam.versions > 1 && (
          <Choice label={tr('النموذج', 'Form')} value={version} options={Array.from({ length: exam.versions }, (_, i) => ({ v: i, t: versionLetter(i, exam.lang) }))} onChange={setV} />
        )}
      </div>
      <div class="keytools">
        <input
          class="input typed"
          dir={exam.lang === 'ar' ? 'rtl' : 'ltr'}
          value={typed}
          aria-label={tr('كتابة الإجابات متتابعة', 'Type the answers in a row')}
          placeholder={exam.lang === 'ar' ? 'أبجدأبجد…' : 'ABCDABCD…'}
          onInput={(e) => {
            const t = e.currentTarget.value;
            setTyped(t);
            const parsed = parseKey(t, exam.questions);
            if (parsed.length) void setKey(key.map((k, i) => parsed[i] ?? k));
          }}
          onBlur={() => setTyped('')}
        />
        <Button icon="camera" onClick={() => setCamera(true)}>{tr('اقرأه من ورقة مظلّلة', 'Read it from a filled sheet')}</Button>
        {version > 0 && <Button icon="copy" onClick={() => setKey([...exam.keys[0]])}>{tr(`انسخ من ${versionLetter(0, exam.lang)}`, `Copy from ${versionLetter(0, exam.lang)}`)}</Button>}
      </div>

      <ol class="keygrid" dir={exam.lang === 'ar' ? 'rtl' : 'ltr'}>
        {exam.questions.map((q, i) => (
          <li key={i} class={`${q.void ? 'void' : ''} ${open === i ? 'open' : ''} ${!q.void && !key[i] ? 'todo' : ''}`}>
            <b>{i + 1}</b>
            <div class="opts">
              {Array.from({ length: q.options }, (_, o) => (
                <Bubble key={o} on={!!((key[i] >> o) & 1)} label={optionLabel(q, o, exam.lang)} disabled={q.void} aria-label={`${tr('سؤال', 'Question')} ${i + 1}: ${optionLabel(q, o, exam.lang)}`} onClick={() => choose(i, o)} />
              ))}
            </div>
            {(q.weight !== 1 || bits(key[i]) > 1) && <small>{[q.weight !== 1 && `×${q.weight}`, bits(key[i]) > 1 && tr('أكثر من إجابة', 'any of')].filter(Boolean).join(' · ')}</small>}
            <Button kind="quiet" small icon="more" aria-expanded={open === i} aria-label={tr(`خيارات السؤال ${i + 1}`, `Options for question ${i + 1}`)} onClick={() => setOpen(open === i ? null : i)} />
            {open === i && (
              <div class="qmenu" dir={tr('rtl', 'ltr') as 'rtl' | 'ltr'}>
                <Choice
                  label={tr('النوع', 'Type')}
                  value={q.tf ? 'tf' : q.options}
                  options={[...[3, 4, 5, 6].map((n) => ({ v: n as number | string, t: tr(`${n} خيارات`, `${n} options`) })), { v: 'tf', t: tr('صح / خطأ', 'True / false') }]}
                  onChange={(t) => setQ(i, t === 'tf' ? { tf: true, options: 2 } : { tf: undefined, options: Number(t) })}
                />
                <div class="line">
                  <span>{tr('الدرجة', 'Marks')}</span>
                  <Stepper label={tr('درجة السؤال', 'Question marks')} value={q.weight} min={0.25} max={20} step={0.25} onChange={(weight) => setQ(i, { weight })} />
                </div>
                <Switch on={!!q.void} onChange={(on) => setQ(i, { void: on || undefined })}>{tr('ألغِ السؤال وامنح درجته للجميع', 'Cancel it and give everyone the marks')}</Switch>
                <p class="hint">{tr('ما دامت هذه الخيارات مفتوحة، يمكنك تحديد أكثر من إجابة مقبولة.', 'While this is open you can select more than one accepted answer.')}</p>
              </div>
            )}
          </li>
        ))}
      </ol>
      <Button kind="primary" icon="printer" href={`#/exam/${exam.uid}/print`}>{tr('التالي: الطباعة', 'Next: print')}</Button>

      {camera && (
        <Capture
          exam={exam}
          title={tr('قراءة المفتاح من ورقة', 'Read the key from a sheet')}
          onClose={() => setCamera(false)}
          onRead={(read) => {
            void setKey(read.answers.map((a, i) => a.mask || key[i]));
            setCamera(false);
            const blank = read.answers.filter((a, i) => !a.mask && !exam.questions[i].void).length;
            toast(blank ? tr(`قُرئ المفتاح، وبقي فارغاً: ${questionsN(blank)}`, `Key read. Still blank: ${questionsN(blank)}`) : tr('قُرئ المفتاح كاملاً. راجعه قبل التصحيح.', 'Key read. Check it before grading.'));
          }}
        />
      )}
    </div>
  );
}
