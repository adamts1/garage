/**
 * The income report as a printed sheet.
 * The shared parts of a report sheet are in reportSheet.ts.
 */

import { DEBT_REDUCTION, esc, money, payMethodHe, type Invoice, type RefundPart } from '@garage/shared';
import { DOC_LABEL } from '../../lib/print';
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
import {
  dayOf,
  moneyCell,
  periodLabel,
  printReportSheet,
  reportSheetHtml,
  sectionHtml,
  sheetTitle,
  sumRows,
  summaryBoxHtml,
  tableHtml,
  textCell,
  type ReportSheet,
  type SheetColumn,
} from './reportSheet';

const UNRECORDED_LABEL = 'לא צוין';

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

/**
 * Gives the name of the window and of the PDF file.
 * The browser uses the title as the default file name.
 */
export function incomeReportTitle(range: DateRange): string {
  return sheetTitle('דוח הכנסות', range);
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

function summaryHtml(summary: IncomeSummary): string {
  const { totals } = summary;

  return summaryBoxHtml([
    {
      title: 'חיובים',
      rows: [
        ['חשבוניות', moneyCell(totals.billsGross)],
        ['בניכוי זיכויים', `<span class="minus">${moneyCell(totals.credited)}</span>`],
        ['חויב נטו כולל מע״מ', `<b>${moneyCell(totals.billed)}</b>`],
        ['לפני מע״מ', moneyCell(totals.billedNet)],
        ['מע״מ', moneyCell(totals.billedVat)],
      ],
    },
    {
      title: 'תקבולים',
      rows: [
        ['התקבל', moneyCell(totals.received)],
        ['הוחזר ללקוחות', `<span class="minus">${moneyCell(totals.refunded)}</span>`],
        ['נטו', `<b>${moneyCell(totals.receivedNet)}</b>`],
        ['יתרה פתוחה', moneyCell(totals.openBalance)],
      ],
    },
  ]);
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
  const table: string = tableHtml(columns, summary.receipts, footer, (row) => creditRowsHtml(row.credits, columns.length));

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

  const table: string = tableHtml(columns, rows, footer, (row) => creditRowsHtml(row.credits, columns.length));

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

/** Gives the content of the sheet. */
function incomeSheet(summary: IncomeSummary, range: DateRange): ReportSheet {
  return {
    name: `דוח הכנסות · ${periodLabel(range)}`,
    filters: [],
    body: [
      summaryHtml(summary),
      methodsHtml(summary),
      receiptsHtml(summary),
      openInvoicesHtml(summary),
      otherCreditsHtml(summary),
      documentTypesHtml(summary),
    ].join(''),
    note: 'הדוח מחושב מהמסמכים שהופקו במערכת. חויב = חשבוניות מס וחשבוניות מס-קבלה בניכוי חשבוניות זיכוי. '
      + 'התקבל = כל הכסף שנרשם בקבלות ובחשבוניות מס-קבלה. הוחזר = חשבוניות זיכוי של התקופה שהחזירו כסף ללקוח. '
      + 'זיכוי מופיע מתחת לחשבונית שהוא מזכה. יתרה פתוחה = מה שהלקוחות חייבים היום על חשבוניות המס של התקופה.',
  };
}

/** Gives the body of the sheet. Separate from the window, thus a test can read it. */
export function incomeReportHtml(summary: IncomeSummary, range: DateRange): string {
  return reportSheetHtml(incomeSheet(summary, range));
}

/** Opens the sheet in its own window. False means that the browser blocked the window. */
export function printIncomeReport(summary: IncomeSummary, range: DateRange): boolean {
  return printReportSheet(incomeReportTitle(range), incomeSheet(summary, range));
}
