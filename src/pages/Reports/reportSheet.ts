/**
 * The parts that all the printed report sheets share.
 *
 * The browser prints a sheet, or saves it as a PDF file from the same dialog.
 * The sheet has the letterhead of the garage, thus the garage can give it
 * to the accountant as it is.
 *
 * The text is Hebrew and does not come from the i18n files.
 * All the other printed documents of the app do the same.
 */

import { esc, letterheadHtml, money } from '@garage/shared';
import { printDocument } from '../../lib/print';
import type { DateRange } from './localDay';

/** One column of a table on the sheet. */
export interface SheetColumn<Row> {
  header: string;
  /** The width as a percent of the table. */
  width: number;
  isNumber?: boolean;
  /** Gives the cell as HTML. The function must escape the text itself. */
  cell: (row: Row) => string;
}

/** What one printed report contains. */
export interface ReportSheet {
  /** The name of the report, for example "דוח הכנסות". */
  name: string;
  /** The filters that made the report, as short lines of text. */
  filters: readonly string[];
  /** The sections of the report, as HTML. */
  body: string;
  /** A short explanation under the report. Empty gives no explanation. */
  note: string;
}

/**
 * The style of the report tables.
 * The shared print style has no rules for a report, thus the sheet adds them.
 */
const REPORT_CSS = `
  <style>
    .rep h2{font-size:13px;margin:16px 0 6px;padding-bottom:4px;border-bottom:1.5px solid #1d2d44;color:#1d2d44}
    .rep .count{color:#666;font-weight:400;font-size:11.5px}
    .rep table.lines th,.rep table.lines td{font-size:11px}
    .rep table.lines td.n{direction:ltr;unicode-bidi:isolate}
    .rep table.lines tfoot td{font-weight:800;border-top:2px solid #1d2d44;border-bottom:0;background:#f4f5f7}
    .rep .empty{color:#888;font-size:11.5px;padding:4px 2px}
    .rep .minus{color:#9c3236}
    .rep .void{color:#9c3236;font-size:10px;font-weight:700;white-space:nowrap}
    .rep .sub{color:#666;font-size:10px}
    .rep tr.credit td{border-bottom:1px solid #eee;padding-top:2px;color:#444;font-size:10.5px}
    .rep tr.credit .how{font-weight:700;color:#1d2d44}
    .rep tr.credit .other{color:#888}
    .rep tr.has-extra td{border-bottom:0}
    .rep .kv th{width:130px}
    .rep .filters{margin:8px 0 0;font-size:11.5px;color:#444}
  </style>`;

/** Gives a stored date as DD/MM/YYYY, from the date part of the value. */
export function dayOf(iso: string): string {
  if (iso === '') {
    return '-';
  }

  const [year, month, day] = iso.slice(0, 10).split('-');

  return `${day}/${month}/${year}`;
}

export function periodLabel(range: DateRange): string {
  if (range.from === '' && range.to === '') {
    return 'כל התקופות';
  }

  const from: string = range.from === '' ? 'ההתחלה' : dayOf(range.from);
  const to: string = range.to === '' ? 'היום' : dayOf(range.to);

  return `${from} - ${to}`;
}

/**
 * Gives the name of the window and of the PDF file.
 * The browser uses the title as the default file name.
 * A slash is not possible in a file name, thus the dates use dots.
 */
export function sheetTitle(name: string, range: DateRange | null): string {
  if (range === null) {
    return name;
  }

  return `${name} ${periodLabel(range).replace(/\//g, '.')}`;
}

export function textCell(value: string | null): string {
  return esc(value === null || value === '' ? '-' : value);
}

export function moneyCell(amount: number): string {
  return esc(money(amount));
}

/** Gives a money cell, or a dash when the amount is zero. */
export function moneyOrDash(amount: number): string {
  if (amount === 0) {
    return '-';
  }

  return moneyCell(amount);
}

export function sumRows<Row>(rows: readonly Row[], field: (row: Row) => number): number {
  return Math.round(rows.reduce((sum, row) => sum + field(row), 0) * 100) / 100;
}

/**
 * Gives a table of the sheet.
 * The extra rows of a row come directly under it, for example the credit notes of a bill.
 */
export function tableHtml<Row>(
  columns: readonly SheetColumn<Row>[],
  rows: readonly Row[],
  footer: readonly string[] | null,
  extraRowsOf?: (row: Row) => string,
): string {
  const head: string = columns
    .map((column) => `<th${column.isNumber ? ' class="n"' : ''} style="width:${column.width}%">${esc(column.header)}</th>`)
    .join('');

  const body: string = rows
    .map((row) => {
      const extraRows: string = extraRowsOf?.(row) ?? '';
      const rowClass: string = extraRows === '' ? '' : ' class="has-extra"';
      const cells: string = columns
        .map((column) => `<td${column.isNumber ? ' class="n"' : ''}>${column.cell(row)}</td>`)
        .join('');

      return `<tr${rowClass}>${cells}</tr>${extraRows}`;
    })
    .join('');

  const foot: string = footer === null
    ? ''
    : `<tfoot><tr>${footer.map((cell, index) => `<td${columns[index].isNumber ? ' class="n"' : ''}>${cell}</td>`).join('')}</tr></tfoot>`;

  return `<table class="lines"><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table>`;
}

/**
 * Gives one section: a heading, then the table or a short line when it is empty.
 * An empty section stays on the sheet, because "no rows" is also an answer.
 */
export function sectionHtml(title: string, count: number, table: string, emptyText: string): string {
  const content: string = count === 0 ? `<div class="empty">${esc(emptyText)}</div>` : table;

  return `<h2>${esc(title)} <span class="count">(${count})</span></h2>${content}`;
}

/** Gives a box of label and value pairs, in one or more columns. */
export function summaryBoxHtml(columns: readonly { title: string; rows: readonly [string, string][] }[]): string {
  const sections: string = columns
    .map((column) => {
      const rows: string = column.rows.map(([label, value]) => `<tr><th>${esc(label)}</th><td>${value}</td></tr>`).join('');

      return `<section><div class="sub-t">${esc(column.title)}</div><table class="kv">${rows}</table></section>`;
    })
    .join('');

  return `<div class="box"><div class="cols">${sections}</div></div>`;
}

/** Gives the body of the sheet. Separate from the window, thus a test can read it. */
export function reportSheetHtml(sheet: ReportSheet): string {
  const filters: string = sheet.filters.length === 0
    ? ''
    : `<div class="filters">${sheet.filters.map(esc).join(' · ')}</div>`;
  const note: string = sheet.note === '' ? '' : `<div class="foot">${esc(sheet.note)}</div>`;

  return `
    ${REPORT_CSS}
    ${letterheadHtml()}

    <div class="docbar">
      <span class="docbar-k">${esc(sheet.name)}</span>
      <span>הופק ${esc(new Date().toLocaleDateString('he-IL'))}</span>
    </div>

    <div class="rep">
      ${filters}
      ${sheet.body}
    </div>

    ${note}`;
}

/** Opens the sheet in its own window. False means that the browser blocked the window. */
export function printReportSheet(title: string, sheet: ReportSheet): boolean {
  return printDocument({
    title,
    body: reportSheetHtml(sheet),
  });
}
