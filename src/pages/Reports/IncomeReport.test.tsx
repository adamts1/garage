// @vitest-environment jsdom
import type { Invoice } from '@garage/shared';
import { configureStore } from '@reduxjs/toolkit';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The dates are fixed in "all periods", thus the test does not depend on the clock.
 */
function makeDocument(override: Partial<Invoice>): Invoice {
  return {
    id: 'doc',
    ticketId: null,
    ticketKey: null,
    docType: 'invoice_receipt',
    provider: 'icount',
    docnum: '1',
    allocationNumber: null,
    pdfUrl: null,
    issuedAt: '2026-08-05T10:00:00.000Z',
    customerName: 'דנה',
    customerIdNumber: null,
    customerAddress: null,
    customerPhone: null,
    lines: [],
    subtotal: 100,
    vatRate: 0.18,
    vat: 18,
    total: 118,
    payMethod: 'cash',
    payReference: null,
    payments: null,
    vehicle: null,
    status: 'issued',
    cancelledBy: null,
    creditsInvoiceId: null,
    paysInvoiceId: null,
    refundParts: null,
    createdAt: '2026-08-05T10:00:00.000Z',
    ...override,
  };
}

const INVOICES: Invoice[] = [
  makeDocument({
    id: 'paid-split',
    docnum: '101',
    payMethod: null,
    total: 300,
    payments: [
      { method: 'cash', amount: 100 },
      { method: 'card', amount: 200 },
    ],
  }),
  makeDocument({
    id: 'open',
    docnum: '102',
    docType: 'tax_invoice',
    payMethod: null,
    customerName: 'יוסי',
    total: 500,
  }),
  makeDocument({
    id: 'note',
    docnum: '103',
    docType: 'credit_note',
    payMethod: null,
    total: 50,
    creditsInvoiceId: 'paid-split',
    refundParts: [{ method: 'cash', amount: 50 }],
  }),
];

vi.mock('../../lib/supabase', () => ({ isConfigured: true }));
vi.mock('@garage/shared', async (importActual) => ({
  ...(await importActual<typeof import('@garage/shared')>()),
  listInvoices: vi.fn(async () => INVOICES),
  subscribeToInvoices: vi.fn(() => () => {}),
}));

await import('../../i18n');
const { default: IncomeReport } = await import('./IncomeReport');
const { default: toast } = await import('../../store/toastSlice');

afterEach(cleanup);

async function renderReport(): Promise<void> {
  render(
    <Provider store={configureStore({ reducer: { toast } })}>
      <IncomeReport />
    </Provider>,
  );

  fireEvent.change(screen.getByLabelText('תקופה'), { target: { value: 'all' } });
  await screen.findByText('יוסי');
}

function sectionOf(title: string): HTMLElement {
  const heading: HTMLElement = screen.getByText(title);
  const section: HTMLElement | null = heading.closest('section');

  if (section === null) {
    throw new Error(`no section for ${title}`);
  }

  return section;
}

describe('the income report', () => {
  it('splits the money that arrived by payment method', async () => {
    await renderReport();
    const methods: HTMLElement = sectionOf('הכנסות לפי אמצעי תשלום');

    expect(within(methods).getByText('מזומן')).toBeTruthy();
    expect(within(methods).getByText('כרטיס אשראי')).toBeTruthy();
    expect(within(methods).getByText('₪300.00')).toBeTruthy();
    expect(within(methods).getAllByText('₪50.00').length).toBeGreaterThan(0);
  });

  it('shows the tax invoice on open account with its balance', async () => {
    await renderReport();
    const openInvoices: HTMLElement = sectionOf('חשבוניות מס (חשבון פתוח)');

    expect(within(openInvoices).getByText('יוסי')).toBeTruthy();
    expect(within(openInvoices).getAllByText('₪500.00').length).toBeGreaterThan(0);
  });

  it('shows the credit note under the bill that it corrects, with the refund method', async () => {
    await renderReport();
    const receipts: HTMLElement = sectionOf('קבלות וחשבוניות מס-קבלה');

    expect(within(receipts).getByText(/חשבונית זיכוי 103/)).toBeTruthy();
    expect(within(receipts).getByText('הוחזר: מזומן')).toBeTruthy();
  });

  it('opens the printed sheet', async () => {
    await renderReport();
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

    expect(open).toHaveBeenCalledOnce();
    expect(written[0]).toContain('דוח הכנסות');
    expect(written[0]).toContain('חשבוניות מס (חשבון פתוח)');
    open.mockRestore();
  });
});
