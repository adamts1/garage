// @vitest-environment jsdom

/* The document follows the money.
 *
 * The close-and-charge drawer has told the advisor "יופק חשבונית מס-קבלה" and
 * "המסמך יישלח ללקוח בסיום התהליך" since it was written, and for just as long
 * nothing issued anything: the ticket went to שולם and the document was a
 * separate trip back into the ticket, made from memory. A garage that collected
 * on Friday and remembered on Monday had a week of takings with no documents
 * behind them.
 *
 * What is pinned here is the join between the two: that closing a ticket issues
 * the document the drawer named, and that the payment decides only WHICH one —
 * a מס-קבלה for money that arrived, a חשבונית מס for money that has not. The
 * cases where nothing can be issued matter most: the close is already recorded
 * by then, so neither a missing provider nor a refusing one may be allowed to
 * look like the close itself failed.
 */

import type { Invoice, Ticket } from '@garage/shared';
import { configureStore } from '@reduxjs/toolkit';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const issueInvoice = vi.fn();
const invoicingActive = vi.fn();
const listInvoices = vi.fn();
const collectInvoice = vi.fn();

/* Cards charged for the ticket that no document records — none, unless a
   test says otherwise. */
const unclaimedCardPayments = vi.fn(async (): Promise<unknown[]> => []);
/* Cash, Bit, cheques taken for the visit and on no document — none, unless a
   test says otherwise. And what the close writes there. */
const pendingPayments = vi.fn(async (): Promise<unknown[]> => []);
const setPendingPayments = vi.fn(async () => {});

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
    subscribeToInvoices: vi.fn(() => () => {}),
    updateCustomer: vi.fn(async () => {}),
    subscribeToTable: vi.fn(() => () => {}),
    isGarageAdmin: () => true,
    issueInvoice: (...a: unknown[]) => issueInvoice(...a),
    unclaimedCardPayments: () => unclaimedCardPayments(),
    pendingPayments: () => pendingPayments(),
    setPendingPayments: (...a: unknown[]) => setPendingPayments(...(a as [])),
    collectInvoice: (...a: unknown[]) => collectInvoice(...a),
    invoicingActive: () => invoicingActive(),
    /* No clearing provider: the card method records a card taken on a
       terminal of its own, as these tests have always assumed. */
    cardPaymentsActive: vi.fn(async () => actual.DEFAULT_CARD_SETTINGS),
  };
});

await import('../../i18n');
const { default: TicketPage } = await import('./TicketPage');
const { CatalogProvider } = await import('../../features/catalog');
const { ModalHost } = await import('../../components/Modal');
const { default: modal } = await import('../../store/modalSlice');
const { default: toast } = await import('../../store/toastSlice');

/* Finished but unpaid — the only state the close-and-charge button is offered
   in. A settled ticket disables it. */
const ticket = (over: Partial<Ticket> = {}): Ticket =>
  ({
    k: 'GAR-7', st: 'done', paid: false, type: 'job', epic: 'service', prio: 'med', pts: 3,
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
  }) as unknown as Invoice;

const renderPage = async (saveTicket: (t: Ticket) => Promise<void> = async () => {}) => {
  const store = configureStore({ reducer: { toast, modal } });
  render(
    <Provider store={store}>
      <CatalogProvider>
        <TicketPage
          ticket={ticket()}
          saveTicket={saveTicket}
          workers={[]}
          workerChips={{} as never}
          onBack={() => {}}
          onCancelTicket={async () => {}}
        />
        <ModalHost />
      </CatalogProvider>
    </Provider>,
  );
  await act(async () => { await Promise.resolve(); });
  return store;
};

/* The drawer is three steps and two timers — a stand-in for the terminal
   round-trip, and a success screen that shows before it hands its answer back.
   Both are stepped through here rather than waited on. */
