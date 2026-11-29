import { strFromU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildSheets, excelDate, expensesXlsx, type ExpenseRow } from './expensesXlsx';

const row = (over: Partial<ExpenseRow>): ExpenseRow => ({
  expense_date: '2026-10-05',
  supplier_name: 'ספק',
  supplier_tax_id: '515555555',
  reference: '1001',
  category: 'חלפים',
  description: null,
  lines: [],
  subtotal: '100.00',
  vat: '18.00',
  total: '118.00',
  paid: false,
  cheque_number: null,
  cheque_date: null,
  ...over,
});

const period = { start: '2026-10-01', end: '2026-10-31' };

describe('expenses.xlsx', () => {
  it('dates are real spreadsheet dates', () => {
    expect(excelDate('1900-03-01')).toBe(61);
    expect(excelDate('2026-10-05')).toBe(46300);
  });

  it('one row per expense, sorted by date, with a total that adds up', () => {
    const [main, byCat] = buildSheets([
      row({ expense_date: '2026-10-20', supplier_name: 'ב', subtotal: 50, vat: 9, total: 59, category: 'שמנים ונוזלים' }),
      row({ expense_date: '2026-10-02', supplier_name: 'א', description: null, lines: [{ desc: 'פילטר', qty: 2, unit_price: 25 }] }),
    ], period);

    expect(main.rows.map((r) => r[1])).toEqual(['א', 'ב']);
    expect(main.rows[0][5]).toBe('פילטר ×2');
    expect(main.totals!.slice(6, 9)).toEqual([150, 27, 177]);
    expect(byCat.rows).toEqual([
      ['חלפים', 1, 100, 18, 118],
      ['שמנים ונוזלים', 1, 50, 9, 59],
    ]);
    expect(byCat.totals).toEqual(['סה״כ', 2, 150, 27, 177]);
  });

  it('an empty period says so rather than looking unfinished', () => {
    const [main] = buildSheets([], period);
    expect(main.rows).toHaveLength(1);
    expect(main.rows[0][1]).toBe('אין הוצאות בתקופה זו');
  });

  it('is a workbook Excel can open: right to left, escaped, two sheets', () => {
    const bytes = expensesXlsx([row({ supplier_name: 'כהן & בניו <בע"מ>' })], period, (f) => zipSync(f));
    const parts = unzipSync(bytes);
    expect(Object.keys(parts).sort()).toEqual([
      '[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml',
      'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml',
    ]);
    const sheet1 = strFromU8(parts['xl/worksheets/sheet1.xml']);
    expect(sheet1).toContain('rightToLeft="1"');
    expect(sheet1).toContain('כהן &amp; בניו &lt;בע&quot;מ&gt;');
    expect(sheet1).toContain('<v>46300</v>');
    expect(strFromU8(parts['xl/workbook.xml'])).toContain('name="לפי קטגוריה"');
  });
});
