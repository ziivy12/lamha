import { useEffect, useMemo, useRef } from 'preact/hooks';
import { newExam } from '../core/model';
import { tr, useLang } from '../lib/i18n';
import { allExams, useStore } from '../lib/store';
import { Button, Icon, SCRIBBLE, type IconName } from '../ui/kit';
import { SheetPreview } from '../ui/sheets';
import { createExam } from './exams';
import { Hero } from './hero';

export const REPO = 'https://github.com/ziivy12/lamha';

export function Landing() {
  const lang = useLang();
  const mine = useStore(() => allExams().filter((e) => !e.demo).length);
  const samples = useMemo(() => {
    const base = { lang, klass: '5/1', title: tr('اختبار الوحدة الثالثة', 'Unit 3 test'), subject: tr('اللغة الإنجليزية', 'English') };
    return {
      full: newExam({ ...base, code: 77, questions: Array.from({ length: 40 }, () => ({ options: 4, weight: 1 })), versions: 2, writtenMax: 20 }),
      half: newExam({ ...base, code: 78, paper: 'a5', idDigits: 2, questions: Array.from({ length: 20 }, () => ({ options: 4, weight: 1 })) }),
    };
  }, [lang]);

  return (
    <>
      <Rail />
      <main class="landing">
        <section class="hero">
          <div class="hero-text">
            <h1>{tr('وجّه الكاميرا، وخذ الدرجة.', 'Point the camera. Get the mark.')}</h1>
            <p class="lead">
              {tr('اطبع ورقة إجابة يظلّلها طلابك، ثم مرّر جوالك فوق الأوراق. «لمحة» تصحّحها أمامك، وتخبرك أي سؤال لم يفهمه الصف.', 'Print an answer sheet, let your students fill it in, then pass your phone over the pile. Lamha marks each one in front of you and tells you which question the class did not understand.')}
            </p>
            <div class="cta">
              <Button kind="primary" icon={mine ? 'list' : 'add'} onClick={() => (mine ? (location.hash = '#/exams') : void createExam())}>
                {mine ? tr('اختباراتي', 'My tests') : tr('أنشئ أول اختبار', 'Create your first test')}
              </Button>
              <Button icon="chart" href="#/demo">{tr('شاهد صفاً مصحّحاً', 'See a graded class')}</Button>
            </div>
            <p class="fine">{tr('مجاني، بلا حساب، ويعمل بلا إنترنت.', 'Free, no account, works offline.')}</p>
          </div>
          <Hero />
        </section>

        <section class="row">
          <div class="row-text">
            <h2>{tr('اطبعها على أي طابعة', 'Print it on any printer')}</h2>
            <p>{tr('الصق أسماء الصف أو ارفع ملف Excel، فتخرج ورقة باسم كل طالب. أو اطبع ورقة واحدة وصوّرها على آلة النسخ، ويظلّل كل طالب رقمه.', 'Paste your class list or upload the Excel file, and every student gets a sheet with their name. Or print one sheet, photocopy it, and let students fill in their number.')}</p>
            <ul class="ticks">
              <li>{tr('حتى 100 سؤال في الصفحة', 'Up to 100 questions on a page')}</li>
              <li>{tr('نصف صفحة لتوفير الورق', 'Half-page sheets to save paper')}</li>
              <li>{tr('أربعة نماذج لمنع الغش', 'Four forms to prevent copying')}</li>
              <li>{tr('خانة تجمع درجة المقالي', 'A box that adds in the written marks')}</li>
            </ul>
          </div>
          <div class="row-art prints"><SheetPreview exam={samples.full} /><SheetPreview exam={samples.half} /></div>
        </section>

        <section class="row flip">
          <div class="row-text">
            <h2>{tr('إذا شكّ، سألك', 'When in doubt, it asks')}</h2>
            <p>{tr('التظليل الواضح يُحسب فوراً. أما الخفيف والمزدوج والممسوح فيُعرض عليك مكبّراً، وتقرر بضغطة. لا تضيع درجة طالب بسبب تخمين.', 'Clear marks count at once. Faint, double and erased ones are shown to you enlarged, and you decide with one tap. No student loses a mark to a guess.')}</p>
          </div>
          <div class="row-art doubts">
            <Doubt kind="clear" label={tr('واضح', 'Clear')} verdict={tr('يُحسب', 'Counted')} />
            <Doubt kind="faint" label={tr('خفيف', 'Faint')} verdict={tr('يسألك', 'Asks you')} />
            <Doubt kind="double" label={tr('مزدوج', 'Double')} verdict={tr('يسألك', 'Asks you')} />
            <Doubt kind="erased" label={tr('ممسوح', 'Erased')} verdict={tr('يسألك', 'Asks you')} />
          </div>
        </section>

        <section class="row">
          <div class="row-text">
            <h2>{tr('اعرف ماذا تعيد شرحه', 'Know what to teach again')}</h2>
            <p>{tr('بعد آخر ورقة يظهر السؤال الذي وقع فيه الصف، والخيار الذي خدعهم، وحتى المفتاح إن كان الخطأ فيه. ثم صدّر الدرجات إلى Excel.', 'After the last sheet you see the question that caught the class, the option that fooled them, and even a wrong key if the mistake was there. Then export the marks to Excel.')}</p>
            <Button icon="chart" href="#/demo">{tr('افتح التحليل لصف تجريبي', 'Open the analysis of a sample class')}</Button>
          </div>
          <div class="row-art insight">
            <div class="insight-q">
              <b>{tr('السؤال 7', 'Question 7')}</b>
              {[[14, 1], [2, 0], [10, 2], [0, 0]].map(([n, k], o) => (
                <div key={o} class={k === 2 ? 'right' : k === 1 ? 'lure' : ''}>
                  <span>{tr('أبجد', 'ABCD')[o]}</span>
                  <i><u style={{ inlineSize: `${(n / 26) * 100}%` }} /></i>
                  <span>{n}</span>
                </div>
              ))}
            </div>
            <p>{tr('أكثر من نصف الصف وقع في الخيار (أ) نفسه. هناك فكرة تحتاج إعادة شرح.', 'More than half the class fell for the same option, A. One idea needs teaching again.')}</p>
          </div>
        </section>

        <section class="ways3">
          <h2>{tr('ثلاث طرق للتصحيح', 'Three ways to grade')}</h2>
          <div>
            <Way3 icon="camera" title={tr('بالجوال مباشرة', 'Straight from your phone')} text={tr('ضع ورقة، ثم التي بعدها. يلتقطها وحده وتسمع صوتاً عند كل درجة.', 'Put down one sheet, then the next. It captures on its own and chimes for each one.')} />
            <Way3 icon="devices" title={tr('جوالك مع حاسوبك', 'Phone and computer together')} text={tr('امسح رمزاً على شاشة الحاسوب، فتظهر فيه درجات ما تصوّره بالجوال.', 'Scan a code on the computer screen, and whatever you scan with the phone is marked there.')} />
            <Way3 icon="file" title={tr('ملف PDF واحد للصف', 'One PDF for the class')} text={tr('مرّر الأوراق في ماسح المدرسة وارفع الملف، فيُصحَّح كله دفعة واحدة.', 'Run the pile through the school scanner, upload the file, and it is all graded at once.')} />
          </div>
        </section>

        <section class="privacy">
          <Icon name="shield" size={64} />
          <div>
            <h2>{tr('أوراق طلابك تبقى على جهازك', 'Your students’ papers stay on your device')}</h2>
            <p>{tr('التصحيح يجري داخل متصفحك. لا نطلب حساباً، ولا يوجد خادم يحفظ الأسماء أو الصور أو الدرجات. وإذا وصلت جوالك بالحاسوب، تمر البيانات بينهما مشفّرة بمفتاح لا يوجد إلا في الرمز الذي مسحته.', 'Grading happens inside your browser. There is no account, and no server stores names, pictures or marks. If you link your phone to a computer, data passes between them encrypted with a key that exists only in the code you scanned.')}</p>
          </div>
        </section>

        <section class="faq">
          <h2>{tr('أسئلة المعلّمين', 'Questions teachers ask')}</h2>
          {faq().map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </section>

        <section class="last">
          <h2>{tr('جرّبها على ورقة واحدة', 'Try it on a single sheet')}</h2>
          <Button kind="primary" icon="add" onClick={() => void createExam()}>{tr('أنشئ اختباراً', 'Create a test')}</Button>
        </section>
      </main>
      <footer class="foot">
        <p>{tr('لمحة: مشروع مفتوح المصدر.', 'Lamha is open source.')} <a href={REPO}>GitHub</a></p>
        <p>{tr('الأيقونات من مجموعة Solar (CC BY 4.0)، والخط ثمانية.', 'Icons: Solar set (CC BY 4.0). Typeface: Thmanyah.')}</p>
      </footer>
    </>
  );
}

const faq = (): [string, string][] => [
  [tr('هل أحتاج ورقاً أو قلماً خاصاً؟', 'Do I need special paper or pens?'), tr('لا. ورق عادي وطابعة عادية بالأسود، وقلم أزرق أو أسود أو رصاص. المهم أن تظهر الزوايا الأربع للورقة في الصورة.', 'No. Ordinary paper, an ordinary black-and-white printer, and a blue pen, black pen or pencil. The four corners of the sheet just need to be visible in the picture.')],
  [tr('هل يصحّح الأسئلة المقالية؟', 'Does it grade written answers?'), tr('لا يقرأ الخط. تصحّح المقالي بنفسك وتظلّل درجته في خانة المعلّم أسفل الورقة، فتُجمع مع الموضوعي تلقائياً. أو اكتبها في جدول النتائج.', 'It does not read handwriting. You mark the written part, bubble the score in the teacher’s box at the foot of the sheet, and it is added to the rest. Or type it into the results table.')],
  [tr('ماذا لو ظلّل الطالب بعلامة صح أو إكس؟', 'What if a student ticks or crosses instead of filling?'), tr('يتكيّف المحرك مع طريقة كل طالب، فيقرأ أغلب العلامات. وما كان ملتبساً يعرضه عليك بدل أن يخمّن.', 'The engine adapts to each student’s hand and reads most ticks and crosses. Anything unclear is shown to you instead of being guessed.')],
  [tr('أين تُحفظ النتائج؟', 'Where are results kept?'), tr('في متصفح هذا الجهاز. إذا مسحت بيانات المتصفح تُمسح معها، لذلك خذ نسخة احتياطية من صفحة الاختبارات، أو صدّر الدرجات إلى Excel.', 'In this device’s browser. Clearing browser data clears them too, so take a backup from the tests page or export the marks to Excel.')],
  [tr('هل يعمل على الآيفون؟', 'Does it work on iPhone?'), tr('صُمّم ليعمل على سفاري مباشرة. ولفتحه كتطبيق: زر المشاركة، ثم «إضافة إلى الشاشة الرئيسية».', 'It is built to run straight from Safari. To open it like an app: Share, then Add to Home Screen.')],
  [tr('ما مدى دقته؟', 'How accurate is it?'), tr('اختُبر المحرك على آلاف الأوراق المولّدة بالحاسوب، مع ميلان وظل وتجعّد وتشويش، والنتائج وطريقة الاختبار منشورة في صفحة المشروع. ومع ذلك جرّب ورقة من طابعتك قبل أول اختبار رسمي.', 'The engine is tested on thousands of computer-generated sheets with tilt, shadow, curled paper and blur; the results and method are published on the project page. Still, try a sheet from your own printer before your first real test.')],
];

const Way3 = ({ icon, title, text }: { icon: IconName; title: string; text: string }) => (
  <article>
    <Icon name={icon} size={40} />
    <h3>{title}</h3>
    <p>{text}</p>
  </article>
);

function Doubt({ kind, label, verdict }: { kind: 'clear' | 'faint' | 'double' | 'erased'; label: string; verdict: string }) {
  const one = (cls: string, x: number) => (
    <g transform={`translate(${x} 0)`}>
      <circle r="11.5" class="ring" />
      {cls && <path d={SCRIBBLE} class={`ink ${cls}`} />}
    </g>
  );
  return (
    <figure class={kind}>
      <svg viewBox="-30 -15 60 30" aria-hidden="true">
        {one(kind === 'clear' ? 'full' : kind === 'faint' ? 'faint' : 'full', -14.5)}
        {one(kind === 'double' ? 'full' : kind === 'erased' ? 'ghost' : '', 14.5)}
      </svg>
      <figcaption><b>{label}</b><span>{verdict}</span></figcaption>
    </figure>
  );
}

/** Timing marks down the edge, as on a real answer sheet; they track scrolling. */
function Rail() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const f = () => {
      const max = document.documentElement.scrollHeight - innerHeight;
      const p = max > 0 ? scrollY / max : 0;
      const marks = ref.current?.children;
      if (!marks) return;
      const at = Math.round(p * (marks.length - 1));
      for (let i = 0; i < marks.length; i++) marks[i].className = i === at ? 'now' : i < at ? 'past' : '';
    };
    f();
    addEventListener('scroll', f, { passive: true });
    addEventListener('resize', f);
    return () => {
      removeEventListener('scroll', f);
      removeEventListener('resize', f);
    };
  }, []);
  return <div class="rail" ref={ref} aria-hidden="true">{Array.from({ length: 30 }, (_, i) => <i key={i} />)}</div>;
}
