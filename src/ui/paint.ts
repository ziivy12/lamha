import type { Op, TextOp } from '../core/sheet';

/** Turns sheet drawing operations into SVG (print) or canvas pixels (demo). */

const FAMILY = 'Thmanyah Sans';
const measurer = document.createElement('canvas').getContext('2d')!;
const PX = 100;

/** Font size and baseline that honour `max` width and centre the glyphs. */
function fit(o: TextOp): { size: number; y: number } {
  measurer.font = `${o.weight} ${PX}px "${FAMILY}"`;
  measurer.direction = o.rtl ? 'rtl' : 'ltr';
  const m = measurer.measureText(o.t);
  let size = o.size;
  const w = (m.width / PX) * size;
  if (o.max && w > o.max) size *= o.max / w;
  const drop = o.optical ? (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 / PX : 0.33;
  return { size, y: o.y + drop * size };
}

const f = (n: number) => +n.toFixed(3);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function opsToSvg(ops: Op[], width: number, height: number): string {
  const body = ops.map((o) => {
    switch (o.k) {
      case 'disc':
        return `<circle cx="${f(o.x)}" cy="${f(o.y)}" r="${f(o.r)}" fill="${o.c}"/>`;
      case 'ring':
        return `<circle cx="${f(o.x)}" cy="${f(o.y)}" r="${f(o.r)}" fill="none" stroke="${o.c}" stroke-width="${f(o.w)}"/>`;
      case 'rect':
        return `<rect x="${f(o.x)}" y="${f(o.y)}" width="${f(o.w)}" height="${f(o.h)}" fill="${o.c}"/>`;
      case 'box':
        return `<rect x="${f(o.x)}" y="${f(o.y)}" width="${f(o.w)}" height="${f(o.h)}" rx="${o.r}" fill="none" stroke="${o.c}" stroke-width="${o.s}"/>`;
      case 'line':
        return `<path d="M${f(o.x1)} ${f(o.y1)}L${f(o.x2)} ${f(o.y2)}" stroke="${o.c}" stroke-width="${o.w}" stroke-linecap="round"/>`;
      case 'text': {
        const { size, y } = fit(o);
        const anchor = o.align === 'center' ? 'middle' : (o.align === 'right') === o.rtl ? 'start' : 'end';
        return `<text x="${f(o.x)}" y="${f(y)}" font-size="${f(size)}" font-weight="${o.weight}" fill="${o.c}" text-anchor="${anchor}" direction="${o.rtl ? 'rtl' : 'ltr'}">${esc(o.t)}</text>`;
      }
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" font-family="'${FAMILY}', sans-serif">${body.join('')}</svg>`;
}

/** Paints in millimetre units; the caller sets the context's scale. */
export function paintOps(ctx: CanvasRenderingContext2D, ops: Op[]) {
  for (const o of ops) {
    ctx.fillStyle = ctx.strokeStyle = o.c;
    ctx.lineCap = 'round';
    switch (o.k) {
      case 'disc':
      case 'ring':
        ctx.beginPath();
        ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
        if (o.k === 'disc') ctx.fill();
        else {
          ctx.lineWidth = o.w;
          ctx.stroke();
        }
        break;
      case 'rect':
        ctx.fillRect(o.x, o.y, o.w, o.h);
        break;
      case 'box':
        ctx.lineWidth = o.s;
        ctx.beginPath();
        ctx.roundRect(o.x, o.y, o.w, o.h, o.r);
        ctx.stroke();
        break;
      case 'line':
        ctx.lineWidth = o.w;
        ctx.beginPath();
        ctx.moveTo(o.x1, o.y1);
        ctx.lineTo(o.x2, o.y2);
        ctx.stroke();
        break;
      case 'text': {
        const { size, y } = fit(o);
        ctx.font = `${o.weight} ${size}px "${FAMILY}"`;
        ctx.direction = o.rtl ? 'rtl' : 'ltr';
        ctx.textAlign = o.align;
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(o.t, o.x, y);
      }
    }
  }
}

/** Sheets are measured with the real font, so it has to be there first. */
export const fontsReady = () =>
  Promise.all([500, 700, 900].map((w) => document.fonts.load(`${w} 20px "${FAMILY}"`, 'أبجد ABC 123'))).catch(() => []);
