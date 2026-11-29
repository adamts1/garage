// The garage's expenses for a period, as an .xlsx for the accountant.
//
// WHY THIS FILE IS OURS AND NOT THE PROVIDER'S
//
// Expenses are kept in this app, not in iCount: the sync to iCount was turned
// off on 2026-11-12 and the garage's expenses live only in supplier_expenses.
// So the provider's movein.dat cannot carry them, and the export now orders it
// with export_expenses=false so that it carries none at all — not even the ones
// synced before 2026-11-12. Every expense reaches the accountant through this
// file and only through it: never twice, never half in one place and half in
// the other.
//
// Pure on purpose: no imports, the zip is injected. That way the same code runs
// in the Edge Function (Deno, fflate from esm.sh) and in the web's vitest suite
// (fflate from node_modules), and the test checks the exact bytes that ship.
//
// Two sheets, right to left:
//   הוצאות       one row per expense, then a bold total row
//   לפי קטגוריה  the same money summed per category, then a total row

export interface ExpenseRow {
  expense_date: string;            // YYYY-MM-DD
  supplier_name: string | null;
  supplier_tax_id: string | null;
  reference: string | null;
  category: string | null;
  description: string | null;
  lines: unknown;                  // jsonb: [{ desc, qty, unit_price }]
  subtotal: number | string;
  vat: number | string;
  total: number | string;
  paid: boolean;
  cheque_number: string | null;
  cheque_date: string | null;
}

export type Zip = (files: Record<string, Uint8Array>) => Uint8Array;

/** The name the file has inside the export, in storage and in the zip. ASCII:
 *  a Hebrew name inside a zip comes out garbled on some Windows machines. */
export const EXPENSES_FILE = 'expenses.xlsx';

type Cell = string | number | { date: string } | null;
interface Column { header: string; width: number; style?: 'money' | 'date' }
interface Sheet { name: string; columns: Column[]; rows: Cell[][]; totals?: Cell[] }

const num = (v: number | string | null | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Same text the expenses list shows when no description was typed. */
function describe(e: ExpenseRow): string {
  if (e.description?.trim()) return e.description.trim();
  if (!Array.isArray(e.lines)) return '';
  return e.lines
    .map((l: { desc?: unknown; qty?: unknown }) => {
      const qty = Number(l?.qty) || 0;
      const desc = String(l?.desc ?? '').trim();
      return qty === 1 || !qty ? desc : `${desc} ×${qty}`;
    })
    .filter(Boolean)
    .join(', ');
}

/** Sorted by date, then supplier — the order a bookkeeper ticks them off in. */
export function buildSheets(expenses: readonly ExpenseRow[], period: { start: string; end: string }): Sheet[] {
  const sorted = [...expenses].sort((a, b) =>
    a.expense_date.localeCompare(b.expense_date)
    || (a.supplier_name ?? '').localeCompare(b.supplier_name ?? '', 'he'));

  const sum = (pick: (e: ExpenseRow) => number | string) => round2(sorted.reduce((s, e) => s + num(pick(e)), 0));

  const main: Sheet = {
    name: 'הוצאות',
    columns: [
      { header: 'תאריך', width: 12, style: 'date' },
      { header: 'ספק', width: 26 },
      { header: 'ח״פ / ע״מ', width: 13 },
      { header: 'מס׳ חשבונית', width: 14 },
      { header: 'קטגוריה', width: 16 },
      { header: 'תיאור', width: 40 },
      { header: 'לפני מע״מ', width: 13, style: 'money' },
      { header: 'מע״מ', width: 11, style: 'money' },
      { header: 'סה״כ', width: 13, style: 'money' },
      { header: 'שולם', width: 7 },
      { header: 'מס׳ צ׳ק', width: 11 },
      { header: 'תאריך צ׳ק', width: 12, style: 'date' },
    ],
    rows: sorted.map((e) => [
      { date: e.expense_date },
      e.supplier_name ?? '',
      e.supplier_tax_id ?? '',
      e.reference ?? '',
      e.category ?? '',
      describe(e),
      num(e.subtotal),
      num(e.vat),
      num(e.total),
      e.paid ? 'כן' : 'לא',
      e.cheque_number ?? '',
      e.cheque_date ? { date: e.cheque_date } : null,
    ]),
    totals: [
      `סה״כ ${sorted.length} הוצאות`, null, null, null, null,
      `${period.start} – ${period.end}`,
      sum((e) => e.subtotal), sum((e) => e.vat), sum((e) => e.total),
      null, null, null,
    ],
  };
  /* An empty period still says so, in words — a header with nothing under it
     reads like a file that failed to fill. */
  if (!sorted.length) main.rows = [[null, 'אין הוצאות בתקופה זו', null, null, null, null, 0, 0, 0, null, null, null]];

  const byCategory = new Map<string, { count: number; subtotal: number; vat: number; total: number }>();
  for (const e of sorted) {
    const key = e.category?.trim() || 'ללא קטגוריה';
    const c = byCategory.get(key) ?? { count: 0, subtotal: 0, vat: 0, total: 0 };
    c.count++;
    c.subtotal += num(e.subtotal);
    c.vat += num(e.vat);
    c.total += num(e.total);
    byCategory.set(key, c);
  }
  const categories: Sheet = {
    name: 'לפי קטגוריה',
    columns: [
      { header: 'קטגוריה', width: 22 },
      { header: 'מס׳ הוצאות', width: 11 },
      { header: 'לפני מע״מ', width: 14, style: 'money' },
      { header: 'מע״מ', width: 12, style: 'money' },
      { header: 'סה״כ', width: 14, style: 'money' },
    ],
    rows: [...byCategory.entries()]
      .sort((a, b) => b[1].total - a[1].total)
      .map(([name, c]) => [name, c.count, round2(c.subtotal), round2(c.vat), round2(c.total)]),
    totals: ['סה״כ', sorted.length, sum((e) => e.subtotal), sum((e) => e.vat), sum((e) => e.total)],
  };

  return [main, categories];
}

/* ---------------- the workbook ---------------- */

const xml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c] as string))
    // XML 1.0 forbids these; one stray control character makes the file unopenable.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

