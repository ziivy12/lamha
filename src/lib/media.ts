import type { RawImage } from '../worker';

/** Long side for photos: enough detail for a 100-question sheet. */
const MAX = 2600;

const surface = document.createElement('canvas');

export function grab(source: CanvasImageSource, w: number, h: number, max = MAX): RawImage {
  const k = Math.min(1, max / Math.max(w, h));
  surface.width = Math.round(w * k);
  surface.height = Math.round(h * k);
  const ctx = surface.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, surface.width, surface.height);
  const d = ctx.getImageData(0, 0, surface.width, surface.height);
  return { data: d.data as Uint8ClampedArray<ArrayBuffer>, width: d.width, height: d.height };
}

export interface Page {
  label: string;
  image: RawImage;
}

/** Safari before 17 has no `from-image`, but its image elements do turn photos upright. */
async function decode(f: File): Promise<RawImage> {
  try {
    const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
    const image = grab(bmp, bmp.width, bmp.height);
    bmp.close();
    return image;
  } catch {
    const img = new Image();
    img.src = URL.createObjectURL(f);
    try {
      await img.decode();
      return grab(img, img.naturalWidth, img.naturalHeight);
    } finally {
      URL.revokeObjectURL(img.src);
    }
  }
}

const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

/** Yields every image and every PDF page, one at a time to keep memory flat. */
export async function* pages(files: File[], onCount: (n: number) => void): AsyncGenerator<Page | { label: string; error: string }> {
  let total = files.length;
  onCount(total);
  for (const f of files) {
    try {
      if (!isPdf(f)) {
        yield { label: f.name, image: await decode(f) };
        continue;
      }
      // The legacy build also runs on phones a few years old.
      const [pdf, { default: workerUrl }] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]);
      pdf.GlobalWorkerOptions.workerSrc = workerUrl;
      const task = pdf.getDocument({ data: new Uint8Array(await f.arrayBuffer()) });
      const doc = await task.promise;
      total += doc.numPages - 1;
      onCount(total);
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 2200 / Math.max(base.width, base.height) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport, background: '#fff' }).promise;
        const image = grab(canvas, canvas.width, canvas.height);
        canvas.width = canvas.height = 0;
        page.cleanup();
        yield { label: `${f.name} · ${i}`, image };
      }
      await task.destroy();
    } catch (e) {
      yield { label: f.name, error: String(e) };
    }
  }
}

export function download(data: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data);
  a.download = name.replace(/[\\/:*?"<>|]/g, '-');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

export const canShareFiles = () => {
  try {
    return !!navigator.canShare?.({ files: [new File(['x'], 'x.jpg', { type: 'image/jpeg' })] }) && matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
};

/** The phone's share sheet where there is one, a download everywhere else. */
export async function shareOrSave(data: Blob, name: string) {
  const file = new File([data], name.replace(/[\\/:*?"<>|]/g, '-'), { type: data.type });
  if (canShareFiles() && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  download(data, file.name);
}

let audio: AudioContext | null = null;

/** Must first be called from a tap, or browsers keep the sound locked. */
export function unlockSound() {
  audio ??= new AudioContext();
  void audio.resume();
}

export function chime(kind: 'good' | 'check') {
  navigator.vibrate?.(kind === 'good' ? 40 : [40, 60, 40]);
  if (audio?.state !== 'running') return;
  const t = audio.currentTime;
  for (const [i, f] of (kind === 'good' ? [880, 1318.5] : [587.3, 587.3]).entries()) {
    const o = audio.createOscillator();
    const g = audio.createGain();
    const at = t + i * 0.09;
    o.type = 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.16, at + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, at + 0.22);
    o.connect(g).connect(audio.destination);
    o.start(at);
    o.stop(at + 0.24);
  }
}
