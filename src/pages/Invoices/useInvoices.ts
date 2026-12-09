import {
  cardRefundable, creditInvoice, creditableRemainder, refundContext, isGarageAdmin, listInvoices, listUnissuedSales, money,
  resolveUnissuedSale, standaloneInputFrom, subscribeToInvoices, type CardRefundDone, type Invoice,
  type UnissuedSale,
} from '@garage/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { refundDialogProps, type CreditNoteAnswer } from '../../features/ticket/CreditNoteModal';
import { showError, showSuccess, useAppDispatch, useBusyRun, useConfirm, useModalResult, usePrompt } from '../../store';
import { headline, netTotal } from './invoiceTotals';

export type StatusFilter = 'all' | Invoice['status'];
export type DocTypeFilter = 'all' | Invoice['docType'];

export function useInvoices() {
  const dispatch = useAppDispatch();
  const run = useBusyRun();
  const openModal = useModalResult<CreditNoteAnswer | null>();
  const openCounterSale = useModalResult<Invoice>();
  const openRefundDoneModal = useModalResult<boolean>();
  const openTerminalCheckModal = useModalResult<boolean>();
  const checkTerminal = useCallback(() => openTerminalCheckModal('terminalCheck', {}), [openTerminalCheckModal]);
  const openRefundDone = useCallback(
    (r: CardRefundDone & { docnum: string; noteTotal: number }) =>
      openRefundDoneModal('refundDone', { ...r, approvalNumber: r.approvalNumber ?? '', providerRefundId: r.providerRefundId ?? '', originalRef: r.originalRef ?? '', cardLast4: r.cardLast4 ?? '', cardBrand: r.cardBrand ?? '' }),
    [openRefundDoneModal],
  );
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [crediting, setCrediting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [docType, setDocType] = useState<DocTypeFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const confirm = useConfirm();
  const prompt = usePrompt();

  /* Counter sales that did not become a document (20261202090000). Admin
     only: issuing and settling them is, and a member could do nothing with
     the list but worry. Read again whenever the ledger changes, and after
     every act on it below. */
  const admin = isGarageAdmin();
  const [unissued, setUnissued] = useState<UnissuedSale[]>([]);
  const loadUnissued = useCallback(async () => {
    if (!admin) return;
    try {
      setUnissued(await listUnissuedSales());
    } catch (e) {
      dispatch(showError(e));
    }
  }, [admin, dispatch]);

  useEffect(() => {
    let alive = true;
    const load = () =>
      listInvoices()
        .then((rows) => { if (alive) setInvoices(rows); })
        .catch((e) => {
          /* The old page swallowed this and showed an empty ledger, which is
             indistinguishable from a garage that has issued nothing. */
          if (alive) dispatch(showError(e));
        })
        .finally(() => { if (alive) setLoading(false); });

    void load();
    void loadUnissued();
    const off = subscribeToInvoices(() => { void load(); void loadUnissued(); });
    return () => { alive = false; off(); };
  }, [dispatch, loadUnissued]);

  /* Crediting from the ledger, not only from the ticket. This is the screen a
     bookkeeper works in — they arrive at a document number, not at a car — and
     until now the only way to give money back was to find the ticket behind it,
     which for a ticket that was since deleted was no way at all.

     The same call as the ticket page's, so the two cannot drift; the Edge
     Function is where the rules live (admin only, never more than is left). */
  const credit = useCallback(
    async (invoice: Invoice) => {
      const remaining = creditableRemainder(invoice, invoices);
      if (remaining <= 0) return;

      /* Whether the card that paid it can take money back. Asked before the
         dialog, and a failed read is reported rather than taken to mean "no
         card" — that would quietly leave a refund to be done by hand. */
      let card: Awaited<ReturnType<typeof cardRefundable>>;
      try {
        card = await cardRefundable(invoice.id);
      } catch (e) {
        dispatch(showError(e));
        return;
      }

      const answer = await openModal('creditNote', {
        remaining,
        invoiceTotal: invoice.total,
        docnum: invoice.docnum,
        customer: invoice.customerName ?? '',
        /* The rate this document was issued at, not today's — a credit is
           priced by the invoice it corrects. */
        vatRate: invoice.vatRate,
        ...(card ? { cardRefundable: card.amount, cardLast4: card.last4 ?? '', cardUnresolved: card.unresolved } : {}),
        ...refundDialogProps(refundContext(invoice, invoices)),
      });
      if (!answer) return;

      setCrediting(true);
      try {
        // The same wait message as the ticket page (see useTicketPage's credit).
        const { cancelled, note, refunded } = await run(answer.refundToCard ? 'busy.refundingCard' : 'busy.crediting',
          () => creditInvoice(invoice.id, answer.amount, answer.reason, answer.refundToCard, answer.refundMethod));
        setInvoices(await listInvoices());
        /* Money that went back to a card gets the same confirmation a payment
           does — the approval is what the customer will ask for. */
        if (refunded) {
          void openRefundDone({ ...refunded, docnum: note.docnum, noteTotal: note.total });
        } else {
          dispatch(showSuccess(cancelled ? 'credit.doneFull' : 'credit.donePartial', {
            docnum: note.docnum,
            amount: money(note.total),
          }));
        }
      } catch (e) {
        dispatch(showError(e));
      } finally {
        setCrediting(false);
      }
    },
    [dispatch, invoices, openModal, openRefundDone, run],
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return invoices.filter((i) => {
      if (status !== 'all' && i.status !== status) return false;
      if (docType !== 'all' && i.docType !== docType) return false;
      if (!q) return true;
      return (
        i.docnum.toLowerCase().includes(q) ||
        (i.customerName ?? '').toLowerCase().includes(q) ||
        (i.ticketKey ?? '').toLowerCase().includes(q)
      );
    });
  }, [invoices, query, status, docType]);

  const filtered = status !== 'all' || docType !== 'all' || query.trim() !== '';

  /* A document with no work order behind it — a part sold over the counter.
     The dialog collects it, this issues it, and the ledger is re-read.

     `issuing` is not only a spinner: the button it disables is the one that
     asks a provider for a legal number, and the dialog's idempotency key is
     what covers the click that gets through anyway. */
  const [issuing, setIssuing] = useState(false);
  const counterSale = useCallback(async (resume?: UnissuedSale) => {
    /* The dialog issues the document and settles with it once it exists —
       see CounterSaleModal — so a failure leaves the form open to retry. A
       stored sale goes in whole, with its own key. */
    const inv = await openCounterSale('counterSale', resume?.sale
      ? { resume: JSON.stringify(standaloneInputFrom({ ...resume, sale: resume.sale })) }
      : {});
    /* Whatever happened, the list may have changed: a sale issued, or one
       that is now waiting to be checked. */
    void loadUnissued();
    if (!inv) return;
    setIssuing(true);
    try {
      /* Re-read rather than wait to be told. The same line is in `credit`
         above, and for the same reason: subscribeToInvoices listens to a table
         that was never in the realtime publication, so nothing was ever
         delivered. 20260820100000 publishes it — and even once that is
         deployed, the client that just issued the document should not be
         waiting on a round trip through the broadcaster to see its own work. */
      setInvoices(await listInvoices());
      setSelectedId(inv.id);
      dispatch(showSuccess('counterSale.issued', { docnum: inv.docnum }));
    } catch (e) {
      dispatch(showError(e));
    } finally {
      setIssuing(false);
    }
  }, [dispatch, loadUnissued, openCounterSale]);

  /* Settling a sale that was not issued. Each asks first: every one of these
     says something about a legal document that cannot be taken back. */
  const settleSale = useCallback(async (u: UnissuedSale, outcome: 'not_created' | 'created' | 'dismiss') => {
    const values = { customer: u.sale?.customer_name ?? '-', amount: u.amount == null ? '-' : money(u.amount) };
    let docnum: string | undefined;
    if (outcome === 'created' && !u.providerDocnum) {
      const typed = await prompt({ titleKey: 'unissued.createdTitle', labelKey: 'unissued.createdLabel' });
      docnum = typed?.trim();
      if (!docnum) return;
    } else {
      const ok = await confirm({
        titleKey: `unissued.confirm.${outcome}.title`,
        bodyKey: `unissued.confirm.${outcome}.body`,
        values: { ...values, docnum: u.providerDocnum ?? '' },
        danger: outcome !== 'created',
      });
      if (!ok) return;
    }
    try {
      const inv = await run('busy.settlingSale', () => resolveUnissuedSale(u.attemptId, outcome, docnum));
      if (inv) {
        setInvoices(await listInvoices());
        setSelectedId(inv.id);
        dispatch(showSuccess('unissued.recorded', { docnum: inv.docnum }));
      } else {
        dispatch(showSuccess(outcome === 'dismiss' ? 'unissued.dismissed' : 'unissued.cleared'));
      }
    } catch (e) {
      dispatch(showError(e));
    } finally {
      void loadUnissued();
    }
  }, [confirm, dispatch, loadUnissued, prompt, run]);

  const clear = () => {
    setQuery('');
    setStatus('all');
    setDocType('all');
  };

  return {
    invoices,
    shown,
    loading,
    filtered,
    clear,
    credit,
    crediting,
    counterSale,
    issuing,
    unissued,
    settleSale,
    /* Same rule as crediting: the function refuses a member, so the button is
       not offered to one. Typing a price into a document is the admin's act
       that pricing a work already was. */
    canIssue: isGarageAdmin(),
    checkTerminal,
    /* What is left on the open document, and whether this user may hand it
       back. A member sees the ledger and not the button — the function refuses
       them anyway, and a button that always fails is worse than none. */
    canCredit: isGarageAdmin(),
    totals: useMemo(() => headline(invoices), [invoices]),
    shownNet: useMemo(() => netTotal(shown), [shown]),
    /* Resolved from the list rather than held as its own object, so a realtime
       update to the open invoice is reflected instead of pinned. */
    selected: invoices.find((i) => i.id === selectedId) ?? null,
    selectedCreditable: useMemo(() => {
      const open = invoices.find((i) => i.id === selectedId);
      return open ? creditableRemainder(open, invoices) : 0;
    }, [invoices, selectedId]),
    selectedId,
    setSelectedId,
    query, setQuery,
    status, setStatus,
    docType, setDocType,
  };
}
