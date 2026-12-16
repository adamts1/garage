import { describe, expect, it } from 'vitest';
import type { PaymentPart } from '@garage/shared';
import {
  AmountProblem, BillPlan, amountProblem, billPlanFor, isPaidInFull, parseAmount, partOf, partsToSend,
  type PaymentAnswer,
} from './paymentPlan';

const answer = (over: Partial<PaymentAnswer> = {}): PaymentAnswer => ({
  method: 'cash',
  amount: 500,
  reference: '',
  approvalNumber: '',
  installments: 1,
  ...over,
});

describe('which document follows the money', () => {
  it('is one receipt when the parts reach the total', () => {
    const parts: PaymentPart[] = [{ method: 'cash', amount: 300 }, { method: 'bit', amount: 700 }];
    expect(isPaidInFull(parts, 1000)).toBe(true);
    expect(billPlanFor(parts, 1000)).toBe(BillPlan.Receipt);
  });

  it('is a tax invoice and a receipt when part of the money came', () => {
    const parts: PaymentPart[] = [{ method: 'cash', amount: 300 }];
    expect(isPaidInFull(parts, 1000)).toBe(false);
    expect(billPlanFor(parts, 1000)).toBe(BillPlan.InvoiceAndReceipt);
  });

  it('is a tax invoice alone when no money came', () => {
    expect(billPlanFor([], 1000)).toBe(BillPlan.Invoice);
  });

  it('has no rounding tolerance, because the phone charges no card through the provider', () => {
    expect(isPaidInFull([{ method: 'cash', amount: 999.99 }], 1000)).toBe(false);
  });
});

describe('the parts that go to the server', () => {
  it('sends nothing for one plain part: the server reads the ticket', () => {
    expect(partsToSend([{ method: 'cash', amount: 100 }])).toBeUndefined();
  });

  it('sends several parts', () => {
    const parts: PaymentPart[] = [{ method: 'cash', amount: 50 }, { method: 'card', amount: 50 }];
    expect(partsToSend(parts)).toEqual(parts);
  });

  it('sends one card when it has details that the ticket cannot hold', () => {
    const parts: PaymentPart[] = [{ method: 'card', amount: 100, installments: 3 }];
    expect(partsToSend(parts)).toEqual(parts);
  });
});

describe('an answer as a payment part', () => {
  it('keeps only what was typed', () => {
    expect(partOf(answer())).toEqual({ method: 'cash', amount: 500 });
    expect(partOf(answer({ method: 'cheque', reference: ' 1234567 ' }))).toEqual({
      method: 'cheque', amount: 500, reference: '1234567',
    });
  });

  it('reads the last four digits, the approval number and the installments of a card', () => {
    expect(partOf(answer({ method: 'card', reference: '4321', approvalNumber: '00987', installments: 3 }))).toEqual({
      method: 'card', amount: 500, reference: '4321', installments: 3, cardLast4: '4321', approvalNumber: '00987',
    });
  });

  it('does not read a card reference that is not four digits as the last digits', () => {
    expect(partOf(answer({ method: 'card', reference: '12' }))).toEqual({ method: 'card', amount: 500, reference: '12' });
  });

  it('gives installments to a card only', () => {
    expect(partOf(answer({ method: 'cash', installments: 3 }))).toEqual({ method: 'cash', amount: 500 });
  });
});

describe('a typed amount', () => {
  it('reads a comma as the decimal point', () => {
    expect(parseAmount('12,50')).toBe(12.5);
  });

  it('refuses an empty text, a text that is not a number, zero, and more than the bill', () => {
    expect(amountProblem('', 100)).toBe(AmountProblem.Empty);
    expect(amountProblem('abc', 100)).toBe(AmountProblem.NotANumber);
    expect(amountProblem('0', 100)).toBe(AmountProblem.NotANumber);
    expect(amountProblem('100.01', 100)).toBe(AmountProblem.TooMuch);
  });

  it('accepts the whole bill and a part of it', () => {
    expect(amountProblem('100', 100)).toBe(AmountProblem.None);
    expect(amountProblem('40', 100)).toBe(AmountProblem.None);
  });
});
