/**
 * How the money of a credit note goes back to the customer.
 *
 * The credit dialog asks it, and the income report shows it under the bill.
 * One credit note can go back in parts, because one bill can be paid in parts:
 * half by card and half in cash.
 *
 * Three rules:
 *
 *   - On a tax invoice, the credit first lowers what the customer still owes.
 *     That part gives no money back (`debt_reduction`).
 *   - The money of a card payment goes back only to the card, and never more
 *     than the card paid. This is the rule of the card companies, as the garage knows it.
 *   - The other methods have no limit. The garage can give cash back for a bit payment.
 */

import { creditNotesFor, owedRemainder, receiptsFor, type Invoice } from './invoices';
import {
  DEBT_REDUCTION,
  DEFAULT_PAY_METHOD,
  payMethod,
  type PayMethod,
  type RefundPart,
} from './payment';

/** The money that a bill can still give back by one payment method. */
export interface MethodCapacity {
  method: PayMethod;
  /** What the method paid, less what earlier credit notes gave back by it. */
  amount: number;
}

/**
 * What the credit dialog must know about the bill.
 * Plain data, because the dialog gets it as properties and the amount changes while the user types.
 */
export interface RefundContext {
  /** What the customer still owes on the bill. Always zero on an invoice-receipt. */
  owed: number;
  /** One entry for each method that paid the bill, largest first. */
  capacities: MethodCapacity[];
}

/** Why a list of refund parts cannot go on the credit note. */
export enum RefundProblem {
  /** A part has no amount, or an amount of zero or less. */
  BadAmount = 'badAmount',
  /** The parts do not add up to the money that goes back. */
  WrongSum = 'wrongSum',
  /** The card parts are more than the card paid. */
  CardOverLimit = 'cardOverLimit',
}

/** The difference that the sums accept, for the rounding of each part. */
const TOLERANCE = 0.005;

function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/** Gives the payments that one money document records, with a known method only. */
function paymentsOf(document: Invoice): MethodCapacity[] {
  /**
   * The check is `Array.isArray`, because a partial row (a test, an old cache) can have no `payments` field.
   */
  if (Array.isArray(document.payments)) {
    return document.payments.flatMap((part) => {
      const method: PayMethod | null = payMethod(part.method);

      return method === null ? [] : [{ method, amount: part.amount }];
    });
  }

  const method: PayMethod | null = payMethod(document.payMethod);

  return method === null ? [] : [{ method, amount: document.total }];
}

/**
 * Gives the payments that a bill received.
 * An invoice-receipt records its own payments.
 * A tax invoice receives its payments on the receipts against it.
 */
function billPayments(bill: Invoice, allInvoices: readonly Invoice[]): MethodCapacity[] {
  if (bill.docType === 'invoice_receipt') {
    return paymentsOf(bill);
  }

  if (bill.docType === 'tax_invoice') {
    return receiptsFor(bill, allInvoices).flatMap(paymentsOf);
  }

  return [];
}

/** Adds the amounts of the same method together. */
function sumByMethod(entries: readonly MethodCapacity[]): Map<PayMethod, number> {
  const sums: Map<PayMethod, number> = new Map();

  for (const entry of entries) {
    sums.set(entry.method, roundMoney((sums.get(entry.method) ?? 0) + entry.amount));
  }

  return sums;
}

/**
 * Gives the refund parts of a credit note that is on file.
 *
 * A note from before 20261209090000 does not record its parts.
 * For such a note the bill tells the method when only one answer is possible:
 * a bill paid only by card, or a tax invoice with nothing paid on it.
 * Null means "not known".
 */
export function refundPartsOf(note: Invoice, allInvoices: readonly Invoice[]): RefundPart[] | null {
  if (Array.isArray(note.refundParts)) {
    return note.refundParts;
  }

  const bill: Invoice | undefined = allInvoices.find((invoice) => invoice.id === note.creditsInvoiceId);

  if (bill === undefined) {
    return null;
  }

  const methods: PayMethod[] = [...sumByMethod(billPayments(bill, allInvoices)).keys()];

  if (bill.docType === 'tax_invoice' && methods.length === 0) {
    return [{ method: DEBT_REDUCTION, amount: note.total }];
  }

  if (methods.length === 1 && methods[0] === 'card') {
    return [{ method: 'card', amount: note.total }];
  }

  return null;
}

