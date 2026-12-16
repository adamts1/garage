/**
 * The obligo report as a printed sheet.
 * The shared parts of a report sheet are in reportSheet.ts.
 */

import { esc } from '@garage/shared';
import { isRangeSet, type DateRange } from './localDay';
import {
  ObligoGrouping,
  type MonthObligo,
  type ObligoTotals,
  type SupplierObligo,
} from './obligoRollUp';
import {
  dayOf,
  moneyCell,
  moneyOrDash,
  periodLabel,
  printReportSheet,
  reportSheetHtml,
  sectionHtml,
  sheetTitle,
  sumRows,
  summaryBoxHtml,
  tableHtml,
  type ReportSheet,
  type SheetColumn,
} from './reportSheet';

const REPORT_NAME = 'דוח אובליגו';

/** What the obligo sheet shows. The rows are in the order of the screen. */
export interface ObligoSheetInput {
  grouping: ObligoGrouping;
  /** The names of the selected suppliers. An empty list means all the suppliers. */
  supplierNames: readonly string[];
  range: DateRange;
  totals: ObligoTotals;
  supplierRows: readonly SupplierObligo[];
  monthRows: readonly MonthObligo[];
}

/** Gives the line on the sheet that tells which suppliers the filter keeps. */
function supplierLine(names: readonly string[]): string {
  if (names.length === 0) {
    return 'כל הספקים';
  }

  if (names.length === 1) {
    return `ספק: ${names[0]}`;
  }

  return `ספקים: ${names.join(', ')}`;
}

function filterLines(input: ObligoSheetInput): string[] {
  const grouping: string = input.grouping === ObligoGrouping.Supplier ? 'לפי ספק' : 'לפי חודש';
  const lines: string[] = [grouping, supplierLine(input.supplierNames)];

  if (isRangeSet(input.range)) {
    lines.push(`מועד תשלום: ${periodLabel(input.range)}`);
  }

  return lines;
}

function summaryHtml(totals: ObligoTotals): string {
  return summaryBoxHtml([
    {
      title: 'התחייבות',
      rows: [
        ['סך התחייבות', `<b>${moneyCell(totals.outstanding)}</b>`],
        ['באיחור', `<span class="minus">${moneyCell(totals.overdue)}</span>`],
      ],
    },
    {
      title: 'צ׳קים וספקים',
      rows: [
        ['בצ׳קים דחויים', moneyCell(totals.onFutureCheques)],
        ['ספקים עם יתרה', String(totals.suppliers)],
      ],
    },
  ]);
}

function supplierTableHtml(rows: readonly SupplierObligo[]): string {
  const columns: SheetColumn<SupplierObligo>[] = [
    { header: 'ספק', width: 34, cell: (row) => esc(row.supplier) },
    { header: 'חשבוניות', width: 12, isNumber: true, cell: (row) => String(row.count) },
    { header: 'הוותיק ביותר', width: 18, cell: (row) => esc(dayOf(row.oldestDue)) },
    { header: 'באיחור', width: 18, isNumber: true, cell: (row) => moneyOrDash(row.overdue) },
    { header: 'סך הכל', width: 18, isNumber: true, cell: (row) => `<b>${moneyCell(row.total)}</b>` },
  ];
  const footer: string[] = [
    'סה״כ',
    String(sumRows(rows, (row) => row.count)),
    '',
    moneyCell(sumRows(rows, (row) => row.overdue)),
    moneyCell(sumRows(rows, (row) => row.total)),
  ];

  return sectionHtml('פירוט לפי ספק', rows.length, tableHtml(columns, rows, footer), 'אין חשבוניות ספק פתוחות');
}

function monthTableHtml(rows: readonly MonthObligo[]): string {
  const columns: SheetColumn<MonthObligo>[] = [
    { header: 'חודש', width: 28, cell: (row) => esc(row.month) },
    { header: 'חשבוניות', width: 18, isNumber: true, cell: (row) => String(row.count) },
    { header: 'בצ׳קים', width: 27, isNumber: true, cell: (row) => moneyOrDash(row.onCheques) },
    { header: 'סך הכל', width: 27, isNumber: true, cell: (row) => `<b>${moneyCell(row.total)}</b>` },
  ];
  const footer: string[] = [
    'סה״כ',
    String(sumRows(rows, (row) => row.count)),
    moneyCell(sumRows(rows, (row) => row.onCheques)),
    moneyCell(sumRows(rows, (row) => row.total)),
  ];

  return sectionHtml('פירוט לפי חודש', rows.length, tableHtml(columns, rows, footer), 'אין תשלומים מתוכננים');
}

function obligoSheet(input: ObligoSheetInput): ReportSheet {
  const table: string = input.grouping === ObligoGrouping.Supplier
    ? supplierTableHtml(input.supplierRows)
    : monthTableHtml(input.monthRows);

  return {
    name: REPORT_NAME,
    filters: filterLines(input),
    body: summaryHtml(input.totals) + table,
    note: 'אובליגו = חשבוניות ספק שטרם שולמו. מועד התשלום הוא התאריך שעל הצ׳ק כשיש צ׳ק, אחרת תאריך הפירעון של החשבונית.',
  };
}

/** Gives the body of the sheet. Separate from the window, thus a test can read it. */
export function obligoReportHtml(input: ObligoSheetInput): string {
  return reportSheetHtml(obligoSheet(input));
}

/** Opens the sheet in its own window. False means that the browser blocked the window. */
export function printObligoReport(input: ObligoSheetInput): boolean {
  const range: DateRange | null = isRangeSet(input.range) ? input.range : null;

  return printReportSheet(sheetTitle(REPORT_NAME, range), obligoSheet(input));
}
