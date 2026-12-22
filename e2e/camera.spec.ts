import { closeSync, openSync, writeSync } from 'node:fs';
import { chromium, expect, test } from '@playwright/test';
import { frame, NAMES, open, picks, sampleExam, tmp, watch } from './helpers';

/** A video file Chrome plays in place of the camera. */
function footage(frames: Uint8Array[], width: number, height: number, fps: number): string {
  const file = tmp('camera.y4m');
  const fd = openSync(file, 'w');
  writeSync(fd, `YUV4MPEG2 W${width} H${height} F${fps}:1 Ip A1:1 C420jpeg\n`);
  const chroma = new Uint8Array((width * height) / 2).fill(128);
  for (const f of frames) {
    writeSync(fd, 'FRAME\n');
    writeSync(fd, f);
    writeSync(fd, chroma);
  }
  closeSync(fd);
  return file;
}

test('grades sheets as they pass under the camera', async ({ isMobile }, info) => {
  const e = sampleExam();
  const [w, h] = [1280, 960];
  const desk = new Uint8Array(w * h).fill(96);
  const wrong = [[2], [], [4, 5, 6]];
  const frames: Uint8Array[] = [];
  for (const [i, m] of wrong.entries()) {
    // A hand is never quite still, and no two sheets lie the same way.
    for (let k = 0; k < 6; k++)
      frames.push(frame(e, i + 1, picks(e, m), w, h, { zoom: 0.93, pitch: 7 + k * 0.2, yaw: -4 + i * 3, roll: i * 2 - 1 + k * 0.15 }, i * 10 + k).data);
    for (let k = 0; k < 3; k++) frames.push(desk);
  }
  const file = footage(frames, w, h, 3);

  const browser = await chromium.launch({
    executablePath: process.env.CHROME,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${file}`],
  });
  const { baseURL, viewport, userAgent, hasTouch } = info.project.use;
  const context = await browser.newContext({ baseURL, viewport, userAgent, hasTouch, isMobile, permissions: ['camera'] });
  const page = await context.newPage();
  const errors = watch(page);
  await open(page, [e], `#/exam/${e.uid}/scan`);
  await page.getByRole('button', { name: isMobile ? 'Use the camera' : 'This device’s camera' }).click();
  await expect(page.locator('.scorecard')).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: info.outputPath('live.png') });
  await expect(page.getByRole('heading', { name: '3 of 6' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Stop' }).click();
  for (const [i, m] of wrong.entries()) await expect(page.getByRole('button', { name: NAMES[i] })).toContainText(`${20 - m.length}/20`);
  expect(errors).toEqual([]);
  await browser.close();
});
