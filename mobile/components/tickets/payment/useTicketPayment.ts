/**
 * The money of one ticket on the phone: the documents that exist, what is
 * still owed, and the three acts that the web ticket page does too:
 *
 *   - close:   the job ends, the money of the visit is taken, the document follows;
 *   - collect: money arrives against a tax invoice that was issued earlier;
 *   - issue:   a document by hand, for a ticket that is paid or closed without one.
 *
 * Every garage that issues documents gets these. A card is not taken here:
 * the web charges it through the clearing provider, or records it where the
 * garage has none.
 *
 * A card that the web charged and that no document records yet blocks the
 * acts here. The server refuses a document that leaves the charge off, and
 * the web is the place for every card payment. Thus the screen sends the
 * person to the web.
 *
 * The rules mirror src/pages/Ticket/useTicketPage.ts. See the comments there
 * for the history behind each one.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Share } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  cardPaymentReference, collectInvoice, currentBill, finalPriceExcess, garageName, invoiceMessage,
  invoicingActive, issueInvoice, listTicketInvoices, mainPayMethod, money, owedRemainder, paymentsTotal, pendingPayments,
  setPendingPayments, subscribeToInvoices, ticketDocuments, unclaimedCardPayments, waLink, waNumber,
  type BillDocType, type CardPayment, type Invoice, type PaymentPart, type Ticket, type TicketDocuments,
} from '@garage/shared';
import type { PaymentRequest } from './PaymentSheet';
import {
  BillPlan, PaymentMode, billPlanFor, isPaidInFull, partOf, partsToSend, round2, type PaymentAnswer,
} from './paymentPlan';

/** Whether the phone offers to take money on this ticket. */
export enum PaymentOffer {
  /** The settings of the garage are not read yet. */
  Unknown = 'unknown',
  Offered = 'offered',
  /** The garage issues no documents: a payment here would be a claim with nothing behind it. */
  NoInvoicing = 'no_invoicing',
}

/** What the screen gives the hook for one act. */
export interface PaymentContext {
  /** The total of the visit, as the screen shows it. */
  total: number;
  /** Saves the edits on the screen. Resolves true when the database has them, or when there are none. */
  saveEdits: () => Promise<boolean>;
  /** Writes the result of a payment on the ticket. Resolves true when the database has it. */
  saveClose: (over: Partial<Ticket>) => Promise<boolean>;
  hasUnsavedEdits: boolean;
}

export interface TicketPayment {
  offer: PaymentOffer;
  /** The bill of the ticket, or null. */
  invoice: Invoice | null;
  documents: TicketDocuments;
  /** What the customer still owes on an open tax invoice. */
  owed: number;
  /** Money taken earlier without the clearing provider, and on no document yet. */
  pending: PaymentPart[];
  /** Cards that the web charged for this ticket, and on no document yet. While there are any, nothing is offered. */
  unclaimed: CardPayment[];
  /** The text of the wait, or null when nothing waits. */
  busyText: string | null;
  /** What the payment sheet is open on. */
  request: PaymentRequest | null;
  answer: (answer: PaymentAnswer | null) => void;
  /** The money button: collects on an open bill, else closes and charges. */
  pay: (context: PaymentContext) => Promise<void>;
  issue: (docType: BillDocType, context: PaymentContext) => Promise<void>;
  openDocument: (document: Invoice) => void;
  sendDocument: (document: Invoice) => void;
  shareDocument: (document: Invoice) => Promise<void>;
}

const EMPTY_DOCUMENTS: TicketDocuments = { primary: null, others: [] };

/** How long the sheet takes to slide away. */
const SHEET_DISMISS_MS = 450;

function messageOf(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String(error.message);
  }

  return String(error);
}

/** A yes-or-no alert as a promise. */
function askConfirm(title: string, body: string, yes: string, no: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    Alert.alert(title, body, [
      { text: no, style: 'cancel', onPress: () => resolve(false) },
      { text: yes, onPress: () => resolve(true) },
    ]);
  });
}

/** The money of the ticket that no document records yet: the cards the web charged, and the rest. */
interface UndocumentedMoney {
  unclaimed: CardPayment[];
  pending: PaymentPart[];
}

async function readUndocumented(ticketKey: string): Promise<UndocumentedMoney> {
  const [unclaimed, pending] = await Promise.all([
    unclaimedCardPayments(ticketKey).catch((): CardPayment[] => []),
    pendingPayments(ticketKey),
  ]);

  return { unclaimed, pending };
}

