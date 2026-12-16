import { describe, expect, it } from 'vitest';
import { agingReportHtml } from './agingReportDoc';
import { AgingSide, type AgingRow } from './agingRollUp';
import { customerReportHtml } from './customerReportDoc';
import { obligoReportHtml } from './obligoReportDoc';
import { ObligoGrouping } from './obligoRollUp';
import { periodLabel, sheetTitle } from './reportSheet';

const NO_DATES = { from: '', to: '' };

describe('the shared sheet parts', () => {
  it('writes the period with days first', () => {
    expect(periodLabel({ from: '2026-08-01', to: '2026-08-31' })).toBe('01/08/2026 - 31/08/2026');
    expect(periodLabel(NO_DATES)).toBe('כל התקופות');
  });

  /** A slash is not possible in a file name, thus the title uses dots. */
  it('gives a title that can be a file name', () => {
    expect(sheetTitle('דוח אובליגו', { from: '2026-08-01', to: '' })).toBe('דוח אובליגו 01.08.2026 - היום');
    expect(sheetTitle('דוח לקוחות', null)).toBe('דוח לקוחות');
  });
});

describe('the obligo sheet', () => {
  const input = {
    grouping: ObligoGrouping.Supplier,
    supplierNames: ['ספק <א>'],
    range: { from: '2026-08-01', to: '2026-08-31' },
    totals: { outstanding: 1180, overdue: 0, onFutureCheques: 0, suppliers: 1 },
    supplierRows: [{ supplierId: 'a', supplier: 'ספק <א>', count: 1, total: 1180, oldestDue: '2026-08-10', overdue: 0 }],
    monthRows: [{ month: '2026-08', count: 1, total: 1180, onCheques: 0 }],
  };

  it('tells the filters and lists the rows of the grouping on the screen', () => {
    const html: string = obligoReportHtml(input);

    expect(html).toContain('ספק: ספק &lt;א&gt;');
    expect(html).toContain('מועד תשלום: 01/08/2026 - 31/08/2026');
    expect(html).toContain('פירוט לפי ספק');
    expect(html).not.toContain('פירוט לפי חודש');
    expect(html).not.toContain('<א>');
  });

  it('lists the months when the grouping is by month', () => {
    const html: string = obligoReportHtml({ ...input, grouping: ObligoGrouping.Month, supplierNames: [] });

    expect(html).toContain('כל הספקים');
    expect(html).toContain('פירוט לפי חודש');
    expect(html).toContain('2026-08');
  });

  it('names all the selected suppliers', () => {
    const html: string = obligoReportHtml({ ...input, supplierNames: ['ספק א', 'ספק ב'] });

    expect(html).toContain('ספקים: ספק א, ספק ב');
  });
});

describe('the aging sheet', () => {
  const row: AgingRow = {
    id: 'c1',
    name: 'דנה',
    sub: '0501234567',
    total: 500,
    buckets: { current: 0, thirty: 0, sixty: 0, ninety: 500 },
    oldest: 120,
  };

  it('tells which date the filter reads, for each side', () => {
    const range = { from: '2026-01-01', to: '' };
    const customers: string = agingReportHtml({ side: AgingSide.Customers, range, rows: [row], totals: { total: 500, buckets: row.buckets, count: 1 } });
    const suppliers: string = agingReportHtml({ side: AgingSide.Suppliers, range, rows: [], totals: { total: 0, buckets: { current: 0, thirty: 0, sixty: 0, ninety: 0 }, count: 0 } });

    expect(customers).toContain('סיום העבודה: 01/01/2026 - היום');
    expect(customers).toContain('120 ימים');
    expect(customers).toContain('0501234567');
    expect(suppliers).toContain('מועד הפירעון: 01/01/2026 - היום');
    expect(suppliers).toContain('אין יתרות פתוחות לספקים');
  });
});

describe('the customer sheet', () => {
  it('tells the filters that are set and lists the customers', () => {
    const html: string = customerReportHtml({
      query: 'דנה',
      status: 'all',
      docFilter: 'open',
      rows: [{ name: 'דנה', phone: '', id: 'c1', tickets: 2, net: 100, vat: 18, gross: 118, balance: 118, avg: 59 }],
      totals: { gross: 118, net: 100, vat: 18, count: 2, customers: 1, avg: 59 },
    });

    expect(html).toContain('חיפוש: דנה');
    expect(html).toContain('מסמך: חשבונית מס (חיוב פתוח)');
    expect(html).not.toContain('סטטוס:');
    expect(html).toContain('פירוט לפי לקוח');
  });
});
