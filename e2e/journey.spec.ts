import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { readXlsx } from '../src/core/xlsx';
import { layoutOf, NAMES, open, picks, sampleExam, tmp, watch } from './helpers';
import type { Exam } from '../src/core/model';

/** Photographs each page the app sends to the printer. */
async function printed(page: Page): Promise<Buffer[]> {
  await page.evaluate(() => (window.print = () => {}));
  await page.getByRole('button', { name: 'Print or save as PDF' }).click();
  await expect(page.locator('#print .pp').first()).toBeAttached();
  await page.emulateMedia({ media: 'print' });
  await page.setViewportSize({ width: 794, height: 1123 });
  const shots: Buffer[] = [];
  for (const p of await page.locator('#print .pp').all()) shots.push(await p.screenshot());
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));
  await expect(page.locator('#print .pp')).toHaveCount(0);
  return shots;
}

interface Fill {
  answers: number[];
  /** Sheet millimetres to page millimetres. */
  at?: (x: number, y: number) => [number, number];
}

/** Colours in bubbles on a printed page, the way a pen would. */
async function pen(page: Page, e: Exam, sheet: Buffer, fills: Fill[]): Promise<Buffer> {
  const l = layoutOf(e);
  const dots = fills.flatMap(({ answers, at = (x, y) => [x, y] }) =>
    answers.flatMap((o, q) => (o < 0 ? [] : [at(l.bubbles[q][o].x, l.bubbles[q][o].y)])),
  );
  const out = await page.evaluate(
    async ({ src, dots, r }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = document.createElement('canvas');
      [c.width, c.height] = [img.width, img.height];
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const k = img.width / 210;
      g.fillStyle = '#26337a';
      for (const [x, y] of dots) {
        g.beginPath();
        g.arc(x * k, y * k, r * k * 0.92, 0, 7);
        g.fill();
      }
      return c.toDataURL('image/png');
    },
    { src: `data:image/png;base64,${sheet.toString('base64')}`, dots, r: l.bubbleR },
  );
  return Buffer.from(out.split(',')[1], 'base64');
}

/** What the school's scanner would produce: one PDF with a page per sheet. */
async function asPdf(page: Page, sheets: Buffer[]): Promise<string> {
  const p = await page.context().newPage();
  await p.setContent(
    `<style>@page{size:A4;margin:0}body{margin:0}img{display:block;width:210mm;height:296.8mm;break-after:page}</style>` +
      sheets.map((b) => `<img src="data:image/png;base64,${b.toString('base64')}">`).join(''),
  );
  const file = tmp('class.pdf');
  writeFileSync(file, await p.pdf({ preferCSSPageSize: true, printBackground: true }));
  await p.close();
  return file;
}

test('a test from first click to Excel', async ({ page }) => {
  const errors = watch(page);
  await open(page);
  await page.getByRole('button', { name: 'New test' }).click();
  await page.getByLabel('Title').fill('Unit 3 test');
  await page.getByLabel('Class', { exact: true }).fill('5/1');
  await page.getByLabel('Student names, one per line').fill(NAMES.join('\n'));
  await page.getByRole('link', { name: 'Next: answer key' }).click();
  await page.getByLabel('Type the answers in a row').fill('ABCDABCDABCDABCDABCD');
  await expect(page.getByRole('heading', { name: 'The key is complete' })).toBeVisible();
  await page.getByRole('link', { name: 'Next: print' }).click();

  const sheets = await printed(page);
  expect(sheets).toHaveLength(NAMES.length);

  const e = sampleExam();
  const mistakes = [[], [0], [3, 7], [1, 2, 3, 4], [], [9, 10, 11, 12, 13, 14]];
  const filled = [];
  for (const [i, s] of sheets.entries()) filled.push(await pen(page, e, s, [{ answers: picks(e, mistakes[i]) }]));
  const pdf = await asPdf(page, filled);

  await page.getByRole('link', { name: 'Next: grade' }).click();
  await page.locator('.scan-main > input[type=file]').setInputFiles(pdf);
  // Going to the results halfway must not lose the rest of the pile.
  await expect(page.getByRole('heading', { name: /Grading \d of 6/ })).toBeVisible();
  await page.getByRole('link', { name: /^Results/ }).click();
  await expect(page.getByText('Graded 6 sheets').first()).toBeVisible({ timeout: 60_000 });
  for (const [i, name] of NAMES.entries())
    await expect(page.getByRole('row', { name })).toContainText(`${20 - mistakes[i].length}/20`);

  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel' }).click()]);
  const rows = readXlsx(new Uint8Array(readFileSync(await file.path())))[0].rows;
  for (const [i, name] of NAMES.entries()) {
    const row = rows.find((r) => r.includes(name));
    expect(row, name).toBeTruthy();
    expect(row!.map(String)).toContain(String(20 - mistakes[i].length));
  }

  // The mark survives a reload.
  await page.reload();
  await expect(page.getByRole('row', { name: NAMES[5] })).toContainText('14/20');
  expect(errors).toEqual([]);
});