const closeAndCharge = async (method: string) => {
  await act(async () => { screen.getByText(/גבה תשלום|סגור כרטיס וחייב לקוח/).click(); });

  /* Scoped to the drawer. The page underneath carries its own summary <aside>
     and its own "גבה" button, so an unscoped query matches both — and the page's
     aside comes first in the DOM. The drawer is the one the modal host appended
     last. */
  const drawer = () => {
    const asides = document.querySelectorAll('aside');
    return within(asides[asides.length - 1] as HTMLElement);
  };

  await act(async () => { drawer().getByText(method).click(); });      // step 1
  await act(async () => { drawer().getByText('המשך').click(); });      // → step 2
  await act(async () => { drawer().getByText('המשך').click(); });      // → step 3
  await act(async () => { drawer().getByText(/^גבה |^סגור כרטיס$/).click(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(900); });   // "charging"
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });  // success screen
  await act(async () => { await Promise.resolve(); });
};

/* The close drawer again, with the amount on step 2 typed down to part of the
   bill. The input is the only one on that step whose label names money taken. */
const closeAndChargePart = async (method: string, amount: string) => {
  await act(async () => { screen.getByText(/גבה תשלום|סגור כרטיס וחייב לקוח/).click(); });
  const drawer = () => {
    const asides = document.querySelectorAll('aside');
    return within(asides[asides.length - 1] as HTMLElement);
  };

  await act(async () => { drawer().getByText(method).click(); });
  await act(async () => { drawer().getByText('המשך').click(); });
  await act(async () => {
    fireEvent.change(drawer().getByLabelText(/סכום שהתקבל/), { target: { value: amount } });
  });
  await act(async () => { drawer().getByText('המשך').click(); });
  await act(async () => { drawer().getByText(/^גבה /).click(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(900); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  await act(async () => { await Promise.resolve(); });
};

/* The same drawer, opened on a bill instead of a job. Only the last button
   differs — it offers to issue the receipt rather than to close the ticket. */
const collectThroughDrawer = async (method: string) => {
  await act(async () => { screen.getByText('גבה תשלום').click(); });

  const drawer = () => {
    const asides = document.querySelectorAll('aside');
    return within(asides[asides.length - 1] as HTMLElement);
  };

  await act(async () => { drawer().getByText(method).click(); });
  await act(async () => { drawer().getByText('המשך').click(); });
  await act(async () => { drawer().getByText('המשך').click(); });
  await act(async () => { drawer().getByText(/^הפק קבלה/).click(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(900); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  await act(async () => { await Promise.resolve(); });
};

/* The drawer the modal host appended last — the one on screen. */
const drawer = () => {
  const asides = document.querySelectorAll('aside');
  return within(asides[asides.length - 1] as HTMLElement);
};

/* One more round of the collect drawer, while it is already open: a method,
   optionally a part amount, and the last button — "רשום תשלום" on a part,
   "הפק קבלה" once the round settles the bill. */
const payRound = async (method: string, amount?: string) => {
  await act(async () => { drawer().getByText(method).click(); });
  await act(async () => { drawer().getByText('המשך').click(); });
  if (amount) {
    await act(async () => {
      fireEvent.change(drawer().getByLabelText(/סכום שהתקבל/), { target: { value: amount } });
    });
  }
  await act(async () => { drawer().getByText('המשך').click(); });
  await act(async () => { drawer().getByText(/^(רשום תשלום|הפק קבלה)/).click(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(900); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  await act(async () => { await Promise.resolve(); });
};

/* Ends the visit's payments with money still owed: the footer button that
   replaces "ביטול" once something has been taken. */
const finish = async () => {
  await act(async () => { drawer().getByText(/^סיים/).click(); });
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
};

const toasts = (store: ReturnType<typeof configureStore>) =>
  (store.getState() as { toast: { items: Array<{ key: string }> } }).toast.items.map((x) => x.key);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  issueInvoice.mockReset().mockResolvedValue(invoice());
  invoicingActive.mockReset().mockResolvedValue(true);
  listInvoices.mockReset().mockResolvedValue([]);
  collectInvoice.mockReset().mockResolvedValue({ receipt: invoice({ docType: 'receipt' }), owed: 0 });
});

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('unsaved edits when closing', () => {
  /* The card is charged from inside the drawer, and the server prices that
     charge from the STORED ticket. A work added and not saved used to reach
     it as a ticket with nothing on it: "no priced works", under a drawer that
     showed the sum. So the draft is saved first, before the drawer opens. */
  it('saves them before the drawer opens', async () => {
    const saveTicket = vi.fn(async (_t: Ticket) => {});
    await renderPage(saveTicket);
    const notes = document.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => { fireEvent.change(notes, { target: { value: 'נוסף לפני התשלום' } }); });
    await act(async () => { screen.getByText(/גבה תשלום|סגור כרטיס וחייב לקוח/).click(); });

    expect(saveTicket).toHaveBeenCalledTimes(1);
    expect(saveTicket.mock.calls[0][0].notes).toBe('נוסף לפני התשלום');
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  });
});

describe('taking a payment', () => {
  it('issues the invoice-receipt, without asking a second time', async () => {
    await renderPage();
    await closeAndCharge('מזומן');

    expect(issueInvoice).toHaveBeenCalledTimes(1);
    expect(issueInvoice).toHaveBeenCalledWith('GAR-7', 'invoice_receipt');
  });

  /* The confirmation dialog belongs to the button, not to this path: the person
     has just worked through three steps of a drawer that names the document
     twice and ends on "גבה ₪1,180". Asking again would be asking whether they
     meant the thing they just did. */
  it('does not put the issue dialog in the way', async () => {
    await renderPage();
    await closeAndCharge('מזומן');

    expect(screen.queryByText(/אינו ניתן למחיקה/)).toBeNull();
  });

  it('says the payment landed and what document came of it', async () => {
    const store = await renderPage();
    await closeAndCharge('מזומן');

    expect(toasts(store)).toContain('ticket.paymentTaken');
    expect(toasts(store)).toContain('invoiceIssue.issued');
  });
});

/* The document is built by the server from the stored row, so the close has to
   be stored before anything is issued. The save used to report success at once
   and write in the background: on a slow line the invoice could be built from
   the works as they were before this visit's last part, and a save that failed
   outright still went on to issue — a legal document for a ticket nobody had
   saved, and the part gone from the screen after the next refresh. */
describe('the save underneath the close', () => {
  it('issues nothing when the save fails', async () => {
    const store = await renderPage(async () => { throw new Error('network down'); });
    await closeAndCharge('מזומן');

    expect(issueInvoice).not.toHaveBeenCalled();
    expect(toasts(store)).not.toContain('ticket.saved');
    expect(toasts(store)).not.toContain('ticket.paymentTaken');
  });

  it('waits for the save to land before issuing', async () => {
    let land!: () => void;
    const saveTicket = vi.fn((_: Ticket) => new Promise<void>((resolve) => { land = resolve; }));
    await renderPage(saveTicket);
    await closeAndCharge('מזומן');

    expect(saveTicket).toHaveBeenCalledWith(expect.objectContaining({ st: 'paid', paid: true }));
    expect(issueInvoice).not.toHaveBeenCalled();

    await act(async () => { land(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });

    expect(issueInvoice).toHaveBeenCalledTimes(1);
    expect(issueInvoice).toHaveBeenCalledWith('GAR-7', 'invoice_receipt');
  });
});

/* An open charge is not a payment — but it is still billed, and the drawer says
   so three times over: on the collect step, in the summary, and on the success
   screen, all of them reading "יופק חשבונית מס (חיוב פתוח)".

   This used to assert that nothing was issued, which is what the code did and
   the opposite of what those three screens promised. The debt side had the same
   backlog the paid side had — jobs closed against a customer's account with no
   invoice behind them, and output VAT owed on none of them. So what is pinned
   now is that the payment decides WHICH document, never whether there is one. */
describe('closing with an open balance', () => {
  it('issues a tax invoice, not an invoice-receipt', async () => {
    await renderPage();
    await closeAndCharge('הפק חשבונית מס');

    expect(issueInvoice).toHaveBeenCalledTimes(1);
    expect(issueInvoice).toHaveBeenCalledWith('GAR-7', 'tax_invoice');
  });

  it('reports the close and the document it produced', async () => {
    const store = await renderPage();
    await closeAndCharge('הפק חשבונית מס');

    expect(toasts(store)).toContain('ticket.closedWithBalance');
    expect(toasts(store)).toContain('invoiceIssue.issued');
  });

  /* The no-provider message is its own: the paid one opens "התשלום נקלט", and on
     an open charge no payment was taken to report. */
  it('says so in its own words when the garage has no invoicing connected', async () => {
    invoicingActive.mockResolvedValue(false);
    const store = await renderPage();
    await closeAndCharge('הפק חשבונית מס');

    expect(issueInvoice).not.toHaveBeenCalled();
    expect(toasts(store)).toContain('ticket.closedNoInvoicing');
    expect(toasts(store)).not.toContain('ticket.paidNoInvoicing');
  });
});

/* Once the bill exists, the primary button stops meaning "close" and starts
   meaning "collect".

   It reads "גבה תשלום" as soon as the work is done, and it used to open the
   close drawer regardless: pick a method, pay, and the ticket went to שולם. But
   the drawer ends in issueNow(), and the Edge Function refuses to bill a ticket
   twice — so it handed back the invoice already issued, announced it as though
   it were new, and produced no קבלה. The ticket said paid, the provider still
   showed the bill outstanding, and nothing on screen said so. */
describe('a ticket that already carries an open tax invoice', () => {
  const openBill = () => invoice({ id: 'inv1', docType: 'tax_invoice', total: 1180 });

  it('collects on it instead of opening the close drawer', async () => {
    listInvoices.mockResolvedValue([openBill()]);
    await renderPage();

    await act(async () => { screen.getByText('גבה תשלום').click(); });

    /* The collect dialog, not step 1 of the drawer. "הפק חשבונית מס" is the drawer's
       own method — the page carries no other copy of it. */
    expect(screen.queryByText('רישום תשלום')).not.toBeNull();
    expect(screen.queryByText('הפק חשבונית מס')).toBeNull();
  });

  it('never asks the provider to bill the ticket a second time', async () => {
    listInvoices.mockResolvedValue([openBill()]);
    await renderPage();

    await act(async () => { screen.getByText('גבה תשלום').click(); });

    expect(issueInvoice).not.toHaveBeenCalled();
  });

  /* The open charge is the one card the collect drawer does not carry: the bill
     exists, so "pay later" is the state the ticket is already in. */
  it('offers no open-charge card', async () => {
    listInvoices.mockResolvedValue([openBill()]);
    await renderPage();

    await act(async () => { screen.getByText('גבה תשלום').click(); });

    expect(screen.queryByText('מזומן')).not.toBeNull();
    expect(screen.queryByText('תשלום בהמשך - יתרה פתוחה')).toBeNull();
  });

  it('collects the outstanding amount through the drawer', async () => {
    listInvoices.mockResolvedValue([openBill()]);
    await renderPage();
    await collectThroughDrawer('מזומן');

    expect(collectInvoice).toHaveBeenCalledTimes(1);
    expect(collectInvoice).toHaveBeenCalledWith('inv1', [{ method: 'cash', amount: 1180 }]);
  });

  /* Paying a bill in parts at one visit: the drawer comes back on the rest
     after each part, and the visit ends in ONE receipt naming every method. */
  it('issues one receipt for every part paid at the visit', async () => {
    listInvoices.mockResolvedValue([openBill()]);
    const saveTicket = vi.fn(async (_: Ticket) => {});
    await renderPage(saveTicket);

    await act(async () => { screen.getByText('גבה תשלום').click(); });
    await payRound('מזומן', '500');
    expect(collectInvoice).not.toHaveBeenCalled();
    expect(drawer().getByText('נותר לתשלום').parentElement?.textContent).toContain('680');

    await payRound('כרטיס אשראי');

    expect(collectInvoice).toHaveBeenCalledTimes(1);
    expect(collectInvoice).toHaveBeenCalledWith('inv1', [
      { method: 'cash', amount: 500 },
      { method: 'card', amount: 680 },
    ]);
    expect(saveTicket).toHaveBeenLastCalledWith(expect.objectContaining({ st: 'paid', paid: true, payMethod: 'card' }));
  });

  it('issues the receipt for what was taken when the drawer is closed midway', async () => {
    listInvoices.mockResolvedValue([openBill()]);
    collectInvoice.mockResolvedValue({ receipt: invoice({ docType: 'receipt', total: 500 }), owed: 680 });
    const saveTicket = vi.fn(async (_: Ticket) => {});
    await renderPage(saveTicket);

    await act(async () => { screen.getByText('גבה תשלום').click(); });
    await payRound('מזומן', '500');
    await finish();

    expect(collectInvoice).toHaveBeenCalledTimes(1);
    expect(collectInvoice).toHaveBeenCalledWith('inv1', [{ method: 'cash', amount: 500 }]);
    expect(saveTicket).not.toHaveBeenCalledWith(expect.objectContaining({ st: 'paid' }));
  });
});

/* Part now, the rest later — by any method, and on one document.

   After a part payment the drawer comes back on the rest, round after round,
   and NOTHING is issued until the rounds end: the visit gets one document
   naming every method used, not a receipt per part.
   - paid in full by several methods → one מס-קבלה listing them;
   - closed with money still owed → a חשבונית מס for the job, and one קבלה for
     what arrived, listing every method. The rest is an open bill, collected
     later by "גבה תשלום". */
describe('paying part of it when closing', () => {
  it('issues nothing between rounds', async () => {
    await renderPage();
    await closeAndChargePart('כרטיס אשראי', '500');

    expect(issueInvoice).not.toHaveBeenCalled();
    expect(collectInvoice).not.toHaveBeenCalled();
    expect(screen.queryByText('רישום תשלום')).not.toBeNull();
    expect(drawer().getByText('נותר לתשלום').parentElement?.textContent).toContain('680');
    expect(drawer().getByText('שולם עכשיו').parentElement?.textContent).toContain('500');
  });

  it('bills the job and issues one receipt for the part when the drawer is closed', async () => {
    issueInvoice.mockResolvedValue(invoice({ id: 'inv9', docType: 'tax_invoice' }));
    collectInvoice.mockResolvedValue({ receipt: invoice({ docType: 'receipt', total: 500 }), owed: 680 });
    const saveTicket = vi.fn(async (_: Ticket) => {});
    const store = await renderPage(saveTicket);
    await closeAndChargePart('כרטיס אשראי', '500');
    await finish();

    expect(issueInvoice).toHaveBeenCalledWith('GAR-7', 'tax_invoice');
    expect(collectInvoice).toHaveBeenCalledTimes(1);
    expect(collectInvoice).toHaveBeenCalledWith('inv9', [{ method: 'card', amount: 500 }]);
    expect(saveTicket).toHaveBeenCalledWith(expect.objectContaining({ st: 'done', paid: false, payMethod: 'card' }));
    expect(toasts(store)).toContain('ticket.partPaymentTaken');
    expect(toasts(store)).toContain('collect.donePartial');
    expect(toasts(store)).not.toContain('ticket.paymentTaken');
  });

  it('puts several methods on the one receipt when the rest is left owed', async () => {
    issueInvoice.mockResolvedValue(invoice({ id: 'inv9', docType: 'tax_invoice' }));
    collectInvoice.mockResolvedValue({ receipt: invoice({ docType: 'receipt', total: 800 }), owed: 380 });
    await renderPage();
    await closeAndChargePart('מזומן', '500');
    await payRound('כרטיס אשראי', '300');
    await finish();

    expect(collectInvoice).toHaveBeenCalledTimes(1);
    expect(collectInvoice).toHaveBeenCalledWith('inv9', [
      { method: 'cash', amount: 500 },
      { method: 'card', amount: 300 },
    ]);
  });

  it('issues one invoice-receipt naming every method when the bill is paid in full', async () => {
    const saveTicket = vi.fn(async (_: Ticket) => {});
    await renderPage(saveTicket);
    await closeAndChargePart('מזומן', '500');
    await payRound('כרטיס אשראי');

    expect(issueInvoice).toHaveBeenCalledTimes(1);
    expect(issueInvoice).toHaveBeenCalledWith('GAR-7', 'invoice_receipt', [
      { method: 'cash', amount: 500 },
      { method: 'card', amount: 680 },
    ]);
    expect(collectInvoice).not.toHaveBeenCalled();
    // The method that brought in the most names the ticket; the document lists both.
    expect(saveTicket).toHaveBeenCalledWith(expect.objectContaining({ st: 'paid', paid: true, payMethod: 'card' }));
  });

  /* Every part payment, not just the first: the drawer keeps coming back while
     anything is owed, and stops once the bill is settled. */
  it('keeps reopening on the balance until it is paid', async () => {
    await renderPage();
    await closeAndChargePart('מזומן', '500');
    await payRound('כרטיס אשראי', '300');
    expect(drawer().getByText('נותר לתשלום').parentElement?.textContent).toContain('380');

    await payRound('מזומן');
    expect(screen.queryByText('רישום תשלום')).toBeNull();
    expect(issueInvoice).toHaveBeenCalledWith('GAR-7', 'invoice_receipt', [
      { method: 'cash', amount: 500 },
      { method: 'card', amount: 300 },
      { method: 'cash', amount: 380 },
    ]);
  });

  it('refuses more than the bill', async () => {
    await renderPage();
    await act(async () => { screen.getByText(/גבה תשלום|סגור כרטיס וחייב לקוח/).click(); });
    const asides = document.querySelectorAll('aside');
    const drawer = within(asides[asides.length - 1] as HTMLElement);

    await act(async () => { drawer.getByText('מזומן').click(); });
    await act(async () => { drawer.getByText('המשך').click(); });
    await act(async () => {
      fireEvent.change(drawer.getByLabelText(/סכום שהתקבל/), { target: { value: '5000' } });
    });

    expect(drawer.getByText('המשך').closest('button')?.disabled).toBe(true);
  });

  /* With no provider there is no bill to hang the balance on, so nothing would
     remember the rest — the figure is shown, not offered for editing. */
  it('is not offered when the garage has no invoicing connected', async () => {
    invoicingActive.mockResolvedValue(false);
    await renderPage();
    await act(async () => { screen.getByText(/גבה תשלום|סגור כרטיס וחייב לקוח/).click(); });
    const asides = document.querySelectorAll('aside');
    const drawer = within(asides[asides.length - 1] as HTMLElement);

    await act(async () => { drawer.getByText('מזומן').click(); });
    await act(async () => { drawer.getByText('המשך').click(); });

    expect(drawer.queryByLabelText(/סכום שהתקבל/)).toBeNull();
  });
});

/* Both of these happen after the money is already recorded. Neither may read as
   a failed payment, and neither may be silent — an uninvoiced payment nobody was
   told about is worse than either message. */
describe('when no document can be issued', () => {
  it('says so plainly when the garage has no invoicing connected', async () => {
    invoicingActive.mockResolvedValue(false);
    const store = await renderPage();
    await closeAndCharge('מזומן');

    expect(issueInvoice).not.toHaveBeenCalled();
    expect(toasts(store)).toContain('ticket.paymentTaken');
    expect(toasts(store)).toContain('ticket.paidNoInvoicing');
  });

  it('keeps the payment message when the provider refuses, and says so in a dialog', async () => {
    issueInvoice.mockRejectedValue(new Error('iCount rejected the document'));
    const store = await renderPage();
    await closeAndCharge('מזומן');

    // The payment stands on its own; the failure is about the document only,
    // and it is not a toast that fades — money was taken with nothing on paper.
    expect(toasts(store)).toContain('ticket.paymentTaken');
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('התשלום התקבל, הקבלה לא הופקה')).toBeTruthy();
    expect(within(dialog).getByText(/iCount rejected the document/)).toBeTruthy();
  });

  /* The payments exist only on this screen until a document records them —
     cash typed into the drawer is gone with a refresh. So the retry sends the
     very same ones. */
  it('tries again with the same payments when asked', async () => {
    issueInvoice.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(invoice());
    await renderPage();
    await closeAndCharge('מזומן');

    await act(async () => { within(screen.getByRole('dialog')).getByText('אישור').click(); });
    await act(async () => { await Promise.resolve(); });

    expect(issueInvoice).toHaveBeenCalledTimes(2);
    expect(issueInvoice.mock.calls[1]).toEqual(issueInvoice.mock.calls[0]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stops when the advisor declines, issuing nothing more', async () => {
    issueInvoice.mockRejectedValue(new Error('timeout'));
    await renderPage();
    await closeAndCharge('מזומן');

    await act(async () => { within(screen.getByRole('dialog')).getByText('ביטול').click(); });
    await act(async () => { await Promise.resolve(); });

    expect(issueInvoice).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

/* A card the clearing provider charged for this visit, with no document behind
   it: the receipt failed when the money was taken (staging, GAR-150). The next
   document for the ticket must carry that charge — with the card's details,
   and tied to it so it can be refunded — and nothing may charge it again. */
describe('a card charged with no document', () => {
  const charge = (amount: number) => ({
    id: 'cp1', invoiceId: null, ticketId: 't1', amount, installments: 1, status: 'paid',
    approvalNumber: '5310153', cardLast4: '0772', cardBrand: 'מאסטרקארד', cardType: 'mastercard', message: null,
  });
  const cardPart = (amount: number) => ({
    method: 'card', amount, reference: '****0772 · אישור 5310153',
    cardPaymentId: 'cp1', cardLast4: '0772', cardType: 'mastercard', approvalNumber: '5310153',
  });

  afterEach(() => {
    unclaimedCardPayments.mockReset().mockResolvedValue([]);
    pendingPayments.mockReset().mockResolvedValue([]);
    setPendingPayments.mockClear();
  });

  /* Staging, GAR-183 (test 5.2): cash 400 + card 600, the receipt failed, and
     the retry issued a tax invoice and a receipt for the card alone. The cash
     lived only on the screen. It is written down when the ticket closes, and
     the retry puts it back on the one document. */
  it('writes the cash part down before the document is asked for', async () => {
    issueInvoice.mockRejectedValueOnce(new Error('timeout'));
    await renderPage();

    await closeAndCharge('מזומן');

    expect(setPendingPayments).toHaveBeenCalledWith('GAR-7', [
      expect.objectContaining({ method: 'cash', amount: 1180 }),
    ]);
  });

  it('issues one invoice-receipt for the card AND the cash after a failure', async () => {
    unclaimedCardPayments.mockResolvedValue([charge(600)]);
    pendingPayments.mockResolvedValue([{ method: 'cash', amount: 580 }]);
    await renderPage();

    expect(screen.getAllByRole('alert').map((a) => a.textContent).join(' ')).toMatch(/התקבלו מהלקוח.*580.*מזומן/);

    await act(async () => { screen.getByText('גבה תשלום').click(); });
    expect(document.querySelectorAll('aside').length).toBe(1);   // all of it is known: no drawer
    await act(async () => { screen.getByText('הפק חשבונית').click(); });

    expect(issueInvoice).toHaveBeenCalledTimes(1);
    expect(issueInvoice).toHaveBeenCalledWith('GAR-7', 'invoice_receipt', [
      cardPart(600),
      { method: 'cash', amount: 580 },
    ]);
    expect(collectInvoice).not.toHaveBeenCalled();
  });

  it('warns on the ticket while it has no document', async () => {
    unclaimedCardPayments.mockResolvedValue([charge(1180)]);
    await renderPage();

    expect(screen.getByRole('alert').textContent).toMatch(/חויב בכרטיס.*1,180.*0772/);
  });

  it('issues the receipt with that charge when it covers the bill — no drawer, no new charge', async () => {
    unclaimedCardPayments.mockResolvedValue([charge(1180)]);
    await renderPage();

    await act(async () => { screen.getByText('גבה תשלום').click(); });
    expect(document.querySelectorAll('aside').length).toBe(1);   // the page's own, no drawer
    await act(async () => { screen.getByText('הפק חשבונית').click(); });

    expect(issueInvoice).toHaveBeenCalledTimes(1);
    expect(issueInvoice).toHaveBeenCalledWith('GAR-7', 'invoice_receipt', [cardPart(1180)]);
  });

  it('asks only for the rest when the charge was part of the bill', async () => {
    unclaimedCardPayments.mockResolvedValue([charge(500)]);
    await renderPage();

    await act(async () => { screen.getByText('גבה תשלום').click(); });
    await payRound('מזומן');

    expect(issueInvoice).toHaveBeenCalledTimes(1);
    expect(issueInvoice).toHaveBeenCalledWith('GAR-7', 'invoice_receipt', [
      cardPart(500),
      expect.objectContaining({ method: 'cash', amount: 680 }),
    ]);
  });

  /* Invoicing switched off before the drawer opened: nothing is issued, so
     no failure is reported either — the warning is the only thing that says
     the card paid with no document, and it must not wait for a reload. */
  it('warns at once after a close that issued nothing', async () => {
    invoicingActive.mockResolvedValue(false);
    await renderPage();
    expect(screen.queryByRole('alert')).toBeNull();

    unclaimedCardPayments.mockResolvedValue([charge(1180)]);
    await closeAndCharge('מזומן');
    await act(async () => { await Promise.resolve(); });

    expect(screen.getByRole('alert').textContent).toMatch(/חויב בכרטיס/);
  });

  /* The ticket's `doc` column is written when it is closed — before any
     document is issued. The billing line reads the document itself. */
  it('says paid with no document when nothing was issued', async () => {
    invoicingActive.mockResolvedValue(false);
    await renderPage();
    await closeAndCharge('מזומן');

    expect(screen.queryByText('שולם - הופקה חשבונית מס-קבלה')).toBeNull();
    expect(screen.getByText('שולם - לא הופק מסמך')).toBeTruthy();
  });

  it('leaves the rest owed when the drawer is closed: the bill, and a receipt for the card', async () => {
    unclaimedCardPayments.mockResolvedValue([charge(500)]);
    issueInvoice.mockResolvedValue(invoice({ docType: 'tax_invoice' }));
    await renderPage();

    await act(async () => { screen.getByText('גבה תשלום').click(); });
    await finish();   // the drawer opened on the rest, with the card already counted

    expect(issueInvoice).toHaveBeenCalledWith('GAR-7', 'tax_invoice');
    expect(collectInvoice).toHaveBeenCalledWith('inv1', [cardPart(500)]);
  });
});
