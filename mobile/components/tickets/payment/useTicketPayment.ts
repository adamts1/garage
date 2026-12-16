/**
 * The money of one ticket on the phone: the documents that exist, what is
 * still owed, and the three acts that the web ticket page does too:
 *
 *   - close:   the job ends, the money of the visit is taken, the document follows;
 *   - collect: money arrives against a tax invoice that was issued earlier;
 *   - issue:   a document by hand, for a ticket that is paid or closed without one.
 *
 * Only a garage that does not charge cards through the system gets these.
 * There, a card is a payment taken on a terminal that the system does not
 * talk to, and the phone records it as the web does. A garage with a provider
 * takes its money on the web, where the card is charged for real.
 *
 * The rules mirror src/pages/Ticket/useTicketPage.ts. See the comments there
 * for the history behind each one.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Share } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  cardPaymentsActive, collectInvoice, currentBill, finalPriceExcess, garageName, installmentsAllowed, invoiceMessage,
  invoicingActive, issueInvoice, listTicketInvoices, mainPayMethod, money, owedRemainder, paymentsTotal, pendingPayments,
  setPendingPayments, subscribeToInvoices, ticketDocuments, waLink, waNumber, worksSummary,
  type BillDocType, type CardSettings, type Invoice, type PaymentPart, type Ticket, type TicketDocuments,
} from '@garage/shared';
import type { PaymentRequest } from './PaymentSheet';
import {
  BillPlan, PaymentMode, billPlanFor, isPaidInFull, partOf, partsToSend, round2, type PaymentAnswer,
} from './paymentPlan';

/** Whether the phone offers to take money on this ticket, and why not. */
export enum PaymentOffer {
  /** The settings of the garage are not read yet. */
  Unknown = 'unknown',
  Offered = 'offered',
  /** The garage charges cards through the system: money is taken on the web. */
  CardOnline = 'card_online',
  /** The settings could not be read. Nothing is guessed. */
  SettingsFailed = 'settings_failed',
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
  hasInvoicing: boolean;
  /** The bill of the ticket, or null. */
  invoice: Invoice | null;
  documents: TicketDocuments;
  /** What the customer still owes on an open tax invoice. */
  owed: number;
  /** Money taken earlier and on no document yet. */
  pending: PaymentPart[];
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

/** The total of a visit: the works when there are any, else the amount of the ticket. */
function totalOf(ticket: Ticket): number {
  const works = ticket.works ?? [];

  if (works.length === 0) {
    return round2(ticket.amount);
  }

  return round2(worksSummary(works, ticket.finalPrice).total);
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

export function useTicketPayment(ticket: Ticket | undefined): TicketPayment {
  const { t } = useTranslation();
  const ticketKey: string = ticket?.k ?? '';

  const [settings, setSettings] = useState<CardSettings | null>(null);
  const [offer, setOffer] = useState<PaymentOffer>(PaymentOffer.Unknown);
  const [hasInvoicing, setHasInvoicing] = useState<boolean>(false);
  const [ticketDocs, setTicketDocs] = useState<Invoice[]>([]);
  const [pending, setPending] = useState<PaymentPart[]>([]);
  const [busyText, setBusyText] = useState<string | null>(null);
  const [request, setRequest] = useState<PaymentRequest | null>(null);

  /** Resolves the promise of the sheet that is open. */
  const resolver = useRef<((answer: PaymentAnswer | null) => void) | null>(null);

  /**
   * The settings of the garage are read once per ticket opened.
   * A failed read offers nothing: recording a card as paid at a garage that
   * charges cards through the system would be a payment that never happened.
   */
  useEffect((): (() => void) => {
    let isAlive = true;
    setOffer(PaymentOffer.Unknown);

    if (ticketKey === '') {
      return () => { isAlive = false; };
    }

    cardPaymentsActive()
      .then((read: CardSettings): void => {
        if (!isAlive) {
          return;
        }
        setSettings(read);
        setOffer(read.active ? PaymentOffer.CardOnline : PaymentOffer.Offered);
      })
      .catch((): void => {
        if (isAlive) {
          setOffer(PaymentOffer.SettingsFailed);
        }
      });

    invoicingActive()
      .then((isActive: boolean): void => {
        if (isAlive) {
          setHasInvoicing(isActive);
        }
      })
      .catch((): void => {});

    return () => { isAlive = false; };
  }, [ticketKey]);

  /** The documents of the ticket follow the database: a document issued on the web lands here too. */
  const reloadDocuments = useCallback(async (): Promise<void> => {
    if (ticketKey === '') {
      return;
    }

    const [docs, waiting] = await Promise.all([
      listTicketInvoices(ticketKey).catch((): Invoice[] => []),
      pendingPayments(ticketKey),
    ]);
    setTicketDocs(docs);
    setPending(waiting);
  }, [ticketKey]);

  useEffect((): (() => void) => {
    let isAlive = true;
    setTicketDocs([]);
    setPending([]);

    if (ticketKey === '') {
      return () => { isAlive = false; };
    }

    const load = (): void => {
      void Promise.all([listTicketInvoices(ticketKey).catch((): Invoice[] => []), pendingPayments(ticketKey)])
        .then(([docs, waiting]): void => {
          if (isAlive) {
            setTicketDocs(docs);
            setPending(waiting);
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
      canPartial: hasInvoicing,
      hasInvoicing,
      docnum,
      maxInstallments: installmentsAllowed(settings ?? { maxInstallments: 1, installmentsMinAmount: 0 }, total),
    };
  }, [hasInvoicing, settings, ticket]);

  /**
   * One visit's payments, gathered before anything is issued.
   * After every part the sheet opens again on what is left, so that the
   * visit gets one document that names every method. The rounds end when
   * nothing is owed or the sheet is closed.
   */
  const gather = useCallback(async (parts: PaymentPart[], due: number, docnum: string): Promise<PaymentPart[]> => {
    let left: number = round2(due - paymentsTotal(parts));

    while (left > 0) {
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

  /** The document for a ticket, with money that is pending or typed now. True when the ticket was saved. */
  const closeWith = useCallback(async (parts: PaymentPart[], total: number, context: PaymentContext): Promise<void> => {
    if (!ticket) {
      return;
    }

    const isPaid: boolean = isPaidInFull(parts, total);
    const isPartPaid: boolean = parts.length > 0 && !isPaid;
    const taken: number = paymentsTotal(parts);
    const methods: string = [...new Set(parts.map((part: PaymentPart): string => t(`payMethods.${part.method}`)))].join(' + ');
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

    if (!hasInvoicing) {
      Alert.alert(isPaid
        ? t('payment.paidNoInvoicing', { method: methods, total: money(total) })
        : t('payment.closedNoInvoicing', { total: money(total) }));
      return;
    }

    /**
     * Written down before the document is asked for. Cash and the rest exist
     * only on this screen until a document records them. The server clears
     * the note once a document records them. Best effort.
     */
    await setPendingPayments(ticket.k, parts).catch((): void => {});
    await billTaken(parts, total);
  }, [billTaken, hasInvoicing, t, ticket]);

  const pay = useCallback(async (context: PaymentContext): Promise<void> => {
    if (!ticket || offer !== PaymentOffer.Offered) {
      return;
    }

    /** A ticket with an open tax invoice is not closed again: it is collected on. */
    if (invoice && owed > 0) {
      await collectOn(invoice, owed, [...pending], context);
      return;
    }

    /** The server prices the document from the stored ticket, thus the edits are saved first. */
    if (!(await context.saveEdits())) {
      return;
    }

    const total: number = round2(context.total);
    const parts: PaymentPart[] = [...pending];

    /** Money taken earlier covers the bill: the document is confirmed, as the issue button confirms it. */
    if (isPaidInFull(parts, total)) {
      const isConfirmed: boolean = await askConfirm(
        t('payment.issue.title_invoice_receipt'),
        `${t('payment.issue.body_invoice_receipt', { amount: money(total), customer: ticket.customer })}\n\n${t('payment.issue.warning')}`,
        t('payment.issue.confirm'),
        t('common.cancel'),
      );

      if (!isConfirmed) {
        return;
      }
    }

    if (!isPaidInFull(parts, total)) {
      /** Money that is pending already is a round that was taken: the sheet opens on the rest, as collecting does. */
      const mode: PaymentMode = parts.length > 0 ? PaymentMode.Collect : PaymentMode.Close;
      const first: PaymentRequest | null = requestFor(mode, round2(total - paymentsTotal(parts)), paymentsTotal(parts), '');
      const given: PaymentAnswer | null = first ? await ask(first) : null;

      if (!given) {
        return;
      }

      if (given.method) {
        parts.push(partOf(given));

        if (!isPaidInFull(parts, total)) {
          await gather(parts, total, '');
        }
      }
    }

    await closeWith(parts, total, context);
  }, [ask, closeWith, collectOn, gather, invoice, offer, owed, pending, requestFor, ticket]);

  /** A document by hand, behind its own confirmation: the copy names the amount and says that the document cannot be deleted. */
  const issue = useCallback(async (docType: BillDocType, context: PaymentContext): Promise<void> => {
    if (!ticket || offer !== PaymentOffer.Offered) {
      return;
    }

    if (context.hasUnsavedEdits) {
      Alert.alert(t('payment.issue.saveFirst'));
      return;
    }

    const total: number = round2(context.total);

    /** Money taken earlier with no document: the document follows that money, not the button. */
    if (pending.length > 0) {
      await closeWith([...pending], total, context);
      return;
    }

    const isConfirmed: boolean = await askConfirm(
      t(`payment.issue.title_${docType}`),
      `${t(`payment.issue.body_${docType}`, { amount: money(total), customer: ticket.customer })}\n\n${t('payment.issue.warning')}`,
      t('payment.issue.confirm'),
      t('common.cancel'),
    );

    if (!isConfirmed) {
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
  }, [closeWith, offer, pending, reloadDocuments, run, t, ticket]);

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
    hasInvoicing,
    invoice,
    documents,
    owed,
    pending,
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