test('two half-page sheets on one A4', async ({ page }) => {
  const errors = watch(page);
  const e = sampleExam({ paper: 'a5' });
  await open(page, [e], `#/exam/${e.uid}/print`);
  const sheets = await printed(page);
  expect(sheets).toHaveLength(3);
  // Each half lies on its side: its left edge is the top of the page.
  const upper = (x: number, y: number): [number, number] => [210 - y, x];
  const lower = (x: number, y: number): [number, number] => [210 - y, x + 148.5];
  const file = tmp('half.png');
  writeFileSync(file, await pen(page, e, sheets[0], [{ answers: picks(e, [5]), at: upper }, { answers: picks(e, [1, 2, 3]), at: lower }]));
  await page.goto(`./#/exam/${e.uid}/scan`);
  await page.locator('.scan-main > input[type=file]').setInputFiles(file);
  await expect(page.getByRole('heading', { name: '2 of 6' })).toBeVisible();
  await expect(page.getByText('Graded 2 sheets')).toBeVisible();
  await expect(page.getByRole('button', { name: NAMES[0] })).toContainText('19/20');
  await expect(page.getByRole('button', { name: NAMES[1] })).toContainText('17/20');
  expect(errors).toEqual([]);
});

test('doubtful marks wait for the teacher', async ({ page }) => {
  const errors = watch(page);
  const e = sampleExam();
  await open(page, [e], `#/exam/${e.uid}/print`);
  const [sheet] = await printed(page);
  const one = await pen(page, e, sheet, [{ answers: picks(e, []) }]);
  // A second bubble on question 1.
  const two = await pen(page, e, one, [{ answers: picks(e, []).map((o, q) => (q === 0 ? (o + 2) % 4 : -1)) }]);
  const file = tmp('double.png');
  writeFileSync(file, two);
  await page.goto(`./#/exam/${e.uid}/scan`);
  await page.locator('.scan-main > input[type=file]').setInputFiles(file);
  await expect(page.getByRole('button', { name: NAMES[0] })).toContainText('19/20');
  await page.getByRole('link', { name: 'All results' }).click();
  await page.getByRole('button', { name: /need your eyes|needs your eyes/ }).click();
  await page.locator('dialog .opts .bubble').first().click();
  await expect(page.locator('dialog .opts')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('row', { name: NAMES[0] })).toContainText('20/20');
  expect(errors).toEqual([]);
});

test('works with no connection after the first visit', async ({ page, context }) => {
  await open(page, [sampleExam()]);
  await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active?.state === 'activated');
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Motion quiz' })).toBeVisible();
  await page.getByRole('link', { name: /Motion quiz/ }).click();
  await expect(page.getByRole('heading', { name: '0 sheets' }).or(page.getByRole('heading', { name: '0 of 6' }))).toBeVisible();
});
