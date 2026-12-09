/**
 * The income report as a printed sheet.
 *
 * The browser prints the sheet, or saves it as a PDF file from the same dialog.
 * The sheet has the letterhead of the garage, thus the garage can give it
 * to the accountant as it is.
 *
 * The text is Hebrew and does not come from the i18n files.
 * All the other printed documents of the app do the same.
 */

import { DEBT_REDUCTION, esc, letterheadHtml, money, payMethodHe, type Invoice, type RefundPart } from '@garage/shared';
import { DOC_LABEL, printDocument } from '../../lib/print';
import {
  UNRECORDED_METHOD,
  moneyInParts,
  type CreditLine,
  type CreditRow,
  type DateRange,
  type IncomeMethod,
  type IncomeSummary,
  type MethodAmount,
  type OpenInvoiceRow,
  type ReceiptRow,
} from './incomeRollUp';

/** One column of a table on the sheet. */
interface SheetColumn<Row> {
  header: string;
  /** The width as a percent of the table. */
  width: number;
  isNumber?: boolean;
  /** Gives the cell as HTML. The function must escape the text itself. */
  cell: (row: Row) => string;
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
    .rep tr.credit td{border-bottom:1px solid #eee;padding-top:2px;color:#444;font-size:10.5px}
    .rep tr.credit .how{font-weight:700;color:#1d2d44}
    .rep tr.credit .other{color:#888}
    .rep tr.has-credits td{border-bottom:0}
    .rep .kv th{width:130px}
  </style>`;

const UNRECORDED_LABEL = 'לא צוין';

/** Gives a stored date as DD/MM/YYYY, from the same date part that the period uses. */
function dayOf(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-');

  return `${day}/${month}/${year}`;
}

function methodLabel(method: IncomeMethod): string {
  if (method === UNRECORDED_METHOD) {
    return UNRECORDED_LABEL;
  }

  return payMethodHe(method) ?? UNRECORDED_LABEL;
}

function partsLabel(parts: readonly MethodAmount[]): string {
  if (parts.length === 1) {
    return methodLabel(parts[0].method);
  }

  return parts.map((part) => `${methodLabel(part.method)} ${money(part.amount)}`).join(' + ');
}

function periodLabel(range: DateRange): string {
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
 */
export function incomeReportTitle(range: DateRange): string {
  return `דוח הכנסות ${periodLabel(range).replace(/\//g, '.')}`;
}

function documentName(invoice: Invoice): string {
  const name: string = `${DOC_LABEL[invoice.docType]} ${invoice.docnum}`;

  /**
   * A cancelled bill stays in the report, and its credit note is in the report too.
   * The mark tells the reader why the two documents agree.
   */
  if (invoice.status === 'cancelled') {
    return `${esc(name)} <span class="void">(זוכה במלואו)</span>`;
  }

  return esc(name);
}

/** Gives one refund part as text: the method and the amount. */
function refundPartLabel(part: RefundPart): string {
  if (part.method === DEBT_REDUCTION) {
    return `הקטנת חוב ${money(part.amount)}`;
  }

  return `${payMethodHe(part.method) ?? part.method} ${money(part.amount)}`;
}

/**
 * Tells how the money of a credit note went back.
 * One part gives a short text. More parts give each method with its amount.
 */
function refundLabel(parts: readonly RefundPart[] | null): string {
  if (parts === null) {
    return 'אופן ההחזר לא צוין';
  }

  if (parts.length > 1) {
    return `החזר מפוצל: ${parts.map(refundPartLabel).join(' + ')}`;
  }

  if (parts[0].method === DEBT_REDUCTION) {
    return 'הקטנת חוב - לא הוחזר כסף';
  }

  return `הוחזר: ${payMethodHe(parts[0].method) ?? parts[0].method}`;
}

/**
 * Gives the rows of the credit notes under one bill.
 * The first cell is empty, thus the text starts under the document name.
 */
function creditRowsHtml(credits: readonly CreditLine[], columnCount: number): string {
  return credits
    .map((line) => {
      const otherPeriod: string = line.isInPeriod ? '' : ' <span class="other">(בתקופה אחרת)</span>';
      const text: string = `↳ חשבונית זיכוי ${esc(line.note.docnum)} · ${esc(dayOf(line.note.issuedAt))} · `
        + `<span class="how">${esc(refundLabel(line.parts))}</span>${otherPeriod}`;

      return `<tr class="credit"><td></td><td colspan="${columnCount - 2}">${text}</td>`
        + `<td class="n minus">${moneyCell(-line.note.total)}</td></tr>`;
    })
    .join('');
}

function textCell(value: string | null): string {
  return esc(value === null || value === '' ? '-' : value);
}

function moneyCell(amount: number): string {
  return esc(money(amount));
}

function tableHtml<Row>(
  columns: readonly SheetColumn<Row>[],
  rows: readonly Row[],
  footer: readonly string[] | null,
  creditsOf?: (row: Row) => readonly CreditLine[],
): string {
  const head: string = columns
    .map((column) => `<th${column.isNumber ? ' class="n"' : ''} style="width:${column.width}%">${esc(column.header)}</th>`)
    .join('');

  const body: string = rows
    .map((row) => {
      const credits: readonly CreditLine[] = creditsOf?.(row) ?? [];
      const rowClass: string = credits.length > 0 ? ' class="has-credits"' : '';
      const cells: string = columns
        .map((column) => `<td${column.isNumber ? ' class="n"' : ''}>${column.cell(row)}</td>`)
        .join('');

      return `<tr${rowClass}>${cells}</tr>${creditRowsHtml(credits, columns.length)}`;
    })
    .join('');

  const foot: string = footer === null
    ? ''
    : `<tfoot><tr>${footer.map((cell, index) => `<td${columns[index].isNumber ? ' class="n"' : ''}>${cell}</td>`).join('')}</tr></tfoot>`;

  return `<table class="lines"><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table>`;
}

/**
 * Gives one section: a heading, then the table or a short line when it is empty.
 * An empty section stays on the sheet, because "no credit notes" is also an answer.
 */
function sectionHtml(title: string, count: number, table: string, emptyText: string): string {
  const content: string = count === 0 ? `<div class="empty">${esc(emptyText)}</div>` : table;

  return `<h2>${esc(title)} <span class="count">(${count})</span></h2>${content}`;
}

function summaryHtml(summary: IncomeSummary): string {
  const { totals } = summary;

  return `
    <div class="box">
      <div class="cols">
        <section>
          <div class="sub-t">חיובים</div>
          <table class="kv">
            <tr><th>חשבוניות</th><td>${moneyCell(totals.billsGross)}</td></tr>
            <tr><th>בניכוי זיכויים</th><td class="minus">${moneyCell(totals.credited)}</td></tr>
            <tr><th>חויב נטו כולל מע״מ</th><td><b>${moneyCell(totals.billed)}</b></td></tr>
            <tr><th>לפני מע״מ</th><td>${moneyCell(totals.billedNet)}</td></tr>
            <tr><th>מע״מ</th><td>${moneyCell(totals.billedVat)}</td></tr>
          </table>
        </section>
        <section>
          <div class="sub-t">תקבולים</div>
          <table class="kv">
            <tr><th>התקבל</th><td>${moneyCell(totals.received)}</td></tr>
            <tr><th>הוחזר ללקוחות</th><td class="minus">${moneyCell(totals.refunded)}</td></tr>
            <tr><th>נטו</th><td><b>${moneyCell(totals.receivedNet)}</b></td></tr>
            <tr><th>יתרה פתוחה</th><td>${moneyCell(totals.openBalance)}</td></tr>
          </table>
        </section>
      </div>
    </div>`;
}

function methodsHtml(summary: IncomeSummary): string {
  const columns: SheetColumn<IncomeSummary['methodLines'][number]>[] = [
    { header: 'אמצעי תשלום', width: 32, cell: (line) => esc(methodLabel(line.method)) },
    { header: 'מספר תשלומים', width: 14, isNumber: true, cell: (line) => String(line.count) },
    { header: 'התקבל', width: 18, isNumber: true, cell: (line) => moneyCell(line.received) },
    { header: 'הוחזר', width: 18, isNumber: true, cell: (line) => moneyCell(line.refunded) },
    { header: 'נטו', width: 18, isNumber: true, cell: (line) => `<b>${moneyCell(line.net)}</b>` },
  ];
  const count: number = summary.methodLines.reduce((sum, line) => sum + line.count, 0);
  const footer: string[] = [
    'סה״כ',
    String(count),
    moneyCell(summary.totals.received),
    moneyCell(summary.totals.refunded),
    moneyCell(summary.totals.receivedNet),
  ];
  const table: string = tableHtml(columns, summary.methodLines, footer);

  return sectionHtml('הכנסות לפי אמצעי תשלום', summary.methodLines.length, table, 'לא התקבל כסף בתקופה');
}

function receiptsHtml(summary: IncomeSummary): string {
  const columns: SheetColumn<ReceiptRow>[] = [
    { header: 'תאריך', width: 11, cell: (row) => esc(dayOf(row.invoice.issuedAt)) },
    { header: 'מסמך', width: 22, cell: (row) => documentName(row.invoice) },
    { header: 'לקוח', width: 21, cell: (row) => textCell(row.invoice.customerName) },
    { header: 'כרטיס', width: 9, cell: (row) => textCell(row.invoice.ticketKey) },
    { header: 'אמצעי תשלום', width: 23, cell: (row) => esc(partsLabel(moneyInParts(row.invoice))) },
    { header: 'סכום', width: 14, isNumber: true, cell: (row) => moneyCell(row.invoice.total) },
  ];
  const footer: string[] = ['סה״כ התקבל', '', '', '', '', moneyCell(summary.totals.received)];
  const table: string = tableHtml(columns, summary.receipts, footer, (row) => row.credits);

  return sectionHtml('קבלות וחשבוניות מס-קבלה', summary.receipts.length, table, 'אין קבלות בתקופה');
}

function openInvoicesHtml(summary: IncomeSummary): string {
  const rows: readonly OpenInvoiceRow[] = summary.openInvoices;
  const columns: SheetColumn<OpenInvoiceRow>[] = [
    { header: 'תאריך', width: 10, cell: (row) => esc(dayOf(row.invoice.issuedAt)) },
    { header: 'מסמך', width: 18, cell: (row) => documentName(row.invoice) },
    { header: 'לקוח', width: 18, cell: (row) => textCell(row.invoice.customerName) },
    { header: 'כרטיס', width: 8, cell: (row) => textCell(row.invoice.ticketKey) },
    { header: 'סכום', width: 12, isNumber: true, cell: (row) => moneyCell(row.invoice.total) },
    { header: 'שולם', width: 11, isNumber: true, cell: (row) => moneyCell(row.paid) },
    { header: 'זוכה', width: 11, isNumber: true, cell: (row) => moneyCell(row.credited) },
    { header: 'יתרה', width: 12, isNumber: true, cell: (row) => moneyCell(row.open) },
  ];
  const footer: string[] = [
    'סה״כ',
    '',
    '',
    '',
    moneyCell(sumRows(rows, (row) => row.invoice.total)),
    moneyCell(sumRows(rows, (row) => row.paid)),
    moneyCell(sumRows(rows, (row) => row.credited)),
    moneyCell(summary.totals.openBalance),
  ];

  const table: string = tableHtml(columns, rows, footer, (row) => row.credits);

  return sectionHtml('חשבוניות מס (חשבון פתוח)', rows.length, table, 'לא הופקו חשבוניות מס בתקופה');
}

/**
 * The credit notes of the period whose bill is from another period.
 * The other notes show under their bills, thus the section shows only when it has rows.
 */
function otherCreditsHtml(summary: IncomeSummary): string {
  const rows: readonly CreditRow[] = summary.otherCredits;

  if (rows.length === 0) {
    return '';
  }

  const columns: SheetColumn<CreditRow>[] = [
    { header: 'תאריך', width: 10, cell: (row) => esc(dayOf(row.note.issuedAt)) },
    { header: 'מסמך', width: 17, cell: (row) => documentName(row.note) },
    { header: 'לקוח', width: 15, cell: (row) => textCell(row.note.customerName) },
    { header: 'זיכוי על', width: 19, cell: (row) => (row.original === null ? '-' : documentName(row.original)) },
    { header: 'אופן ההחזר', width: 17, cell: (row) => esc(refundLabel(row.parts)) },
    { header: 'לפני מע״מ', width: 11, isNumber: true, cell: (row) => moneyCell(row.note.subtotal) },
    { header: 'סה״כ', width: 11, isNumber: true, cell: (row) => moneyCell(row.note.total) },
  ];

  return sectionHtml('זיכויים על חשבוניות מתקופות אחרות', rows.length, tableHtml(columns, rows, null), '');
}

function documentTypesHtml(summary: IncomeSummary): string {
  const columns: SheetColumn<IncomeSummary['documentLines'][number]>[] = [
    { header: 'סוג מסמך', width: 34, cell: (line) => esc(DOC_LABEL[line.docType]) },
    { header: 'כמות', width: 12, isNumber: true, cell: (line) => String(line.count) },
    { header: 'לפני מע״מ', width: 18, isNumber: true, cell: (line) => moneyCell(line.net) },
    { header: 'מע״מ', width: 18, isNumber: true, cell: (line) => moneyCell(line.vat) },
    { header: 'כולל מע״מ', width: 18, isNumber: true, cell: (line) => moneyCell(line.gross) },
  ];

  return sectionHtml('לפי סוג מסמך', summary.documentLines.length, tableHtml(columns, summary.documentLines, null), 'לא הופקו מסמכים בתקופה');
}

function sumRows<Row>(rows: readonly Row[], field: (row: Row) => number): number {
  return Math.round(rows.reduce((sum, row) => sum + field(row), 0) * 100) / 100;
}

/** Gives the body of the sheet. Separate from the window, thus a test can read it. */
export function incomeReportHtml(summary: IncomeSummary, range: DateRange): string {
  return `
    ${REPORT_CSS}
    ${letterheadHtml()}

    <div class="docbar">
      <span class="docbar-k">דוח הכנסות · ${esc(periodLabel(range))}</span>
      <span>הופק ${esc(new Date().toLocaleDateString('he-IL'))}</span>
    </div>

    <div class="rep">
      ${summaryHtml(summary)}
      ${methodsHtml(summary)}
      ${receiptsHtml(summary)}
      ${openInvoicesHtml(summary)}
      ${otherCreditsHtml(summary)}
      ${documentTypesHtml(summary)}
    </div>

    <div class="foot">
      הדוח מחושב מהמסמכים שהופקו במערכת. חויב = חשבוניות מס וחשבוניות מס-קבלה בניכוי חשבוניות זיכוי.
      התקבל = כל הכסף שנרשם בקבלות ובחשבוניות מס-קבלה. הוחזר = חשבוניות זיכוי של התקופה שהחזירו כסף ללקוח.
      זיכוי מופיע מתחת לחשבונית שהוא מזכה. יתרה פתוחה = מה שהלקוחות חייבים היום על חשבוניות המס של התקופה.
    </div>`;
}

/** Opens the sheet in its own window. False means that the browser blocked the window. */
export function printIncomeReport(summary: IncomeSummary, range: DateRange): boolean {
  return printDocument({
    title: incomeReportTitle(range),
    body: incomeReportHtml(summary, range),
  });
}