/**
 * Gives what the dialog must know about a bill.
 * Earlier credit notes use up the methods that they gave back by.
 */
export function refundContext(bill: Invoice, allInvoices: readonly Invoice[]): RefundContext {
  const paid: Map<PayMethod, number> = sumByMethod(billPayments(bill, allInvoices));

  const earlierParts: RefundPart[] = creditNotesFor(bill, allInvoices)
    .flatMap((note) => refundPartsOf(note, allInvoices) ?? []);

  for (const part of earlierParts) {
    if (part.method !== DEBT_REDUCTION && paid.has(part.method)) {
      paid.set(part.method, roundMoney((paid.get(part.method) ?? 0) - part.amount));
    }
  }

  const capacities: MethodCapacity[] = [...paid.entries()]
    .map(([method, amount]) => ({ method, amount: Math.max(0, amount) }))
    .sort((first, second) => second.amount - first.amount);

  return {
    owed: owedRemainder(bill, allInvoices),
    capacities,
  };
}

/** The part of a credit that only lowers the debt. It always comes first. */
export function debtPartOf(context: RefundContext, amount: number): number {
  return roundMoney(Math.min(Math.max(0, amount), context.owed));
}

/** The most money that can go back to the card. */
export function cardLimitOf(context: RefundContext): number {
  return context.capacities.find((capacity) => capacity.method === 'card')?.amount ?? 0;
}

/**
 * Gives the parts that the dialog offers first, for the money that goes back.
 * Each method gets back up to what it paid, the largest first.
 * Money above all the payments goes to the largest method that is not a card.
 */
export function defaultMoneyParts(context: RefundContext, amount: number): RefundPart[] {
  let left: number = roundMoney(amount - debtPartOf(context, amount));
  const parts: RefundPart[] = [];

  for (const capacity of context.capacities) {
    if (left <= 0) {
      break;
    }

    const share: number = roundMoney(Math.min(left, capacity.amount));

    if (share > 0) {
      parts.push({ method: capacity.method, amount: share });
      left = roundMoney(left - share);
    }
  }

  if (left > 0) {
    const fallback: PayMethod = context.capacities.find((capacity) => capacity.method !== 'card')?.method ?? DEFAULT_PAY_METHOD;
    const existing: RefundPart | undefined = parts.find((part) => part.method === fallback);

    if (existing === undefined) {
      parts.push({ method: fallback, amount: left });
    } else {
      existing.amount = roundMoney(existing.amount + left);
    }
  }

  return parts;
}

/**
 * Checks the money parts that the user typed for a credit of `amount`.
 * Null means that the parts are correct.
 */
export function moneyPartsProblem(
  context: RefundContext,
  amount: number,
  parts: readonly RefundPart[],
): RefundProblem | null {
  if (parts.some((part) => !Number.isFinite(part.amount) || part.amount <= 0)) {
    return RefundProblem.BadAmount;
  }

  const moneyBack: number = roundMoney(amount - debtPartOf(context, amount));
  const sum: number = roundMoney(parts.reduce((total, part) => total + part.amount, 0));

  if (Math.abs(sum - moneyBack) > TOLERANCE) {
    return RefundProblem.WrongSum;
  }

  const toCard: number = parts
    .filter((part) => part.method === 'card')
    .reduce((total, part) => total + part.amount, 0);

  if (toCard - cardLimitOf(context) > TOLERANCE) {
    return RefundProblem.CardOverLimit;
  }

  return null;
}

/** Gives all the parts of the credit note: the debt part first, then the money parts. */
export function allRefundParts(context: RefundContext, amount: number, moneyParts: readonly RefundPart[]): RefundPart[] {
  const debt: number = debtPartOf(context, amount);
  const debtParts: RefundPart[] = debt > 0 ? [{ method: DEBT_REDUCTION, amount: debt }] : [];

  return [...debtParts, ...moneyParts];
}

/** Tells if all the money that goes back must go to the card, thus the dialog has nothing to ask. */
export function isCardOnly(context: RefundContext): boolean {
  return context.capacities.length > 0 && context.capacities.every((capacity) => capacity.method === 'card');
}
