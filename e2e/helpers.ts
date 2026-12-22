import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { layoutFor } from '../src/core/layout';
import { newExam, specOf, type Exam } from '../src/core/model';
import { fillBubble, photograph, rasterize, seeded, viewCorners, type View } from '../src/core/simulate';
import { sheetOps } from '../src/core/sheet';

export const tmp = (name: string) => join(mkdtempSync(join(tmpdir(), 'lamha-')), name);

export const NAMES = ['Ada Lovelace', 'Alan Turing', 'Grace Hopper', 'Edsger Dijkstra', 'Barbara Liskov', 'Donald Knuth'];

export function sampleExam(p: Partial<Exam> = {}): Exam {
  const n = p.questions?.length ?? 20;
  return newExam({
    uid: 'e2e-exam',
    code: 0x51ab3c,
    title: 'Motion quiz',
    klass: '5/1',
    lang: 'en',
    questions: Array.from({ length: n }, () => ({ options: 4, weight: 1 })),
    keys: [Array.from({ length: n }, (_, q) => 1 << (q % 4))],
    roster: NAMES.map((name, i) => ({ n: i + 1, name })),
    ...p,
  });
}

/** Collects anything the page complains about. */
export function watch(page: Page): string[] {
  const seen: string[] = [];
  page.on('pageerror', (e) => seen.push(`error: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && seen.push(`console: ${m.text()}`));
  return seen;
}

/** Opens the app in English with the given tests already in it. */
export async function open(page: Page, exams: Exam[] = [], hash = '#/exams') {
  await page.addInitScript(() => localStorage.setItem('lamha:lang', 'en'));
  await page.goto('./#/exams');
  await expect(page.getByRole('heading', { name: 'My tests' })).toBeVisible();
  if (exams.length) {
    const file = tmp('backup.json');
    writeFileSync(file, JSON.stringify({ app: 'lamha', version: 1, at: Date.now(), exams, results: [] }));
    await page.locator('input[type=file]').setInputFiles(file);
    await expect(page.getByRole('heading', { name: exams[0].title })).toBeVisible();
  }
  if (hash !== '#/exams') await page.goto(`./${hash}`);
}

/** Which bubbles a student with `wrong` mistakes fills in. */
export const picks = (e: Exam, wrong: number[], version = 0) =>
  e.questions.map((q, i) => {
    const right = Math.log2(e.keys[version][i]);
    return wrong.includes(i) ? (right + 1) % q.options : right;
  });

/** A filled sheet as a camera frame. */
export function frame(e: Exam, student: number, answers: number[], width: number, height: number, view: View, seed = 1) {
  const rand = seeded(seed);
  const { layout, ops } = sheetOps(e, { student: e.roster[student - 1] ?? null });
  const s = 5;
  const page = rasterize(layout, ops, s);
  answers.forEach((o, q) => o >= 0 && fillBubble(page, s, layout.bubbles[q][o], layout.bubbleR, 'scribble', rand));
  return photograph(page, layout, { width, height, corners: viewCorners(layout, width, height, view), curl: 1.2, shadow: 0.25, falloff: 0.2, blur: 0.7, noise: 4 }, rand);
}

export const layoutOf = (e: Exam) => layoutFor(specOf(e))!;
