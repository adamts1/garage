// @vitest-environment jsdom
import type { Invoice, Ticket } from '@garage/shared';
import { configureStore } from '@reduxjs/toolkit';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* A fully credited ticket is a closed record (2026-12-06): it stays in שולם,
   everything on it is frozen but the internal notes, and nothing on it offers
   to charge or message the customer again. And a paid ticket that has aged
   into the archive can be put back on the board for the day. */

const issueInvoice = vi.fn();
const creditInvoice = vi.fn();
const listInvoices = vi.fn();
/* Crediting is an admin's call, and the page hides the button from anybody
   else. Admin by default here; the last case below turns it off. */
const isGarageAdmin = vi.fn(() => true);

/* Cards charged for the ticket that no document records — none, unless a
   test says otherwise. */
const unclaimedCardPayments = vi.fn(async (): Promise<unknown[]> => []);

vi.mock('@garage/shared', async (importActual) => {
  const actual = await importActual<typeof import('@garage/shared')>();
  return {
    ...actual,
    garageName: () => 'מוסך הבדיקה',
    listTicketPhotos: vi.fn(async () => []),
    subscribeToTicketPhotos: vi.fn(() => () => {}),
    listWorkDefs: vi.fn(async () => []),
    listItems: vi.fn(async () => []),
    /* The screen asks for one ticket's documents; serve them out of the same list. */
    listTicketInvoices: async (k: string) => ((await listInvoices()) as { ticketKey: string | null }[]).filter((i) => i.ticketKey === k),
    issueInvoice: (...a: unknown[]) => issueInvoice(...a),
    unclaimedCardPayments: () => unclaimedCardPayments(),
    creditInvoice: (...a: unknown[]) => creditInvoice(...a),
    /* Not paid by a card the clearing provider charged: no refund to offer. */
    cardRefundable: vi.fn(async () => null),
    isGarageAdmin: () => isGarageAdmin(),
    subscribeToInvoices: vi.fn(() => () => {}),
    // The page reads the ticket's customer record to show (and warn about) the ת״ז.
    getCustomer: vi.fn(async () => null),
    customersWithPhone: vi.fn(async () => []),
    updateCustomer: vi.fn(async () => {}),
    subscribeToTable: vi.fn(() => () => {}),
  };
});

await import('../../i18n');
const { default: TicketPage } = await import('./TicketPage');
const { CatalogProvider } = await import('../../features/catalog');
const { ModalHost } = await import('../../components/Modal');
const { default: modal } = await import('../../store/modalSlice');
const { default: toast } = await import('../../store/toastSlice');

const ticket = (over: Partial<Ticket> = {}): Ticket =>
  ({
    k: 'GAR-7', st: 'paid', paid: true, type: 'job', epic: 'service', prio: 'med', pts: 3,
    who: null, job: 'W-7', title: 'טיפול', plate: '12-345-67', car: 'טויוטה',
    customer: 'דנה כהן', amount: 1180, done: 0, subtasks: [], due: '-', flags: [],
    works: [{ uid: 'w1', code: 'SRV', name: 'טיפול', labor: 1000, hours: 1, items: [] }],
    ...over,
  }) as Ticket;

const invoice = (over: Partial<Invoice> = {}): Invoice =>
  ({
    id: 'inv1', ticketKey: 'GAR-7', docType: 'invoice_receipt', status: 'issued',
    docnum: '20451', allocationNumber: null, pdfUrl: null, provider: 'icount',
    issuedAt: '2026-08-01T00:00:00Z', customerName: 'דנה כהן', lines: [],
    subtotal: 1000, vatRate: 0.18, vat: 180, total: 1180,
    ...over,
  }) as Invoice;

const saveTicket = vi.fn(async (_t: Ticket) => {});

const renderPage = async (t: Ticket = ticket()) => {
  const store = configureStore({ reducer: { toast, modal } });
  render(
    <StrictMode>
      <Provider store={store}>
        <CatalogProvider>
          <TicketPage
            ticket={t}
            saveTicket={saveTicket}
            workers={[]}
            workerChips={{} as never}
            onBack={() => {}}
            onCancelTicket={async () => {}}
          />
          {/* The issue dialog and the cancel prompt now come from the registry,
              so the host has to be mounted for either to appear at all. */}
          <ModalHost />
        </CatalogProvider>
      </Provider>
    </StrictMode>,
  );
  // let the photo + invoice effects settle
  await act(async () => { await Promise.resolve(); });
};

beforeEach(() => {
  issueInvoice.mockReset().mockResolvedValue(invoice());
  creditInvoice.mockReset().mockResolvedValue({
    note: invoice({ id: 'note1', docType: 'credit_note', docnum: '3001', total: 1180 }),
    cancelled: true,
    remaining: 0,
  });
  listInvoices.mockReset().mockResolvedValue([]);
  isGarageAdmin.mockReturnValue(true);
  saveTicket.mockClear();
});

