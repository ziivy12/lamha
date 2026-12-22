import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

/** Just enough .xlsx to write a tidy report and to read a class list. */

export type Tone = 'plain' | 'head' | 'good' | 'bad' | 'warn' | 'strong' | 'title';
export type Cell = string | number | null | { v: string | number | null; tone?: Tone; format?: 'percent' | 'decimal' };

export interface Sheet {
  name: string;
  rows: Cell[][];
  widths?: number[];
  rtl?: boolean;
  /** Rows kept in view while scrolling. */
  freeze?: number;
}

const TONES: Tone[] = ['plain', 'head', 'good', 'bad', 'warn', 'strong', 'title'];
const FORMATS = ['', 'percent', 'decimal'] as const;

// Control characters are not allowed in XML at all, so they are dropped.
const esc = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

const STYLES = (() => {
  const fonts = ['', '<b/><color rgb="FFFFFFFF"/>', '<color rgb="FF0A6B44"/>', '<color rgb="FFB3202C"/>', '<color rgb="FF8A5200"/>', '<b/>', '<b/>']
    .map((f, i) => `<font>${f}<sz val="${TONES[i] === 'title' ? 15 : 11}"/><name val="Calibri"/></font>`)
    .join('');
  const fills = ['', '', 'FF2136D4', 'FFE3F5EC', 'FFFCE6E8', 'FFFFF1D6']
    .map((c, i) => (i < 2 ? `<fill><patternFill patternType="${i ? 'gray125' : 'none'}"/></fill>` : `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/></patternFill></fill>`))
    .join('');
  const fillOf = [0, 2, 3, 4, 5, 0, 0];
  const num = [0, 9, 165];
  const xfs = TONES.flatMap((t, i) =>
    FORMATS.map((_, f) => {
      const center = t === 'plain' || t === 'strong' || t === 'title' ? '' : ' horizontal="center"';
      return `<xf numFmtId="${num[f]}" fontId="${i}" fillId="${fillOf[i]}" borderId="${t === 'title' ? 0 : 1}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"${center}/></xf>`;
    }),
  );
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="165" formatCode="0.##"/></numFmts><fonts count="${TONES.length}">${fonts}</fonts><fills count="6">${fills}</fills><borders count="2"><border/><border><left/><right/><top/><bottom style="thin"><color rgb="FFDCDFEA"/></bottom></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
})();

function sheetXml(s: Sheet): string {
  const rows = s.rows.map((row, r) => {
    const cells = row.map((c, i) => {
      const { v, tone = 'plain', format = '' } = c !== null && typeof c === 'object' ? c : { v: c };
      const at = `r="${colName(i)}${r + 1}" s="${TONES.indexOf(tone) * FORMATS.length + FORMATS.indexOf(format as (typeof FORMATS)[number])}"`;
      if (v === null || v === '') return `<c ${at}/>`;
      return typeof v === 'number' ? `<c ${at}><v>${v}</v></c>` : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    });
    return `<row r="${r + 1}" ht="21" customHeight="1">${cells.join('')}</row>`;
  });
  const pane = s.freeze ? `<pane ySplit="${s.freeze}" topLeftCell="A${s.freeze + 1}" activePane="bottomLeft" state="frozen"/>` : '';
  const cols = s.widths?.length ? `<cols>${s.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"${s.rtl ? ' rightToLeft="1"' : ''}>${pane}</sheetView></sheetViews>${cols}<sheetData>${rows.join('')}</sheetData></worksheet>`;
}

export function writeXlsx(sheets: Sheet[]): Uint8Array<ArrayBuffer> {
  const used = new Set<string>();
  const names = sheets.map((s, i) => {
    let n = s.name.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 28) || `Sheet${i + 1}`;
    while (used.has(n.toLowerCase())) n = `${n.slice(0, 26)} ${i + 1}`;
    used.add(n.toLowerCase());
    return n;
  });
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006';
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const files: Record<string, string> = {
    '[Content_Types].xml': `${xml}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${xml}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${xml}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${xml}<Relationships xmlns="${pkg}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': STYLES,
  };
  sheets.forEach((s, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(s)));
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))) as Uint8Array<ArrayBuffer>;
}

/* ---------- reading ---------- */

const unesc = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/** Joins the text runs of one cell, skipping phonetic hints. */
const runs = (xml: string) =>
  unesc([...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));

const colIndex = (ref: string) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** Every worksheet as rows of plain text. */
export function readXlsx(file: Uint8Array): { name: string; rows: string[][] }[] {
  const zip = unzipSync(file, { filter: (f) => /^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/|worksheets\/[^/]+\.xml)/.test(f.name) });
  const get = (n: string) => (zip[n] ? strFromU8(zip[n]) : '');
  const shared = [...get('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => runs(m[1] ?? ''));
  const rels = new Map(
    [...get('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\s[^>]*>/g)].map((m) => [
      /\bId="([^"]+)"/.exec(m[0])?.[1] ?? '',
      (/\bTarget="([^"]+)"/.exec(m[0])?.[1] ?? '').replace(/^\/?(xl\/)?/, 'xl/'),
    ]),
  );
  return [...get('xl/workbook.xml').matchAll(/<sheet\s[^>]*>/g)].map((m) => {
    const path = rels.get(/r:id="([^"]+)"/.exec(m[0])?.[1] ?? '') ?? '';
    const rows: string[][] = [];
    for (const r of get(path).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const at = Number(/\br="(\d+)"/.exec(r[1])?.[1] ?? rows.length + 1) - 1;
      if (at > 5000) break;
      while (rows.length < at) rows.push([]);
      const row: string[] = [];
      for (const c of (r[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /\br="([A-Z]+\d+)"/.exec(c[1])?.[1];
        const i = ref ? colIndex(ref) : row.length;
        const type = /\bt="(\w+)"/.exec(c[1])?.[1];
        const raw = /<v>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1] ?? '';
        while (row.length < i) row.push('');
        row[i] = type === 's' ? (shared[+raw] ?? '') : type === 'inlineStr' ? runs(c[2] ?? '') : unesc(raw);
      }
      rows[at] = row;
    }
    return { name: unesc(/\bname="([^"]*)"/.exec(m[0])?.[1] ?? ''), rows };
  });
}
