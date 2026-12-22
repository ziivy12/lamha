import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { frame, NAMES, open, picks, sampleExam, tmp, watch } from './helpers';

// Goes through the real relay, so it needs the internet and is not run in CI.
test.skip(!!process.env.CI, 'needs the live relay');

test('phone grades, computer receives', async ({ browser, baseURL }) => {
  const e = sampleExam();
  const computer = await (await browser.newContext({ baseURL })).newPage();
  const errors = watch(computer);
  await open(computer, [e], `#/exam/${e.uid}/scan`);
  await computer.getByRole('button', { name: 'Grade with your phone' }).click();
  await expect(computer.locator('.qr')).toBeVisible();
  const link = await computer.evaluate((uid) => {
    const l = JSON.parse(localStorage.getItem(`lamha:link:${uid}`)!);
    return `#/link/${l.room}/${l.key}`;
  }, e.uid);

  const phone = await (await browser.newContext({ baseURL })).newPage();
  errors.push(...watch(phone));
  await phone.addInitScript(() => localStorage.setItem('lamha:lang', 'en'));
  await phone.goto(`./${link}`);
  await expect(phone.getByRole('heading', { name: 'Motion quiz' })).toBeVisible({ timeout: 30_000 });
  await expect(computer.getByText('Your phone is linked')).toBeVisible();

  const photo = async (student: number, wrong: number[]) => {
    const g = frame(e, student, picks(e, wrong), 1200, 1600, { zoom: 0.92, pitch: 6, yaw: 3, roll: 1 }, student);
    const url = await phone.evaluate(
      ({ data, w, h }) => {
        const raw = atob(data);
        const c = document.createElement('canvas');
        [c.width, c.height] = [w, h];
        const img = new ImageData(w, h);
        for (let i = 0; i < raw.length; i++) img.data.set([raw.charCodeAt(i), raw.charCodeAt(i), raw.charCodeAt(i), 255], i * 4);
        c.getContext('2d')!.putImageData(img, 0, 0);
        return c.toDataURL('image/jpeg', 0.85);
      },
      { data: Buffer.from(g.data).toString('base64'), w: g.width, h: g.height },
    );
    const file = tmp(`photo-${student}.jpg`);
    writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
    await phone.locator('.scan-main > input[type=file]').setInputFiles(file);
  };

  await photo(1, [0, 1]);
  await photo(2, []);
  await computer.keyboard.press('Escape');
  await expect(computer.getByRole('button', { name: NAMES[0] })).toContainText('18/20', { timeout: 30_000 });
  await expect(computer.getByRole('button', { name: NAMES[1] })).toContainText('20/20', { timeout: 30_000 });

  // A sheet scanned with no connection arrives once it is back.
  await phone.context().setOffline(true);
  await photo(3, [4]);
  await expect(phone.getByRole('button', { name: NAMES[2] })).toContainText('19/20');
  await phone.context().setOffline(false);
  await expect(computer.getByRole('button', { name: NAMES[2] })).toContainText('19/20', { timeout: 60_000 });

  // Deleting on the phone deletes the copy too.
  await phone.getByRole('button', { name: NAMES[1] }).click();
  await phone.getByRole('button', { name: 'Delete this result' }).click();
  await phone.getByRole('button', { name: 'Tap again to delete' }).click();
  await expect(computer.getByRole('button', { name: NAMES[1] })).toHaveCount(0, { timeout: 30_000 });
  expect(errors).toEqual([]);
});
