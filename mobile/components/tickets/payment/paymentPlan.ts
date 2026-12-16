/**
 * The arithmetic of one visit's payments on the phone: what the parts add up
 * to, which document follows them, and how a typed amount is read.
 * No screen code is here, so that a test can cover each rule.
 */

import { partHasCardDetails, paymentsTotal, type PayMethod, type PaymentPart } from '@garage/shared';

/** What the payment sheet is open for. */
export enum PaymentMode {
  /** The job ends: the ticket closes, and the money of the visit is taken. */
  Close = 'close',
  /** Money arrives against a tax invoice that was issued earlier. */
  Collect = 'collect',
}

/** The document that follows the money of one visit. */
export enum BillPlan {
  /** All the money came: one invoice-receipt that names every method. */
  Receipt = 'receipt',
  /** Part of the money came: a tax invoice for the job, and a receipt for the part. */
  InvoiceAndReceipt = 'invoice_and_receipt',
  /** No money came: a tax invoice alone, and the balance stays open. */
  Invoice = 'invoice',
}

/** What is wrong with a typed amount, if anything. */
export enum AmountProblem {
  None = 'none',
  Empty = 'empty',
  NotANumber = 'not_a_number',
  TooMuch = 'too_much',
}

/** Four digits in the reference field of a card are its last four digits. */
const LAST_FOUR_DIGITS = /^\d{4}$/;

export const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * The phone never charges a card through the clearing provider.
 * Thus there is no rounding tolerance: the parts must reach the total.
 */
export function isPaidInFull(parts: readonly PaymentPart[], total: number): boolean {
  return parts.length > 0 && paymentsTotal(parts) >= round2(total);
}

/** Which document follows the money. */
export function billPlanFor(parts: readonly PaymentPart[], total: number): BillPlan {
  if (isPaidInFull(parts, total)) {
    return BillPlan.Receipt;
  }

  if (parts.length > 0) {
    return BillPlan.InvoiceAndReceipt;
  }

  return BillPlan.Invoice;
}

/**
 * The parts as the server wants them for an invoice-receipt.
 * One plain part is not sent: the server reads the method and the reference
 * from the ticket. Several parts, or one card with its details, are sent.
 */
export function partsToSend(parts: readonly PaymentPart[]): PaymentPart[] | undefined {
  if (parts.length > 1 || parts.some(partHasCardDetails)) {
    return [...parts];
  }

  return undefined;
}

/** What the payment sheet gives back when the person confirms. */
export interface PaymentAnswer {
  /** The stored code. Null for the open charge, which takes no money. */
  method: PayMethod | null;
  /** What is taken by this method, VAT included. Zero for the open charge. */
  amount: number;
  /** The last digits of a card, a cheque number, a transfer reference. Empty when none was typed. */
  reference: string;
  /** The approval number from the slip of the terminal. Empty when none was typed. */
  approvalNumber: string;
  /** Regular installments on a card. One for a single payment and for every other method. */
  installments: number;
}

/**
 * One answer as a payment among the others of the visit.
 * The caller makes sure that the answer has a method.
 */
export function partOf(answer: PaymentAnswer): PaymentPart {
  const method: PayMethod = answer.method ?? 'other';
  const reference: string = answer.reference.trim();
  const approvalNumber: string = answer.approvalNumber.trim();
  const part: PaymentPart = { method, amount: answer.amount };

  if (reference !== '') {
    part.reference = reference;
  }

  if (method !== 'card') {
    return part;
  }

  if (answer.installments > 1) {
    part.installments = answer.installments;
  }

  if (LAST_FOUR_DIGITS.test(reference)) {
    part.cardLast4 = reference;
  }

  if (approvalNumber !== '') {
    part.approvalNumber = approvalNumber;
  }

  return part;
}

/** A Hebrew keyboard offers a comma for the decimal point. */
export function parseAmount(text: string): number {
  return Number(text.trim().replace(',', '.'));
}

/** Checks a typed amount against the most that this round can take. */
export function amountProblem(text: string, max: number): AmountProblem {
  if (text.trim() === '') {
    return AmountProblem.Empty;
  }

  const amount: number = parseAmount(text);

  if (!Number.isFinite(amount) || amount <= 0) {
    return AmountProblem.NotANumber;
  }

  if (round2(amount) > round2(max)) {
    return AmountProblem.TooMuch;
  }

  return AmountProblem.None;
}
