/**
 * The aging report as a printed sheet.
 * The shared parts of a report sheet are in reportSheet.ts.
 */

import { esc } from '@garage/shared';
import { AgingSide, BUCKETS, type AgingRow, type BucketId } from './agingRollUp';
import { isRangeSet, type DateRange } from './localDay';
import {
  moneyCell,
  moneyOrDash,
  periodLabel,
  printReportSheet,
  reportSheetHtml,
  sectionHtml,
  sheetTitle,
  summaryBoxHtml,
  tableHtml,
  type ReportSheet,
  type SheetColumn,
} from './reportSheet';

const REPORT_NAME = 'דוח גיול חובות';

const BUCKET_LABEL: Record<BucketId, string> = {
  current: 'עד 30 יום',
  thirty: '31-60',
  sixty: '61-90',
  ninety: 'מעל 90',
};

/** The column totals of the aging rows. */
export interface AgingSheetTotals {
  total: number;
  buckets: Record<BucketId, number>;
  count: number;
}

/** What the aging sheet shows. The rows are in the order of the screen. */
export interface AgingSheetInput {
  side: AgingSide;
  range: DateRange;
  rows: readonly AgingRow[];
  totals: AgingSheetTotals;
}

function filterLines(input: AgingSheetInput): string[] {
  const isCustomers: boolean = input.side === AgingSide.Customers;
  const lines: string[] = [isCustomers ? 'לקוחות - מה שחייבים לך' : 'ספקים - מה שאתה חייב'];

  if (isRangeSet(input.range)) {
    const dateName: string = isCustomers ? 'סיום העבודה' : 'מועד הפירעון';
    lines.push(`${dateName}: ${periodLabel(input.range)}`);
  }

  return lines;
}

function summaryHtml(input: AgingSheetInput): string {
  const { totals } = input;
  const isCustomers: boolean = input.side === AgingSide.Customers;

  return summaryBoxHtml([
    {
      title: isCustomers ? 'חייבים לך' : 'אתה חייב',
      rows: [
        ['סך החוב הפתוח', `<b>${moneyCell(totals.total)}</b>`],
        [isCustomers ? 'לקוחות' : 'ספקים', String(totals.count)],
      ],
    },
    {
      title: 'לפי גיל',
      rows: BUCKETS.map((bucket): [string, string] => [BUCKET_LABEL[bucket.id], moneyCell(totals.buckets[bucket.id])]),
    },
  ]);
}

function nameCell(row: AgingRow): string {
  if (row.sub === '') {
    return esc(row.name);
  }

  return `${esc(row.name)}<div class="sub">${esc(row.sub)}</div>`;
}

function tableOf(input: AgingSheetInput): string {
  const isCustomers: boolean = input.side === AgingSide.Customers;
  const bucketColumns: SheetColumn<AgingRow>[] = BUCKETS.map((bucket) => ({
    header: BUCKET_LABEL[bucket.id],
    width: 12,
    isNumber: true,
    cell: (row: AgingRow): string => moneyOrDash(row.buckets[bucket.id]),
  }));
  const columns: SheetColumn<AgingRow>[] = [
    { header: isCustomers ? 'לקוח' : 'ספק', width: 26, cell: nameCell },
    ...bucketColumns,
    { header: 'סך הכל', width: 13, isNumber: true, cell: (row) => `<b>${moneyCell(row.total)}</b>` },
    { header: 'החוב הוותיק', width: 13, cell: (row) => `${Math.max(0, row.oldest)} ימים` },
  ];
  const footer: string[] = [
    'סה״כ',
    ...BUCKETS.map((bucket) => moneyCell(input.totals.buckets[bucket.id])),
    moneyCell(input.totals.total),
    '',
  ];
  const title: string = isCustomers ? 'לקוחות עם חוב פתוח' : 'ספקים עם יתרה';
  const emptyText: string = isCustomers ? 'אין חובות פתוחים של לקוחות' : 'אין יתרות פתוחות לספקים';

  return sectionHtml(title, input.rows.length, tableHtml(columns, input.rows, footer), emptyText);
}

function agingSheet(input: AgingSheetInput): ReportSheet {
  const note: string = input.side === AgingSide.Customers
    ? 'גיל החוב נספר מהיום שבו העבודה הסתיימה ועד היום.'
    : 'גיל החוב נספר ממועד הפירעון של החשבונית ועד היום.';

  return {
    name: REPORT_NAME,
    filters: filterLines(input),
    body: summaryHtml(input) + tableOf(input),
    note,
  };
}

/** Gives the body of the sheet. Separate from the window, thus a test can read it. */
export function agingReportHtml(input: AgingSheetInput): string {
  return reportSheetHtml(agingSheet(input));
}

/** Opens the sheet in its own window. False means that the browser blocked the window. */
export function printAgingReport(input: AgingSheetInput): boolean {
  const range: DateRange | null = isRangeSet(input.range) ? input.range : null;

  return printReportSheet(sheetTitle(REPORT_NAME, range), agingSheet(input));
}
