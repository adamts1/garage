/**
 * How the money of a credit note goes back to the customer.
 *
 * The credit dialog asks it, and the income report shows it under the bill.
 * Two cases need no question:
 *
 *   - A credit on a tax invoice that is not more than what the customer still owes
 *     gives no money back. It only lowers the debt.
 *   - A bill that the customer paid only by card gives the money back only
 *     to the card. This is the rule of the card companies, as the garage knows it.
 *
 * In all other cases the user selects the method.
 */

import { owedRemainder, receiptsFor, type Invoice } from './invoices';
import {
  DEBT_REDUCTION,
  DEFAULT_PAY_METHOD,
  payMethod,
  type PayMethod,
  type RefundMethod,
} from './payment';

/** One payment that a bill received, with its method when the document records one. */
export interface BillPayment {
  method: PayMethod | null;
  amount: number;
}

export enum RefundChoiceKind {
  /** The method follows from the bill. The dialog tells it and asks nothing. */
  Fixed = 'fixed',
  /** The user selects the method. */
  Pick = 'pick',
}

export type RefundChoice =
  | { kind: RefundChoiceKind.Fixed; method: RefundMethod }
  | { kind: RefundChoiceKind.Pick; defaultMethod: PayMethod };

/**
 * Gives the payments that one money document records.
 * The check is `Array.isArray`, because a partial row (a test, an old cache) can have no `payments` field.
 */
function paymentsOf(document: Invoice): BillPayment[] {
  if (Array.isArray(document.payments)) {
    return document.payments.map((part) => ({
      method: payMethod(part.method),
      amount: part.amount,
    }));
  }

  return [{
    method: payMethod(document.payMethod),
    amount: document.total,
  }];
}

/**
 * Gives the payments that a bill received.
 * An invoice-receipt records its own payments.
 * A tax invoice receives its payments on the receipts against it.
 */
export function billPayments(bill: Invoice, allInvoices: readonly Invoice[]): BillPayment[] {
  if (bill.docType === 'invoice_receipt') {
    return paymentsOf(bill);
  }

  if (bill.docType === 'tax_invoice') {
    return receiptsFor(bill, allInvoices).flatMap(paymentsOf);
  }

  return [];
}

/** Tells if all the money of a bill came by card. */
function isPaidOnlyByCard(payments: readonly BillPayment[]): boolean {
  return payments.length > 0 && payments.every((payment) => payment.method === 'card');
}

/** Gives the method that brought the most money, or cash when nothing is recorded. */
function largestMethod(payments: readonly BillPayment[]): PayMethod {
  let largest: BillPayment | null = null;

  for (const payment of payments) {
    if (payment.method !== null && (largest === null || payment.amount > largest.amount)) {
      largest = payment;
    }
  }

  return largest?.method ?? DEFAULT_PAY_METHOD;
}

/**
 * What the credit dialog must know about the bill.
 * Plain data, because the dialog gets it as properties and the amount changes while the user types.
 */
export interface RefundContext {
  /** What the customer still owes on the bill. Always zero on an invoice-receipt. */
  owed: number;
  payments: BillPayment[];
}

export function refundContext(bill: Invoice, allInvoices: readonly Invoice[]): RefundContext {
  return {
    owed: owedRemainder(bill, allInvoices),
    payments: billPayments(bill, allInvoices),
  };
}

/** Tells the credit dialog how to get the refund method for a new credit of `amount`. */
export function refundChoice(context: RefundContext, amount: number): RefundChoice {
  if (context.owed > 0 && amount <= context.owed) {
    return {
      kind: RefundChoiceKind.Fixed,
      method: DEBT_REDUCTION,
    };
  }

  const payments: readonly BillPayment[] = context.payments;

  if (isPaidOnlyByCard(payments)) {
    return {
      kind: RefundChoiceKind.Fixed,
      method: 'card',
    };
  }

  return {
    kind: RefundChoiceKind.Pick,
    defaultMethod: largestMethod(payments),
  };
}

/**
 * Gives the refund method of a credit note that is on file.
 *
 * A note from before 20261209090000 does not record its method.
 * For such a note the bill tells the method in the two cases that need no question.
 * The case of a tax invoice uses "nothing paid on it", because the balance on
 * the day of the credit is not known any more. Null means "not known".
 */
export function refundMethodOf(note: Invoice, allInvoices: readonly Invoice[]): RefundMethod | null {
  if (note.refundMethod !== null) {
    return note.refundMethod;
  }

  const bill: Invoice | undefined = allInvoices.find((invoice) => invoice.id === note.creditsInvoiceId);

  if (bill === undefined) {
    return null;
  }

  const payments: BillPayment[] = billPayments(bill, allInvoices);

  if (bill.docType === 'tax_invoice' && payments.length === 0) {
    return DEBT_REDUCTION;
  }

  if (isPaidOnlyByCard(payments)) {
    return 'card';
  }

  return null;
}
