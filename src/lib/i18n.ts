import { useEffect, useState } from 'preact/hooks';
import type { Lang } from '../core/model';

const KEY = 'lamha:lang';
const listeners = new Set<() => void>();

let lang: Lang = (() => {
  const saved = localStorage.getItem(KEY);
  if (saved === 'ar' || saved === 'en') return saved;
  // Arabic is the default; only a browser set to English and no Arabic switches.
  return navigator.languages.some((l) => l.startsWith('ar')) || !navigator.language.startsWith('en') ? 'ar' : 'en';
})();

function apply() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}
apply();

export const getLang = () => lang;
export const isAr = () => lang === 'ar';

export function setLang(l: Lang) {
  lang = l;
  localStorage.setItem(KEY, l);
  apply();
  listeners.forEach((f) => f());
}

export function useLang() {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  return lang;
}

/** Both languages sit side by side at the place they are used. */
export const tr = (ar: string, en: string) => (lang === 'ar' ? ar : en);

/** Arabic needs four forms: 1, 2, 3–10 and the rest. `#` becomes the number. */
export function count(n: number, ar: [one: string, two: string, few: string, many: string], en: [one: string, many: string]): string {
  if (lang === 'en') return (n === 1 ? en[0] : en[1]).replace('#', String(n));
  const r = n % 100;
  const form = n === 1 ? 0 : n === 2 ? 1 : r >= 3 && r <= 10 ? 2 : 3;
  return ar[form].replace('#', String(n));
}

export const students = (n: number) => count(n, ['طالب واحد', 'طالبان', '# طلاب', '# طالباً'], ['# student', '# students']);
export const sheets = (n: number) => count(n, ['ورقة واحدة', 'ورقتان', '# أوراق', '# ورقة'], ['# sheet', '# sheets']);
export const questionsN = (n: number) => count(n, ['سؤال واحد', 'سؤالان', '# أسئلة', '# سؤالاً'], ['# question', '# questions']);
export const marksN = (n: number) => count(n, ['درجة واحدة', 'درجتان', '# درجات', '# درجة'], ['# mark', '# marks']);

export const num = (n: number, digits = 1) => String(Math.round(n * 10 ** digits) / 10 ** digits);
export const pct = (n: number) => `${Math.round(n)}%`;
/** A bare date is a day on the calendar here, not midnight in Greenwich. */
export const day = (at: number | string) =>
  new Date(typeof at === 'string' && at.length === 10 ? `${at}T00:00` : at).toLocaleDateString(lang === 'ar' ? 'ar-OM-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
