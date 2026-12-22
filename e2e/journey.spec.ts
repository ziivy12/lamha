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
  for (const p of await page.locator('#print .pp').all()) shots.push(await p.screenshot({ type: 'jpeg', quality: 95 }));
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
      return c.toDataURL('image/jpeg', 0.92);
    },
    { src: `data:image/jpeg;base64,${sheet.toString('base64')}`, dots, r: l.bubbleR },
  );
  return Buffer.from(out.split(',')[1], 'base64');
}

/** What the school's scanner would produce: one PDF with a JPEG per page. */
function asPdf(sheets: Buffer[]): string {
  const objects: Buffer[] = [];
  const add = (head: string, body?: Buffer) => objects.push(Buffer.concat([Buffer.from(head), ...(body ? [Buffer.from('\nstream\n'), body, Buffer.from('\nendstream')] : [])]));
  add('<</Type/Catalog/Pages 2 0 R>>');
  add(`<</Type/Pages/Count ${sheets.length}/Kids[${sheets.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`);
  sheets.forEach((jpg, i) => {
    // The frame header holds the size of the picture.
    const at = jpg.indexOf(Buffer.from([0xff, 0xc0]));
    const [h, w] = [jpg.readUInt16BE(at + 5), jpg.readUInt16BE(at + 7)];
    const id = 3 + i * 3;
    add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</I ${id + 2} 0 R>>>>/Contents ${id + 1} 0 R>>`);
    const draw = Buffer.from('q 595 0 0 842 0 0 cm /I Do Q');
    add(`<</Length ${draw.length}>>`, draw);
    add(`<</Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>`, jpg);
  });
  const parts = [Buffer.from('%PDF-1.4\n')];
  let size = parts[0].length;
  const table = objects.map((o, i) => {
    const whole = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]);
    parts.push(whole);
    size += whole.length;
    return `${String(size - whole.length).padStart(10, '0')} 00000 n \n`;
  });
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table.join('')}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${size}\n%%EOF\n`));
  const file = tmp('class.pdf');
  writeFileSync(file, Buffer.concat(parts));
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
  const pdf = asPdf(filled);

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
  const file = tmp('half.jpg');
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
  const file = tmp('double.jpg');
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

test('a full disk costs the picture, not the mark', async ({ page }) => {
  const e = sampleExam();
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...a: Parameters<typeof put>) {
      if (this.name === 'images') throw new DOMException('Full', 'QuotaExceededError');
      return put.apply(this, a);
    };
  });
  await open(page, [e], `#/exam/${e.uid}/print`);
  const [first, second] = await printed(page);
  const files = [first, second].map((_, i) => tmp(`${i}.jpg`));
  writeFileSync(files[0], await pen(page, e, first, [{ answers: picks(e, [5]) }]));
  writeFileSync(files[1], await pen(page, e, second, [{ answers: picks(e, []) }]));
  await page.goto(`./#/exam/${e.uid}/scan`);
  await page.locator('.scan-main > input[type=file]').setInputFiles(files);
  await expect(page.getByText('Graded 2 sheets')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('not saving');
  await page.goto(`./#/exam/${e.uid}/results`);
  await page.reload();
  await expect(page.getByRole('row', { name: NAMES[0] })).toContainText('19/20');
  await expect(page.getByRole('row', { name: NAMES[1] })).toContainText('20/20');
});

test('still grades when the browser refuses to store anything', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('Blocked', 'SecurityError');
    };
  });
  const e = sampleExam();
  await open(page, [e], `#/exam/${e.uid}/print`);
  await expect(page.getByRole('alert')).toContainText('not saving');
  const [sheet] = await printed(page);
  const file = tmp('one.jpg');
  writeFileSync(file, await pen(page, e, sheet, [{ answers: picks(e, [5]) }]));
  await page.goto(`./#/exam/${e.uid}/scan`);
  await page.locator('.scan-main > input[type=file]').setInputFiles(file);
  await expect(page.getByRole('button', { name: NAMES[0] })).toContainText('19/20');
});