afterEach(cleanup);

const lastSaved = () => saveTicket.mock.calls[saveTicket.mock.calls.length - 1][0];

describe('a full credit', () => {
  beforeEach(() => { listInvoices.mockResolvedValue([invoice()]); });

  /* It used to send the ticket back to מוכן, to be worked on and billed again. */
  it('keeps the ticket in שולם and no longer paid', async () => {
    await renderPage();
    await act(async () => { screen.getByText(/זכה לקוח/).click(); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { screen.getByText(/הפק חשבונית זיכוי/).click(); });
    await act(async () => { await Promise.resolve(); });

    expect(creditInvoice).toHaveBeenCalledTimes(1);
    expect(lastSaved()).toMatchObject({ st: 'paid', paid: false });
  });

  /* An open חשבונית מס credited in full closes the ticket too. */
  it('closes a ticket that was waiting for its money', async () => {
    listInvoices.mockResolvedValue([invoice({ docType: 'tax_invoice' })]);
    await renderPage(ticket({ st: 'done', paid: false }));
    await act(async () => { screen.getByText(/זכה לקוח/).click(); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { screen.getByText(/הפק חשבונית זיכוי/).click(); });
    await act(async () => { await Promise.resolve(); });

    expect(lastSaved()).toMatchObject({ st: 'paid', paid: false });
  });
});

describe('a fully credited ticket', () => {
  beforeEach(() => {
    listInvoices.mockResolvedValue([
      invoice({ status: 'cancelled' }),
      invoice({ id: 'note1', docType: 'credit_note', docnum: '3001', total: 1180, creditsInvoiceId: 'inv1' }),
    ]);
  });
  const open = () => renderPage(ticket({ st: 'paid', paid: false, doc: 'חשבונית מס-קבלה' }));

  it('says it was credited and is closed', async () => {
    await open();
    expect(screen.getByText(/החשבונית זוכתה במלואה \(חשבונית זיכוי 3001\)/)).toBeTruthy();
    expect(screen.getByText('זוכה במלואו')).toBeTruthy();
  });

  it('offers no charge, no credit and no WhatsApp', async () => {
    await open();
    expect(screen.queryByText(/גבה תשלום|סגור כרטיס וחייב לקוח|שולם · הכרטיס סגור/)).toBeNull();
    expect(screen.queryByText(/זכה לקוח/)).toBeNull();
    expect(document.querySelector('.btn.whatsapp')).toBeNull();
  });

  it('freezes the vehicle, the works and the assignment', async () => {
    await open();
    expect((screen.getByLabelText('מספר רישוי') as HTMLInputElement).disabled).toBe(true);
    expect((document.querySelector('#tp-works fieldset') as HTMLFieldSetElement).disabled).toBe(true);
    expect((screen.getByLabelText(/שיוך|עובד/) as HTMLSelectElement).disabled).toBe(true);
  });

  it('still takes an internal note', async () => {
    await open();
    const notes = document.querySelector('textarea.note-box') as HTMLTextAreaElement;
    expect(notes.disabled).toBe(false);
    await act(async () => { fireEvent.change(notes, { target: { value: 'הלקוח התקשר' } }); });
    await act(async () => { screen.getByText(/^שמור/).click(); });
    await act(async () => { await Promise.resolve(); });
    expect(lastSaved()).toMatchObject({ notes: 'הלקוח התקשר', st: 'paid' });
  });
});

describe('putting an archived ticket back on the board', () => {
  const yesterday = new Date(Date.now() - 36 * 3600 * 1000).toISOString();

  it('is offered on a paid ticket in the archive, and stamps the restore', async () => {
    await renderPage(ticket({ paidAt: yesterday, restoredAt: null, boardHidden: true }));
    await act(async () => { screen.getByText('החזר ללוח מהארכיון').click(); });
    await act(async () => { await Promise.resolve(); });

    const saved = lastSaved();
    expect(saved.restoredAt).toBeTruthy();
    expect(saved.boardHidden).toBe(false);
    expect(saved.st).toBe('paid');
    expect(saved.paidAt).toBe(yesterday);
  });

  it('is not offered on a ticket still on the board', async () => {
    await renderPage(ticket({ paidAt: new Date().toISOString() }));
    expect(screen.queryByText('החזר ללוח מהארכיון')).toBeNull();
    expect(screen.getByText('הסתר מהלוח')).toBeTruthy();
  });

  it('is not offered on a cancelled ticket', async () => {
    await renderPage(ticket({ st: 'cancelled', paidAt: yesterday, cancelledAt: yesterday, cancelReason: 'x' }));
    expect(screen.queryByText('החזר ללוח מהארכיון')).toBeNull();
  });
});
