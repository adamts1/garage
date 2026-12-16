// @vitest-environment jsdom
import type { SupplierExpense } from '@garage/shared';
import { configureStore } from '@reduxjs/toolkit';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';

function makeBill(override: Partial<SupplierExpense>): SupplierExpense {
  return {
    id: 'bill',
    supplierId: 'a',
    supplierName: 'אלון חלפים',
    date: '2026-08-01',
    description: null,
    category: null,
    reference: null,
    lines: [],
    subtotal: 100,
    vatRate: 0.18,
    vat: 18,
    total: 118,
    paid: false,
    dueDate: '2026-08-10',
    chequeNumber: null,
    chequeDate: null,
    source: 'manual',
    scanId: null,
    provider: 'icount',
    providerExpenseId: null,
    syncStatus: 'synced',
    syncError: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    ...override,
  };
}

/**
 * Thirty suppliers with one bill each, and one more bill of the first supplier in July.
 * Thirty rows fill more than one page of 25 rows.
 */
const BILLS: SupplierExpense[] = [
  ...Array.from({ length: 30 }, (_, index) => makeBill({
    id: `bill-${index}`,
    supplierId: `supplier-${index}`,
    supplierName: `ספק ${index + 1}`,
    total: 1000 + index,
  })),
  makeBill({
    id: 'july',
    supplierId: 'supplier-0',
    supplierName: 'ספק 1',
    dueDate: '2026-07-05',
    total: 5000,
  }),
];

vi.mock('../../lib/supabase', () => ({ isConfigured: true }));
vi.mock('@garage/shared', async (importActual) => ({
  ...(await importActual<typeof import('@garage/shared')>()),
  listExpenses: vi.fn(async () => BILLS),
  subscribeToExpenses: vi.fn(() => () => {}),
}));

await import('../../i18n');
const { default: ObligoReport } = await import('./ObligoReport');
const { default: toast } = await import('../../store/toastSlice');

afterEach(cleanup);

async function renderReport(): Promise<void> {
  render(
    <Provider store={configureStore({ reducer: { toast } })}>
      <ObligoReport />
    </Provider>,
  );

  await screen.findAllByText('₪6,000.00');
}

/**
 * The supplier names are also in the supplier filter.
 * Thus a test looks for a name only inside the table.
 */
function table(): HTMLElement {
  return screen.getByRole('table');
}

/** Opens the printed sheet and gives its HTML. */
function printSheet(): string {
  const written: string[] = [];
  const fakeWindow = {
    document: {
      title: '',
      write: (html: string): void => {
        written.push(html);
      },
      close: (): void => {},
    },
  };
  const open = vi.spyOn(window, 'open').mockReturnValue(fakeWindow as unknown as Window);

  fireEvent.click(screen.getByText('דוח PDF'));
  open.mockRestore();

  return written[0];
}

describe('the obligo report', () => {
  it('shows one page of rows on the screen and prints all the rows', async () => {
    await renderReport();

    expect(within(table()).getByText('ספק 30')).toBeTruthy();
    expect(within(table()).queryByText('ספק 2')).toBeNull();

    const html: string = printSheet();

    expect(html).toContain('ספק 2<');
    expect(html).toContain('ספק 30');
  });

  it('filters by supplier and by dates together', async () => {
    await renderReport();

    fireEvent.change(screen.getByLabelText('ספקים'), { target: { value: 'ספק 1' } });
    fireEvent.click(await screen.findByRole('option', { name: 'ספק 1' }));
    fireEvent.change(screen.getByLabelText('מועד תשלום מתאריך'), { target: { value: '2026-08-01' } });

    expect(within(table()).queryByText('ספק 30')).toBeNull();
    expect(within(table()).getByText('ספק 1')).toBeTruthy();
    expect(within(table()).getAllByText('₪1,000.00').length).toBeGreaterThan(0);
    expect(screen.queryByText('₪6,000.00')).toBeNull();

    const html: string = printSheet();

    expect(html).toContain('ספק: ספק 1');
    expect(html).toContain('מועד תשלום: 01/08/2026 - היום');
  });

  it('filters by several suppliers', async () => {
    await renderReport();

    const input: HTMLElement = screen.getByLabelText('ספקים');

    fireEvent.change(input, { target: { value: 'ספק 30' } });
    fireEvent.click(await screen.findByRole('option', { name: 'ספק 30' }));
    fireEvent.change(input, { target: { value: 'ספק 29' } });
    fireEvent.click(await screen.findByRole('option', { name: 'ספק 29' }));

    expect(within(table()).getByText('ספק 30')).toBeTruthy();
    expect(within(table()).getByText('ספק 29')).toBeTruthy();
    expect(within(table()).queryByText('ספק 1')).toBeNull();
    expect(printSheet()).toContain('ספקים: ספק 30, ספק 29');
  });

  it('has no export to Excel', async () => {
    await renderReport();

    expect(screen.queryByText('ייצוא לאקסל')).toBeNull();
  });
});
