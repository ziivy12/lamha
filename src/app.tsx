import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { keyMissing, keyReady, type Exam } from './core/model';
import { useBatch } from './lib/batch';
import { DEMO_UID, ensureDemo } from './lib/demo';
import { setLang, tr, useLang } from './lib/i18n';
import { joinPair, resumePair } from './lib/pairing';
import { getExam, isUnsaved, resultsOf, useStore } from './lib/store';
import { Button, Empty, Icon, Logo, Toasts, type IconName } from './ui/kit';
import { Analysis } from './views/analysis';
import { Exams } from './views/exams';
import { Key } from './views/key';
import { Landing } from './views/landing';
import { Print } from './views/print';
import { Results } from './views/results';
import { progressText, Scan } from './views/scan';
import { Setup } from './views/setup';

const path = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);

function useRoute() {
  const [p, set] = useState(path);
  useEffect(() => {
    const f = () => {
      set(path());
      scrollTo(0, 0);
    };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  return p;
}

export function App() {
  useLang();
  const route = useRoute();
  const unsaved = useStore(isUnsaved);
  let view;
  switch (route[0]) {
    case undefined:
      view = <Landing />;
      break;
    case 'exam':
      view = <Workspace uid={route[1]} tab={route[2] ?? 'setup'} />;
      break;
    case 'demo':
      view = <Demo />;
      break;
    case 'link':
      view = <Join room={route[1]} secret={route[2]} />;
      break;
    default:
      view = <Exams />;
  }
  return (
    <>
      <Header home={!route.length} />
      {unsaved && route.length > 0 && (
        <p class="unsaved" role="alert">
          {tr('المتصفح لا يحفظ على هذا الجهاز: المساحة ممتلئة أو التصفح خاص. صدّر الدرجات إلى Excel قبل أن تغلق الصفحة.', 'This browser is not saving: storage is full or the window is private. Export the marks to Excel before you close the page.')}
        </p>
      )}
      {view}
      <Toasts />
    </>
  );
}

function Header({ home }: { home: boolean }) {
  const lang = useLang();
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const flip = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('lamha:theme', next);
    setTheme(next);
  };
  // The eye in the logo follows the pointer.
  useEffect(() => {
    if (!matchMedia('(pointer: fine)').matches) return;
    const f = (e: PointerEvent) => {
      const el = document.querySelector<SVGElement>('.top .logo');
      if (!el) return;
      const b = el.getBoundingClientRect();
      const dx = e.clientX - (b.left + b.width / 2);
      const dy = e.clientY - (b.top + b.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const r = Math.min(3.6, d / 40);
      el.style.setProperty('--ex', `${(dx / d) * r}px`);
      el.style.setProperty('--ey', `${(dy / d) * r}px`);
    };
    addEventListener('pointermove', f, { passive: true });
    return () => removeEventListener('pointermove', f);
  }, []);
  return (
    <header class="top">
      <a class="brand" href={home ? '#/' : '#/exams'} aria-label={tr('لمحة', 'Lamha')}><Logo /><span>{tr('لمحة', 'Lamha')}</span></a>
      <nav>
        {home && <Button small kind="quiet" href="#/exams">{tr('اختباراتي', 'My tests')}</Button>}
        <Button small kind="quiet" icon={theme === 'dark' ? 'sun' : 'moon'} aria-label={theme === 'dark' ? tr('المظهر الفاتح', 'Light theme') : tr('المظهر الداكن', 'Dark theme')} onClick={flip} />
        <Button small kind="quiet" lang={lang === 'ar' ? 'en' : 'ar'} onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'عربي'}</Button>
      </nav>
    </header>
  );
}

function Demo() {
  useEffect(() => {
    void ensureDemo().then(() => location.replace(`#/exam/${DEMO_UID}/analysis`));
  }, []);
  return <Wait text={tr('أجهّز الصف التجريبي…', 'Preparing the sample class…')} />;
}

const Wait = ({ text }: { text: string }) => (
  <main class="page wait">
    <span class="spin" />
    <p>{text}</p>
  </main>
);

function Join({ room, secret }: { room?: string; secret?: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!room || !secret) return void (location.hash = '#/exams');
    const t = setTimeout(() => setSlow(true), 7000);
    const stop = joinPair({ room, key: secret }, (e) => {
      // Replace, so that going back does not reopen the link.
      location.replace(`#/exam/${e.uid}/scan`);
    });
    return () => {
      clearTimeout(t);
      stop();
    };
  }, [room, secret]);
  return (
    <main class="page wait">
      <span class="spin" />
      <h1>{tr('أصل جوالك بالحاسوب…', 'Linking your phone…')}</h1>
      {slow && <p>{tr('لم يردّ الحاسوب بعد. تأكد أن صفحة الاختبار مفتوحة عليه وأن الجهازين متصلان بالإنترنت.', 'The computer has not answered yet. Make sure the test is open there and both devices are online.')}</p>}
    </main>
  );
}