export function useTicketPayment(ticket: Ticket | undefined): TicketPayment {
  const { t } = useTranslation();
  const ticketKey: string = ticket?.k ?? '';

  const [offer, setOffer] = useState<PaymentOffer>(PaymentOffer.Unknown);
  const [ticketDocs, setTicketDocs] = useState<Invoice[]>([]);
  const [pending, setPending] = useState<PaymentPart[]>([]);
  const [unclaimed, setUnclaimed] = useState<CardPayment[]>([]);
  const [busyText, setBusyText] = useState<string | null>(null);
  const [request, setRequest] = useState<PaymentRequest | null>(null);

  /** Resolves the promise of the sheet that is open. */
  const resolver = useRef<((answer: PaymentAnswer | null) => void) | null>(null);

  /**
   * Whether the garage issues documents is read once per ticket opened.
   * A failed read reads as "no": nothing is offered on a guess.
   */
  useEffect((): (() => void) => {
    let isAlive = true;
    setOffer(PaymentOffer.Unknown);

    if (ticketKey === '') {
      return () => { isAlive = false; };
    }

    invoicingActive()
      .then((isActive: boolean): void => {
        if (isAlive) {
          setOffer(isActive ? PaymentOffer.Offered : PaymentOffer.NoInvoicing);
        }
      })
      .catch((): void => {
        if (isAlive) {
          setOffer(PaymentOffer.NoInvoicing);
        }
      });

    return () => { isAlive = false; };
  }, [ticketKey]);

  /** The documents of the ticket follow the database: a document issued on the web lands here too. */
  const reloadDocuments = useCallback(async (): Promise<void> => {
    if (ticketKey === '') {
      return;
    }

    const [docs, undocumented] = await Promise.all([
      listTicketInvoices(ticketKey).catch((): Invoice[] => []),
      readUndocumented(ticketKey),
    ]);
    setTicketDocs(docs);
    setPending(undocumented.pending);
    setUnclaimed(undocumented.unclaimed);
  }, [ticketKey]);

  useEffect((): (() => void) => {
    let isAlive = true;
    setTicketDocs([]);
    setPending([]);
    setUnclaimed([]);

    if (ticketKey === '') {
      return () => { isAlive = false; };
    }

    const load = (): void => {
      void Promise.all([listTicketInvoices(ticketKey).catch((): Invoice[] => []), readUndocumented(ticketKey)])
        .then(([docs, undocumented]): void => {
          if (isAlive) {
            setTicketDocs(docs);
            setPending(undocumented.pending);
            setUnclaimed(undocumented.unclaimed);
          }
        });
    };

    load();
    const unsubscribe = subscribeToInvoices(load, ticketKey);

    return () => { isAlive = false; unsubscribe(); };
  }, [ticketKey]);

  const invoice: Invoice | null = useMemo(
    () => (ticketKey === '' ? null : currentBill(ticketDocs, ticketKey)),
    [ticketDocs, ticketKey],
  );
  const documents: TicketDocuments = useMemo(
    () => (ticketKey === '' ? EMPTY_DOCUMENTS : ticketDocuments(ticketDocs, invoice)),
    [ticketDocs, invoice, ticketKey],
  );
  const owed: number = useMemo(() => (invoice ? owedRemainder(invoice, ticketDocs) : 0), [invoice, ticketDocs]);

  /** Opens the sheet and waits for its answer. */
  const ask = useCallback((next: PaymentRequest): Promise<PaymentAnswer | null> => {
    return new Promise<PaymentAnswer | null>((resolve) => {
      resolver.current = resolve;
      setRequest(next);
    });
  }, []);

  /**
   * The sheet is a native modal. An alert or a wait that opens while the
   * sheet is still on its way out is lost on iOS. Thus the answer waits for
   * the sheet to go away before the flow goes on.
   */
  const answer = useCallback((given: PaymentAnswer | null): void => {
    setRequest(null);
    const resolve = resolver.current;
    resolver.current = null;

    if (resolve) {
      setTimeout((): void => resolve(given), SHEET_DISMISS_MS);
    }
  }, []);

  /** The parts of the sheet that do not change between rounds. */
  const requestFor = useCallback((mode: PaymentMode, total: number, soFar: number, docnum: string): PaymentRequest | null => {
    if (!ticket) {
      return null;
    }

    return {
      mode,
      ticketNumber: ticket.k.split('-')[1] ?? ticket.k,
      customer: ticket.customer,
      car: ticket.car,
      plate: ticket.plate,
      total,
      soFar,
      docnum,
    };
  }, [ticket]);

  /**
   * One visit's payments, gathered before anything is issued.
   * After every part the sheet opens again on what is left, so that the
   * visit gets one document that names every method. The rounds end when
   * nothing is owed or the sheet is closed.
   */
  const gather = useCallback(async (parts: PaymentPart[], due: number, docnum: string): Promise<PaymentPart[]> => {
    let left: number = round2(due - paymentsTotal(parts));

    while (left > 0 && !isPaidInFull(parts, due)) {
      const next: PaymentRequest | null = requestFor(PaymentMode.Collect, left, paymentsTotal(parts), docnum);

      if (!next) {
        break;
      }

      const given: PaymentAnswer | null = await ask(next);

      if (!given || !given.method) {
        break;
      }

      parts.push(partOf(given));
      left = round2(left - given.amount);
    }

    return parts;
  }, [ask, requestFor]);

  /** Runs one wait on the provider and reports its text while it runs. */
  const run = useCallback(async <T,>(textKey: string, work: () => Promise<T>): Promise<T> => {
    setBusyText(t(textKey));

    try {
      return await work();
    } finally {
      setBusyText(null);
    }
  }, [t]);

  /** The confirmation in front of a document that money already covers. The copy names the amount and says that the document cannot be deleted. */
  const confirmIssue = useCallback((docType: BillDocType, total: number): Promise<boolean> => {
    return askConfirm(
      t(`payment.issue.title_${docType}`),
      `${t(`payment.issue.body_${docType}`, { amount: money(total), customer: ticket?.customer ?? '' })}\n\n${t('payment.issue.warning')}`,
      t('payment.issue.confirm'),
      t('common.cancel'),
    );
  }, [t, ticket?.customer]);

  /**
   * The document for the money of a visit, decided by how much of it arrived.
   * Safe to call again after a failure: the server gives the bill that exists
   * for the ticket instead of a second one.
   */
  const billFor = useCallback(async (parts: PaymentPart[], total: number): Promise<void> => {
    if (!ticket) {
      return;
    }

    if (finalPriceExcess(ticket.works ?? [], ticket.finalPrice) > 0) {
      throw new Error(t('payment.finalPriceBlocks'));
    }

    const plan: BillPlan = billPlanFor(parts, total);

    if (plan === BillPlan.Receipt) {
      const receipt: Invoice = await run('payment.issuing', () => issueInvoice(ticket.k, 'invoice_receipt', partsToSend(parts)));
      await reloadDocuments();
      Alert.alert(t('payment.issued', { doc: t(`invoices.docType.${receipt.docType}`), docnum: receipt.docnum, total: money(receipt.total) }));
      return;
    }

    const bill: Invoice = await run('payment.issuing', () => issueInvoice(ticket.k, 'tax_invoice'));

    if (plan === BillPlan.Invoice) {
      await reloadDocuments();
      Alert.alert(t('payment.issued', { doc: t(`invoices.docType.${bill.docType}`), docnum: bill.docnum, total: money(bill.total) }));
      return;
    }

    const { receipt, owed: stillOwed } = await run('payment.collecting', () => collectInvoice(bill.id, parts));
    await reloadDocuments();
    Alert.alert(t('payment.collectPartial', { docnum: receipt.docnum, amount: money(receipt.total), left: money(stillOwed) }));
  }, [reloadDocuments, run, t, ticket]);

  /**
   * billFor, for money that was already taken. A failure is a customer who
   * paid with nothing on paper, thus the alert offers to try again with the
   * same payments. True when the document was issued.
   */
  const billTaken = useCallback(async (parts: PaymentPart[], total: number): Promise<boolean> => {
    for (;;) {
      try {
        await billFor(parts, total);
        return true;
      } catch (error) {
        if (parts.length === 0) {
          Alert.alert(t('common.error'), messageOf(error));
          return false;
        }

        const isAgain: boolean = await askConfirm(
          t('payment.receiptFailed.title'),
          t('payment.receiptFailed.body', { amount: money(paymentsTotal(parts)), error: messageOf(error) }),
          t('payment.receiptFailed.retry'),
          t('payment.receiptFailed.later'),
        );

        if (!isAgain) {
          await reloadDocuments();
          return false;
        }
      }
    }
  }, [billFor, reloadDocuments, t]);

  /** Money arriving against a tax invoice, as one receipt for the visit. */
  const collectOn = useCallback(async (bill: Invoice, due: number, parts: PaymentPart[], context: PaymentContext): Promise<void> => {
    await gather(parts, due, bill.docnum);

    if (parts.length === 0) {
      return;
    }

    try {
      const { receipt, owed: left } = await run('payment.collecting', () => collectInvoice(bill.id, parts));
      await reloadDocuments();

      if (left <= 0) {
        await context.saveClose({ st: 'paid', paid: true, payMethod: mainPayMethod(parts) ?? undefined });
      }

      Alert.alert(left <= 0
        ? t('payment.collectDone', { docnum: receipt.docnum, amount: money(receipt.total) })
        : t('payment.collectPartial', { docnum: receipt.docnum, amount: money(receipt.total), left: money(left) }));
    } catch (error) {
      /** Never reported as taken: a receipt that nobody issued is not a payment that the books know. */
      Alert.alert(t('common.error'), messageOf(error));
    }
  }, [gather, reloadDocuments, run, t]);

  /** The close of the ticket with the money of the visit, and the document after it. */
  const closeWith = useCallback(async (parts: PaymentPart[], total: number, context: PaymentContext): Promise<void> => {
    if (!ticket) {
      return;
    }

    const isPaid: boolean = isPaidInFull(parts, total);
    const isPartPaid: boolean = parts.length > 0 && !isPaid;
    const docKey: string = isPaid ? 'payment.doc.receipt' : isPartPaid ? 'payment.doc.invoiceAndReceipt' : 'payment.doc.invoice';

    const isSaved: boolean = await context.saveClose({
      st: isPaid ? 'paid' : 'done',
      done: ticket.subtasks.length,
      paid: isPaid,
      payMethod: mainPayMethod(parts) ?? undefined,
      doc: t(docKey),
      reference: parts.length === 1 ? parts[0].reference : undefined,
    });

    if (!isSaved) {
      return;
    }

    /**
     * Written down before the document is asked for. Cash and the rest exist
     * only on this screen until a document records them. The server clears
     * the note once a document records them. Best effort.
     */
    if (parts.length > 0) {
      await setPendingPayments(ticket.k, parts).catch((): void => {});
    }

    await billTaken(parts, total);
  }, [billTaken, t, ticket]);

  /** The money that no document records yet, as parts of the next document. */
  const undocumentedParts = useCallback((): PaymentPart[] => [...pending], [pending]);

  /**
   * True when a card that the web charged has no document. The alert sends
   * the person to the web, where the charge goes on the document.
   */
  const isBlockedByCharge = useCallback((): boolean => {
    if (unclaimed.length === 0) {
      return false;
    }

    Alert.alert(t('payment.unclaimed.title'), t('payment.unclaimed.body', {
      amount: money(unclaimed.reduce((sum: number, charge: CardPayment): number => sum + charge.amount, 0)),
      card: unclaimedNames(unclaimed),
    }));
    return true;
  }, [t, unclaimed]);

  const pay = useCallback(async (context: PaymentContext): Promise<void> => {
    if (!ticket || offer !== PaymentOffer.Offered || isBlockedByCharge()) {
      return;
    }

    /** A ticket with an open tax invoice is not closed again: it is collected on. */
    if (invoice && owed > 0) {
      await collectOn(invoice, owed, undocumentedParts(), context);
      return;
    }

    /** The server prices the document from the stored ticket, thus the edits are saved first. */
    if (!(await context.saveEdits())) {
      return;
    }

    const total: number = round2(context.total);
    const parts: PaymentPart[] = undocumentedParts();

    /** Money taken earlier covers the bill: the document is confirmed, as the issue button confirms it. */
    if (isPaidInFull(parts, total)) {
      if (!(await confirmIssue('invoice_receipt', total))) {
        return;
      }
    } else {
      /** Money that is on no document yet is a round that was taken: the sheet opens on the rest, as collecting does. */
      const mode: PaymentMode = parts.length > 0 ? PaymentMode.Collect : PaymentMode.Close;
      const first: PaymentRequest | null = requestFor(mode, round2(total - paymentsTotal(parts)), paymentsTotal(parts), '');
      const given: PaymentAnswer | null = first ? await ask(first) : null;

      if (!given) {
        return;
      }

      if (given.method) {
        parts.push(partOf(given));
        await gather(parts, total, '');
      }
    }

    await closeWith(parts, total, context);
  }, [ask, closeWith, collectOn, confirmIssue, gather, invoice, isBlockedByCharge, offer, owed, requestFor, ticket, undocumentedParts]);

  /** A document by hand, behind its own confirmation. */
  const issue = useCallback(async (docType: BillDocType, context: PaymentContext): Promise<void> => {
    if (!ticket || offer !== PaymentOffer.Offered || isBlockedByCharge()) {
      return;
    }

    if (context.hasUnsavedEdits) {
      Alert.alert(t('payment.issue.saveFirst'));
      return;
    }

    const total: number = round2(context.total);
    const parts: PaymentPart[] = undocumentedParts();

    /** Money taken earlier with no document: the document follows that money, not the button. */
    if (parts.length > 0) {
      if (isPaidInFull(parts, total)) {
        if (!(await confirmIssue('invoice_receipt', total))) {
          return;
        }
      } else {
        await gather(parts, total, '');
      }

      await closeWith(parts, total, context);
      return;
    }

    if (!(await confirmIssue(docType, total))) {
      return;
    }

    try {
      if (finalPriceExcess(ticket.works ?? [], ticket.finalPrice) > 0) {
        throw new Error(t('payment.finalPriceBlocks'));
      }

      const issued: Invoice = await run('payment.issuing', () => issueInvoice(ticket.k, docType));
      await reloadDocuments();
      Alert.alert(t('payment.issued', { doc: t(`invoices.docType.${issued.docType}`), docnum: issued.docnum, total: money(issued.total) }));
    } catch (error) {
      Alert.alert(t('common.error'), messageOf(error));
    }
  }, [closeWith, confirmIssue, gather, isBlockedByCharge, offer, reloadDocuments, run, t, ticket, undocumentedParts]);

  const openDocument = useCallback((document: Invoice): void => {
    if (!document.pdfUrl) {
      Alert.alert(t('payment.docs.noPdf'));
      return;
    }

    Linking.openURL(document.pdfUrl).catch((): void => Alert.alert(t('common.error'), t('payment.docs.openFailed')));
  }, [t]);

  /** The message to the customer, built by the shared code so that both apps send the same words. */
  const messageFor = useCallback((document: Invoice): string | null => {
    if (!ticket || !document.pdfUrl) {
      return null;
    }

    return invoiceMessage({
      garageName: garageName(),
      customer: document.customerName ?? ticket.customer,
      docType: document.docType,
      docnum: document.docnum,
      total: document.total,
      car: document.vehicle?.car ?? ticket.car,
      plate: document.vehicle?.plate ?? ticket.plate,
      link: document.pdfUrl,
    });
  }, [ticket]);

  const sendDocument = useCallback((document: Invoice): void => {
    const message: string | null = messageFor(document);

    if (message === null) {
      Alert.alert(t('payment.docs.noPdf'));
      return;
    }

    const number: string | null = waNumber(ticket?.phone);

    if (!number) {
      Alert.alert(t('ticket.whatsapp.noPhoneTitle'), t('ticket.whatsapp.noPhoneBody'));
      return;
    }

    Linking.openURL(waLink(number, message)).catch((): void => Alert.alert(t('common.error'), t('ticket.whatsapp.openFailed')));
  }, [messageFor, t, ticket?.phone]);

  /** The same message through the share sheet of the phone: email, SMS, any app. */
  const shareDocument = useCallback(async (document: Invoice): Promise<void> => {
    const message: string | null = messageFor(document);

    if (message === null) {
      Alert.alert(t('payment.docs.noPdf'));
      return;
    }

    try {
      await Share.share({ message });
    } catch {
      /** The person closed the share sheet. That is a choice, not a failure. */
    }
  }, [messageFor, t]);

  return {
    offer,
    invoice,
    documents,
    owed,
    pending,
    unclaimed,
    busyText,
    request,
    answer,
    pay,
    issue,
    openDocument,
    sendDocument,
    shareDocument,
  };
}

/** The cards that the web charged, named for the warning on the screen. */
export function unclaimedNames(charges: readonly CardPayment[]): string {
  return charges.map(cardPaymentReference).filter(Boolean).join(', ') || '-';
}
