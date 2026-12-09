/**
 * The customer report as a printed sheet.
 * The shared parts of a report sheet are in reportSheet.ts.
 */

import { COLUMNS, esc, VAT, type Status } from '@garage/shared';
import {
  moneyCell,
  printReportSheet,
  reportSheetHtml,
  sectionHtml,
  sheetTitle,
  summaryBoxHtml,
  tableHtml,
  type ReportSheet,
  type SheetColumn,
} from './reportSheet';
import type { DocFilter, ReportRow, ReportTotals } from './useCustomerReport';

const REPORT_NAME = 'דוח לקוחות';

const DOC_FILTER_LABEL: Record<DocFilter, string> = {
  all: '',
  paid: 'חשבונית מס-קבלה (שולם)',
  open: 'חשבונית מס (חיוב פתוח)',
  none: 'ללא מסמך',
};

/** What the customer sheet shows. The rows are in the order of the screen. */
export interface CustomerSheetInput {
  query: string;
  status: Status | 'all';
  docFilter: DocFilter;
  rows: readonly ReportRow[];
  totals: ReportTotals;
}

function filterLines(input: CustomerSheetInput): string[] {
  const lines: string[] = [];
  const query: string = input.query.trim();

  if (query !== '') {
    lines.push(`חיפוש: ${query}`);
  }

  if (input.status !== 'all') {
    const title: string = COLUMNS.find((column) => column.id === input.status)?.title ?? input.status;
    lines.push(`סטטוס: ${title}`);
  }

  if (input.docFilter !== 'all') {
    lines.push(`מסמך: ${DOC_FILTER_LABEL[input.docFilter]}`);
  }

  return lines;
}

function summaryHtml(totals: ReportTotals): string {
  return summaryBoxHtml([
    {
      title: 'סכומים',
      rows: [
        ['סה״כ כולל מע״מ', `<b>${moneyCell(totals.gross)}</b>`],
        ['סה״כ לפני מע״מ', moneyCell(totals.net)],
        ['מע״מ', moneyCell(totals.vat)],
      ],
    },
    {
      title: 'פעילות',
      rows: [
        ['כרטיסי עבודה', String(totals.count)],
        ['לקוחות', String(totals.customers)],
        ['תשלום ממוצע', moneyCell(totals.avg)],
      ],
    },
  ]);
}

function tableOf(input: CustomerSheetInput): string {
  const vatPercent: number = Math.round(VAT * 100);
  const columns: SheetColumn<ReportRow>[] = [
    { header: 'לקוח', width: 20, cell: (row) => esc(row.name) },
    { header: 'טלפון', width: 13, cell: (row) => esc(row.phone === '' ? '-' : row.phone) },
    { header: 'כרטיסים', width: 8, isNumber: true, cell: (row) => String(row.tickets) },
    { header: 'לפני מע״מ', width: 12, isNumber: true, cell: (row) => moneyCell(row.net) },
    { header: `מע״מ (${vatPercent}%)`, width: 11, isNumber: true, cell: (row) => moneyCell(row.vat) },
    { header: 'כולל מע״מ', width: 12, isNumber: true, cell: (row) => `<b>${moneyCell(row.gross)}</b>` },
    { header: 'יתרה פתוחה', width: 12, isNumber: true, cell: (row) => moneyCell(row.balance) },
    { header: 'ממוצע', width: 12, isNumber: true, cell: (row) => moneyCell(row.avg) },
  ];
  const footer: string[] = [
    'סה״כ',
    '',
    String(input.totals.count),
    moneyCell(input.totals.net),
    moneyCell(input.totals.vat),
    moneyCell(input.totals.gross),
    moneyCell(input.rows.reduce((sum, row) => sum + row.balance, 0)),
    moneyCell(input.totals.avg),
  ];

  return sectionHtml('פירוט לפי לקוח', input.rows.length, tableHtml(columns, input.rows, footer), 'אין נתונים להצגה');
}

function customerSheet(input: CustomerSheetInput): ReportSheet {
  return {
    name: REPORT_NAME,
    filters: filterLines(input),
    body: summaryHtml(input.totals) + tableOf(input),
    note: 'הסכומים מחושבים מכרטיסי העבודה. יתרה פתוחה = כרטיסים שהעבודה בהם הסתיימה ועדיין לא שולמו.',
  };
}

/** Gives the body of the sheet. Separate from the window, thus a test can read it. */
export function customerReportHtml(input: CustomerSheetInput): string {
  return reportSheetHtml(customerSheet(input));
}

/** Opens the sheet in its own window. False means that the browser blocked the window. */
export function printCustomerReport(input: CustomerSheetInput): boolean {
  return printReportSheet(sheetTitle(REPORT_NAME, null), customerSheet(input));
}