type Tab = 'setup' | 'key' | 'print' | 'scan' | 'results' | 'analysis';

function Workspace({ uid, tab }: { uid: string; tab: string }) {
  const exam = useStore(() => getExam(uid));
  const n = useStore(() => resultsOf(uid).length);
  const batch = useBatch(uid);
  useEffect(() => resumePair(uid), [uid]);
  useEffect(() => {
    if (!exam) return;
    document.title = `${exam.title || tr('اختبار', 'Test')} · ${tr('لمحة', 'Lamha')}`;
    document.querySelector('.steps [aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [exam?.title, tab]);
  if (!exam)
    return (
      <main class="page">
        <Empty icon="search" title={tr('هذا الاختبار غير موجود على هذا الجهاز', 'This test is not on this device')}>
          <p>{tr('ربما حُذف، أو أُنشئ على جهاز آخر.', 'It may have been deleted, or made on another device.')}</p>
          <Button kind="primary" href="#/exams">{tr('اختباراتي', 'My tests')}</Button>
        </Empty>
      </main>
    );

  const steps: { id: Tab; icon: IconName; label: string; done: boolean }[] = [
    { id: 'setup', icon: 'settings', label: tr('الإعداد', 'Setup'), done: !!exam.title },
    { id: 'key', icon: 'key', label: tr('المفتاح', 'Key'), done: keyReady(exam) },
    { id: 'print', icon: 'printer', label: tr('الطباعة', 'Print'), done: n > 0 },
    { id: 'scan', icon: 'camera', label: tr('التصحيح', 'Grade'), done: n > 0 && n >= exam.roster.length },
    { id: 'results', icon: 'list', label: tr('النتائج', 'Results'), done: false },
    { id: 'analysis', icon: 'chart', label: tr('التحليل', 'Analysis'), done: false },
  ];
  const now = steps.some((s) => s.id === tab) ? (tab as Tab) : 'setup';
  const View = { setup: Setup, key: Key, print: Print, scan: Scan, results: Results, analysis: Analysis }[now] as (p: { exam: Exam }) => JSX.Element;
  const left = keyMissing(exam, 0);
  return (
    <main class="page">
      <div class="work-head">
        <h1>{exam.title || tr('اختبار جديد', 'New test')}</h1>
        {exam.klass && <span class="tag">{exam.klass}</span>}
        {exam.demo && <span class="tag">{tr('بيانات تجريبية', 'Sample data')}</span>}
      </div>
      <nav class="steps" aria-label={tr('خطوات الاختبار', 'Test steps')}>
        {steps.map((s) => (
          <a key={s.id} href={`#/exam/${uid}/${s.id}`} aria-current={s.id === now ? 'page' : undefined} class={s.done ? 'done' : ''}>
            <Icon name={s.done && s.id !== now ? 'check' : s.icon} size={20} />
            <span>{s.label}</span>
            {s.id === 'key' && left > 0 && left < exam.questions.length && <small>{left}</small>}
            {s.id === 'results' && n > 0 && <small>{n}</small>}
          </a>
        ))}
      </nav>
      {batch?.running && now !== 'scan' && (
        <a class="batch" href={`#/exam/${uid}/scan`}>
          <span>{progressText(batch)}</span>
          <progress value={batch.done} max={batch.total} />
        </a>
      )}
      <View key={now + uid} exam={exam} />
    </main>
  );
}
