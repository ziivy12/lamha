import type { Mark } from '../core/decide';
import { newExam, type Exam, type Result } from '../core/model';
import { seeded } from '../core/simulate';
import { getLang } from './i18n';
import { getExam, saveExam, saveResult } from './store';

const AR = 'أحمد سالم الهنائي|باسل راشد الغافري|تركي ناصر المعمري|جاسم خلفان الشكيلي|حمد سعيد الرواحي|خالد يوسف الزدجالي|راشد محمود الكندي|زياد عامر الحجري|سالم بدر الوهيبي|سلطان هلال الناعبي|سيف علي المقبالي|طارق حمود الفارسي|عبدالرحمن فهد الجابري|عبدالله خميس السيابي|عزان مبارك الهاشمي|علي سليمان التوبي|عمر جمعة البوسعيدي|غيث صالح الحسني|فيصل أنور المحروقي|قيس طلال الريامي|ماجد حارث العبري|محمد زاهر السالمي|مهند إياد الخروصي|نواف حمدان الشامسي|هيثم غالب المنذري|وليد عادل اللواتي|ياسر ماهر البطاشي|يزن كامل الصوافي'.split('|');
const EN = 'Adam Clarke|Ben Foster|Caleb Wright|Daniel Reyes|Elena Marsh|Farah Malik|Grace Bennett|Hugo Laurent|Isla Murray|James Okafor|Kavya Nair|Leo Fischer|Maya Haddad|Noah Sinclair|Olivia Grant|Priya Shah|Quinn Doyle|Rosa Moreno|Samuel Tate|Tara Lindqvist|Uma Pillai|Victor Hale|Wren Ashby|Xavier Cole|Yara Aziz|Zane Porter|Amira Saleh|Lucas Meyer'.split('|');

const KEY = [2, 0, 1, 3, 1, 0, 2, 2, 3, 1, 0, 3, 1, 2, 0, 1, 0, 0, 1, 0];

export const DEMO_UID = 'demo';

/** A made-up class whose results contain things worth finding. */
export async function ensureDemo(): Promise<Exam> {
  const ar = getLang() === 'ar';
  const old = getExam(DEMO_UID);
  if (old && old.lang === getLang()) return old;
  const e = newExam({
    uid: DEMO_UID,
    code: 0x1a3ba,
    demo: true,
    lang: getLang(),
    title: ar ? 'اختبار العلوم القصير' : 'Science quiz',
    subject: ar ? 'العلوم' : 'Science',
    klass: '5/1',
    school: ar ? 'مثال للتجربة' : 'Sample data',
    questions: KEY.map((_, i) => (i < 16 ? { options: 4, weight: 1 } : { options: 2, tf: true, weight: 1 })),
    keys: [KEY.map((o) => 1 << o)],
    roster: (ar ? AR : EN).map((name, i) => ({ n: i + 1, name })),
  });
  await saveExam(e);
  const r = seeded(20);
  const jobs = e.roster.slice(0, 26).map((s, i) => {
    const skill = 0.38 + r() * 0.58;
    const marks: Mark[] = [];
    const answers = e.questions.map((q, k) => {
      marks.push('ok');
      const right = KEY[k];
      const hardness = [0, 0.05, 0.1, 0.2, 0, 0.12, 0.38, 0.1, 0.25, 0.05, 0.15, 0.3, 0, 0.1, 0.2, 0.08, -0.15, 0.1, 0, 0.2][k];
      // Question 7 has a tempting wrong option; question 13's key is wrong.
      if (k === 12) return 1 << (r() < 0.8 ? 3 : 0);
      if (r() < 0.015) {
        marks[k] = 'blank';
        return 0;
      }
      if (r() < skill - hardness + 0.12) return 1 << right;
      if (k === 6) return 1 << (r() < 0.85 ? 0 : 3);
      return 1 << ((right + 1 + Math.floor(r() * (q.options - 1))) % q.options);
    });
    if (i === 4) {
      answers[9] |= 1 << 3;
      marks[9] = 'multi';
    }
    if (i === 17) marks[2] = 'faint';
    const result: Result = { id: `demo-${s.n}`, exam: e.uid, student: s.n, version: 0, answers, marks, written: null, checked: [], at: Date.now() + i };
    return saveResult(result);
  });
  await Promise.all(jobs);
  return e;
}
