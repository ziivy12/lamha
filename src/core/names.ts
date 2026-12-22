import { MAX_STUDENTS } from './code';
import { readXlsx } from './xlsx';

/** Finds the student names inside whatever a teacher pastes or uploads. */

const HEADER = /^(ال)?[اإأآ]?سم|^الطالب|^الطلاب|student|^name|full name|^names$/i;
const NOT_NAME = /مدرسة|الصف|الشعبة|المعلم|المادة|العام الدراسي|المجموع|المتوسط|المعدل|الدرجة|النسبة|سلطنة|وزارة|المديرية|كشف|سجل|school|class|teacher|total|average|grade|subject/i;

const tidy = (s: string) =>
  s
    // Tatweel and invisible direction marks copied from other programs.
    .replace(/[ـ​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Two or more words, all letters. */
const looksLikeName = (s: string) => {
  const t = tidy(s);
  if (t.length < 5 || t.length > 70 || NOT_NAME.test(t) || /\d|[٠-٩]|[:/\\|=+%@]/.test(t)) return false;
  return t.split(' ').filter((w) => /^\p{L}[\p{L}\p{M}'’.-]*$/u.test(w)).length >= 2;
};

export function namesFromRows(rows: string[][]): string[] {
  const width = Math.max(0, ...rows.map((r) => r.length));
  let best: string[] = [];
  for (let c = 0; c < width; c++) {
    const col = rows.map((r) => tidy(r[c] ?? ''));
    const head = col.findIndex((v) => HEADER.test(v) && v.length < 30);
    const below = head >= 0 ? col.slice(head + 1) : col;
    // Under a clear heading a single-word name is accepted too.
    const names = below.filter((v) => looksLikeName(v) || (head >= 0 && /^\p{L}{3,}$/u.test(v) && !NOT_NAME.test(v)));
    if (names.length > best.length || (names.length === best.length && head >= 0 && names.join('').length > best.join('').length)) best = names;
  }
  return best.slice(0, MAX_STUDENTS);
}

export function namesFromText(text: string): string[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.some((l) => l.includes('\t'))) return namesFromRows(lines.map((l) => l.split('\t')));
  if (lines.length > 1 && lines.filter((l) => /[,;،]/.test(l)).length > lines.length / 2) {
    const rows = lines.map((l) => l.split(/[,;،]/).map((c) => c.replace(/^"|"$/g, '')));
    const found = namesFromRows(rows);
    if (found.length > lines.length / 2) return found;
  }
  // One name per line, possibly numbered. The teacher typed it, so keep every line.
  return lines
    .map((l) => tidy(l.replace(/^[\s\d٠-٩]+[.)\-–ـ:]*\s*/, '')))
    .filter((l) => l && !(HEADER.test(l) && l.split(' ').length <= 2))
    .slice(0, MAX_STUDENTS);
}

export async function namesFromFile(file: File): Promise<string[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const lists = readXlsx(bytes).map((s) => namesFromRows(s.rows));
    return lists.sort((a, b) => b.length - a.length)[0] ?? [];
  }
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('xls');
  let text = new TextDecoder('utf-8').decode(bytes);
  // Excel on Arabic Windows still saves CSV in the old code page.
  if (text.includes('�')) text = new TextDecoder('windows-1256').decode(bytes);
  return namesFromText(text);
}
