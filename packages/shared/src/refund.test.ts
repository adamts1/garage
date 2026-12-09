import { describe, expect, it } from 'vitest';
import type { Invoice } from './invoices';
import { RefundChoiceKind, refundChoice, refundContext, refundMethodOf } from './refund';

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
    refundMethod: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...override,
  };
}

describe('refundChoice', () => {
  it('fixes the card for a bill paid only by card', () => {
    const bill: Invoice = makeDocument({ payMethod: 'card' });

    expect(refundChoice(refundContext(bill, [bill]), 100)).toEqual({
      kind: RefundChoiceKind.Fixed,
      method: 'card',
    });
  });

  it('fixes the card when every part of a split payment is a card', () => {
    const bill: Invoice = makeDocument({
      payMethod: null,
      payments: [
        { method: 'card', amount: 500 },
        { method: 'card', amount: 680 },
      ],
    });

    expect(refundChoice(refundContext(bill, [bill]), 100).kind).toBe(RefundChoiceKind.Fixed);
  });

  it('asks for a bill paid in cash, and offers cash first', () => {
    const bill: Invoice = makeDocument({ payMethod: 'cash' });

    expect(refundChoice(refundContext(bill, [bill]), 100)).toEqual({
      kind: RefundChoiceKind.Pick,
      defaultMethod: 'cash',
    });
  });

  it('asks for a split of cash and card, and offers the larger part first', () => {
    const bill: Invoice = makeDocument({
      payMethod: null,
      payments: [
        { method: 'cash', amount: 300 },
        { method: 'card', amount: 880 },
      ],
    });

    expect(refundChoice(refundContext(bill, [bill]), 100)).toEqual({
      kind: RefundChoiceKind.Pick,
      defaultMethod: 'card',
    });
  });

  it('gives a debt reduction for a credit up to what is owed on a tax invoice', () => {
    const bill: Invoice = makeDocument({
      docType: 'tax_invoice',
      payMethod: null,
    });

    expect(refundChoice(refundContext(bill, [bill]), 1180)).toEqual({
      kind: RefundChoiceKind.Fixed,
      method: 'debt_reduction',
    });
  });

  it('gives money back for a credit above what is owed, by the method of the receipts', () => {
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
    const all: Invoice[] = [bill, receipt];

    expect(refundChoice(refundContext(bill, all), 180).kind).toBe(RefundChoiceKind.Fixed);
    expect(refundChoice(refundContext(bill, all), 500)).toEqual({
      kind: RefundChoiceKind.Fixed,
      method: 'card',
    });
  });
});

describe('refundMethodOf', () => {
  it('reads the method that the note records', () => {
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      refundMethod: 'bit',
    });

    expect(refundMethodOf(note, [note])).toBe('bit');
  });

  it('finds the card from the bill for an old note', () => {
    const bill: Invoice = makeDocument({ payMethod: 'card' });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      creditsInvoiceId: bill.id,
    });

    expect(refundMethodOf(note, [bill, note])).toBe('card');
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

    expect(refundMethodOf(note, [bill, note])).toBe('debt_reduction');
  });

  it('does not guess for an old note on a cash bill', () => {
    const bill: Invoice = makeDocument({ payMethod: 'cash' });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      creditsInvoiceId: bill.id,
    });

    expect(refundMethodOf(note, [bill, note])).toBeNull();
  });
});