const col = (i: number): string => {
  let n = i;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
};

/** Days since 1899-12-30: how a spreadsheet stores a date. A real date, so the
 *  accountant can sort and filter by it — not text that looks like one. */
export const excelDate = (iso: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86_400_000);
};

/* cellXfs, in order: 0 plain · 1 bold · 2 money · 3 date · 4 bold money. */
const S = { plain: 0, bold: 1, money: 2, date: 3, boldMoney: 4 } as const;

function cell(ref: string, v: Cell, style: number): string {
  if (v === null || v === '') return `<c r="${ref}" s="${style}"/>`;
  if (typeof v === 'object') {
    const serial = excelDate(v.date);
    return serial === null ? `<c r="${ref}" s="${style}"/>` : `<c r="${ref}" s="${style}"><v>${serial}</v></c>`;
  }
  if (typeof v === 'number') return `<c r="${ref}" s="${style}"><v>${Number.isFinite(v) ? v : 0}</v></c>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
}

function worksheet(sheet: Sheet, selected: boolean): string {
  const styleOf = (c: Column) => (c.style === 'money' ? S.money : c.style === 'date' ? S.date : S.plain);
  const cols = sheet.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join('');
  const header = sheet.columns.map((c, i) => cell(`${col(i)}1`, c.header, S.bold)).join('');
  const body = sheet.rows.map((row, r) =>
    `<row r="${r + 2}">${row.map((v, i) => cell(`${col(i)}${r + 2}`, v, styleOf(sheet.columns[i]))).join('')}</row>`).join('');
  const totalAt = sheet.rows.length + 2;
  const totals = sheet.totals
    ? `<row r="${totalAt}">${sheet.totals.map((v, i) =>
      cell(`${col(i)}${totalAt}`, v, sheet.columns[i]?.style === 'money' ? S.boldMoney : S.bold)).join('')}</row>`
    : '';
  const last = col(sheet.columns.length - 1);
  /* The filter covers the expenses only. Over the total row too, a filtered
     view would sort the total in among them. */
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView rightToLeft="1"${selected ? ' tabSelected="1"' : ''} workbookViewId="0">
<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${cols}</cols>
<sheetData><row r="1">${header}</row>${body}${totals}</sheetData>
<autoFilter ref="A1:${last}${sheet.rows.length + 1}"/>
</worksheet>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** The whole .xlsx, as bytes ready to store. */
export function expensesXlsx(
  expenses: readonly ExpenseRow[],
  period: { start: string; end: string },
  zip: Zip,
): Uint8Array {
  const sheets = buildSheets(expenses, period);
  const enc = new TextEncoder();
  const n = sheets.length;
  const range = Array.from({ length: n }, (_, i) => i + 1);

  const files: Record<string, string> = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${range.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
</workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${range.map((i) => `<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('\n')}
<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
    'xl/styles.xml': STYLES,
  };
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = worksheet(s, i === 0); });

  return zip(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, enc.encode(v)])));
}
