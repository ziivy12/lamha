import { expect, test } from '@playwright/test';
import { watch } from './helpers';

const VIEWS = ['', '#/exams', ...['setup', 'key', 'print', 'scan', 'results', 'analysis'].map((v) => `#/exam/demo/${v}`)];

for (const lang of ['ar', 'en'] as const)
  test(`every page fits the screen (${lang})`, async ({ page }) => {
    const errors = watch(page);
    await page.addInitScript((l) => localStorage.setItem('lamha:lang', l), lang);
    await page.goto('./#/demo');
    await expect(page).toHaveURL(/exam\/demo\/analysis/, { timeout: 30_000 });
    for (const v of VIEWS) {
      await page.goto(`./${v}`);
      await expect(page.locator('h1, h2').first()).toBeVisible();
      const spill = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(spill, v).toBeLessThanOrEqual(0);
    }
    await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    expect(errors).toEqual([]);
  });
