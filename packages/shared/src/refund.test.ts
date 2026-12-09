import { describe, expect, it } from 'vitest';
import type { Invoice } from './invoices';
import {
  RefundProblem,
  allRefundParts,
  defaultMoneyParts,
  isCardOnly,
  moneyPartsProblem,
  refundContext,
  refundPartsOf,
} from './refund';

let nextId: number = 0;

function makeDocument(override: Partial<Invoice>): Invoice {
  nextId += 1;

  return {
    id: `doc-${nextId}`,
    ticketId: null,
    ticketKey: null,
    docType: 'invoice_receipt',
    provider: 'icount',
    docnum: String(nextId),
    allocationNumber: null,
    pdfUrl: null,
    issuedAt: '2026-12-01T10:00:00.000Z',
    customerName: null,
    customerIdNumber: null,
    customerAddress: null,
    customerPhone: null,
    lines: [],
    subtotal: 1000,
    vatRate: 0.18,
    vat: 180,
    total: 1180,
    payMethod: 'cash',
    payReference: null,
    payments: null,
    vehicle: null,
    status: 'issued',
    cancelledBy: null,
    creditsInvoiceId: null,
    paysInvoiceId: null,
    refundParts: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...override,
  };
}

describe('refundContext', () => {
  it('gives each method of a split payment its own capacity, largest first', () => {
    const bill: Invoice = makeDocument({
      payMethod: null,
      payments: [
        { method: 'cash', amount: 300 },
        { method: 'card', amount: 880 },
      ],
    });

    expect(refundContext(bill, [bill])).toEqual({
      owed: 0,
      capacities: [
        { method: 'card', amount: 880 },
        { method: 'cash', amount: 300 },
      ],
    });
  });

  it('takes earlier refunds off the capacity of their method', () => {
    const bill: Invoice = makeDocument({
      payMethod: null,
      payments: [
        { method: 'cash', amount: 590 },
        { method: 'card', amount: 590 },
      ],
    });
    const earlier: Invoice = makeDocument({
      docType: 'credit_note',
      total: 200,
      creditsInvoiceId: bill.id,
      refundParts: [{ method: 'card', amount: 200 }],
    });

    expect(refundContext(bill, [bill, earlier]).capacities).toEqual([
      { method: 'cash', amount: 590 },
      { method: 'card', amount: 390 },
    ]);
  });
});

describe('defaultMoneyParts', () => {
  const halfAndHalf: Invoice = makeDocument({
    payMethod: null,
    payments: [
      { method: 'card', amount: 590 },
      { method: 'cash', amount: 590 },
    ],
  });

  it('gives each method back what it paid for a full credit', () => {
    expect(defaultMoneyParts(refundContext(halfAndHalf, [halfAndHalf]), 1180)).toEqual([
      { method: 'card', amount: 590 },
      { method: 'cash', amount: 590 },
    ]);
  });

  it('fills the largest method first for a part credit', () => {
    expect(defaultMoneyParts(refundContext(halfAndHalf, [halfAndHalf]), 300)).toEqual([
      { method: 'card', amount: 300 },
    ]);
  });

  it('gives only the money above the debt on a tax invoice', () => {
    const bill: Invoice = makeDocument({
      docType: 'tax_invoice',
      payMethod: null,
    });
    const receipt: Invoice = makeDocument({
      docType: 'receipt',
      payMethod: 'card',
      total: 1000,
      paysInvoiceId: bill.id,
    });
    const context = refundContext(bill, [bill, receipt]);

    expect(defaultMoneyParts(context, 180)).toEqual([]);
    expect(allRefundParts(context, 500, defaultMoneyParts(context, 500))).toEqual([
      { method: 'debt_reduction', amount: 180 },
      { method: 'card', amount: 320 },
    ]);
  });
});

describe('moneyPartsProblem', () => {
  const halfAndHalf: Invoice = makeDocument({
    payMethod: null,
    payments: [
      { method: 'card', amount: 590 },
      { method: 'cash', amount: 590 },
    ],
  });
  const context = refundContext(halfAndHalf, [halfAndHalf]);

  it('accepts a split that adds up and keeps the card in its limit', () => {
    expect(moneyPartsProblem(context, 1180, [
      { method: 'card', amount: 590 },
      { method: 'cash', amount: 590 },
    ])).toBeNull();
  });

  /**
   * The question of the garage: the bill was half card and half cash.
   * The full amount cannot go back to the card.
   */
  it('refuses the full amount to the card when the card paid only half', () => {
    expect(moneyPartsProblem(context, 1180, [{ method: 'card', amount: 1180 }])).toBe(RefundProblem.CardOverLimit);
  });

  it('refuses parts that do not add up', () => {
    expect(moneyPartsProblem(context, 1180, [{ method: 'cash', amount: 1000 }])).toBe(RefundProblem.WrongSum);
  });

  it('refuses a part without an amount', () => {
    expect(moneyPartsProblem(context, 1180, [
      { method: 'cash', amount: 1180 },
      { method: 'bit', amount: Number.NaN },
    ])).toBe(RefundProblem.BadAmount);
  });

  it('accepts more cash than the cash paid', () => {
    expect(moneyPartsProblem(context, 1180, [{ method: 'cash', amount: 1180 }])).toBeNull();
  });
});

describe('isCardOnly', () => {
  it('is true only when every payment was by card', () => {
    const card: Invoice = makeDocument({ payMethod: 'card' });
    const cash: Invoice = makeDocument({ payMethod: 'cash' });

    expect(isCardOnly(refundContext(card, [card]))).toBe(true);
    expect(isCardOnly(refundContext(cash, [cash]))).toBe(false);
  });
});

describe('refundPartsOf', () => {
  it('reads the parts that the note records', () => {
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      refundParts: [{ method: 'bit', amount: 1180 }],
    });

    expect(refundPartsOf(note, [note])).toEqual([{ method: 'bit', amount: 1180 }]);
  });

  it('finds the card from the bill for an old note', () => {
    const bill: Invoice = makeDocument({ payMethod: 'card' });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      creditsInvoiceId: bill.id,
    });

    expect(refundPartsOf(note, [bill, note])).toEqual([{ method: 'card', amount: 1180 }]);
  });

  it('finds a debt reduction for an old note on an unpaid tax invoice', () => {
    const bill: Invoice = makeDocument({
      docType: 'tax_invoice',
      payMethod: null,
    });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      creditsInvoiceId: bill.id,
    });

    expect(refundPartsOf(note, [bill, note])).toEqual([{ method: 'debt_reduction', amount: 1180 }]);
  });

  it('does not guess for an old note on a cash bill', () => {
    const bill: Invoice = makeDocument({ payMethod: 'cash' });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      creditsInvoiceId: bill.id,
    });

    expect(refundPartsOf(note, [bill, note])).toBeNull();
  });
});
