import type { Invoice } from '@garage/shared';
import { describe, expect, it } from 'vitest';
import {
  PeriodPreset,
  UNRECORDED_METHOD,
  isPeriodPreset,
  moneyInParts,
  presetRange,
  summarise,
  type DateRange,
} from './incomeRollUp';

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
    issuedAt: '2026-08-05T10:00:00.000Z',
    customerName: null,
    customerIdNumber: null,
    customerAddress: null,
    customerPhone: null,
    lines: [],
    subtotal: 100,
    vatRate: 0.18,
    vat: 18,
    total: 118,
    payMethod: 'cash',
    payReference: null,
    payments: null,
    vehicle: null,
    status: 'issued',
    cancelledBy: null,
    creditsInvoiceId: null,
    paysInvoiceId: null,
    refundParts: null,
    createdAt: '2026-08-05T10:00:00.000Z',
    ...override,
  };
}

const ALL: DateRange = {
  from: '',
  to: '',
};

describe('summarise: billed', () => {
  it('counts a bill as money billed', () => {
    expect(summarise([makeDocument({})], ALL).totals.billed).toBe(118);
  });

  it('subtracts a credit note', () => {
    const bill: Invoice = makeDocument({});
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      subtotal: 50,
      vat: 9,
      total: 59,
      creditsInvoiceId: bill.id,
      payMethod: null,
    });

    const totals = summarise([bill, note], ALL).totals;

    expect(totals.billed).toBe(59);
    expect(totals.billedNet).toBe(50);
    expect(totals.billedVat).toBe(9);
    expect(totals.credited).toBe(59);
  });

  /**
   * A full credit note makes the bill "cancelled", and the note stays "issued".
   * The report must keep the bill, or the note subtracts a sale that was never added.
   */
  it('keeps a fully credited bill, thus the bill and its note give zero', () => {
    const bill: Invoice = makeDocument({ status: 'cancelled' });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      creditsInvoiceId: bill.id,
      payMethod: null,
    });

    const summary = summarise([bill, note], ALL);

    expect(summary.totals.billed).toBe(0);
    expect(summary.totals.billedVat).toBe(0);
    expect(summary.receipts[0].credits[0].note.id).toBe(note.id);
    expect(summary.otherCredits).toEqual([]);
  });

  it('keeps the bill in its own month when the credit note is in a later month', () => {
    const bill: Invoice = makeDocument({
      status: 'cancelled',
      issuedAt: '2026-07-20T10:00:00.000Z',
    });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      creditsInvoiceId: bill.id,
      payMethod: null,
      issuedAt: '2026-08-03T10:00:00.000Z',
    });

    const july = summarise([bill, note], { from: '2026-07-01', to: '2026-07-31' });
    const august = summarise([bill, note], { from: '2026-08-01', to: '2026-08-31' });

    expect(july.totals.billed).toBe(118);
    expect(august.totals.billed).toBe(-118);
  });

  it('does not add a receipt to the billed sum', () => {
    const invoice: Invoice = makeDocument({
      docType: 'tax_invoice',
      payMethod: null,
    });
    const receipt: Invoice = makeDocument({
      docType: 'receipt',
      subtotal: 118,
      vat: 0,
      total: 118,
      paysInvoiceId: invoice.id,
    });

    const totals = summarise([invoice, receipt], ALL).totals;

    expect(totals.billed).toBe(118);
    expect(totals.received).toBe(118);
  });
});

describe('summarise: received by payment method', () => {
  it('counts an invoice-receipt and a receipt as money that arrived', () => {
    const summary = summarise([
      makeDocument({ payMethod: 'cash', total: 100 }),
      makeDocument({ docType: 'receipt', payMethod: 'card', total: 50 }),
    ], ALL);

    expect(summary.totals.received).toBe(150);
    expect(summary.methodLines).toEqual([
      { method: 'cash', count: 1, received: 100, refunded: 0, net: 100 },
      { method: 'card', count: 1, received: 50, refunded: 0, net: 50 },
    ]);
  });

  it('splits a document with more than one payment between the methods', () => {
    const summary = summarise([
      makeDocument({
        payMethod: null,
        total: 300,
        payments: [
          { method: 'cash', amount: 100 },
          { method: 'card', amount: 200 },
        ],
      }),
      makeDocument({ payMethod: 'cash', total: 50 }),
    ], ALL);

    expect(summary.methodLines).toEqual([
      { method: 'cash', count: 2, received: 150, refunded: 0, net: 150 },
      { method: 'card', count: 1, received: 200, refunded: 0, net: 200 },
    ]);
  });

  it('reads the old Hebrew method names', () => {
    expect(moneyInParts(makeDocument({ payMethod: 'אשראי' }))[0].method).toBe('card');
  });

  it('puts a document without a method on its own row', () => {
    expect(moneyInParts(makeDocument({ payMethod: null }))[0].method).toBe(UNRECORDED_METHOD);
  });

  it('puts free text that has no code under "other"', () => {
    expect(moneyInParts(makeDocument({ payMethod: 'שובר' }))[0].method).toBe('other');
  });

  it('gives no money for a tax invoice or a credit note', () => {
    expect(moneyInParts(makeDocument({ docType: 'tax_invoice' }))).toEqual([]);
    expect(moneyInParts(makeDocument({ docType: 'credit_note' }))).toEqual([]);
  });

  /**
   * The money arrived. The credit note that gave it back is a separate line.
   */
  it('keeps the money of a fully credited invoice-receipt', () => {
    expect(summarise([makeDocument({ status: 'cancelled' })], ALL).totals.received).toBe(118);
  });
});

describe('summarise: tax invoices on open account', () => {
  it('gives the balance today, also with a receipt after the period', () => {
    const invoice: Invoice = makeDocument({
      docType: 'tax_invoice',
      payMethod: null,
      total: 1000,
      issuedAt: '2026-08-10T10:00:00.000Z',
    });
    const receipt: Invoice = makeDocument({
      docType: 'receipt',
      total: 400,
      paysInvoiceId: invoice.id,
      issuedAt: '2026-09-02T10:00:00.000Z',
    });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      total: 100,
      creditsInvoiceId: invoice.id,
      payMethod: null,
      issuedAt: '2026-09-03T10:00:00.000Z',
    });

    const august = summarise([invoice, receipt, note], { from: '2026-08-01', to: '2026-08-31' });

    expect(august.openInvoices).toHaveLength(1);
    expect(august.openInvoices[0]).toMatchObject({
      paid: 400,
      credited: 100,
      open: 500,
    });
    expect(august.totals.openBalance).toBe(500);
    expect(august.receipts).toEqual([]);
  });
});

describe('summarise: refunds under their bills', () => {
  it('takes a refund off the method that the note records', () => {
    const bill: Invoice = makeDocument({ payMethod: 'cash', total: 500 });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      payMethod: null,
      total: 200,
      creditsInvoiceId: bill.id,
      refundParts: [{ method: 'bit', amount: 200 }],
    });

    const summary = summarise([bill, note], ALL);

    expect(summary.methodLines).toEqual([
      { method: 'cash', count: 1, received: 500, refunded: 0, net: 500 },
      { method: 'bit', count: 0, received: 0, refunded: 200, net: -200 },
    ]);
    expect(summary.totals.refunded).toBe(200);
    expect(summary.totals.receivedNet).toBe(300);
    expect(summary.receipts[0].credits[0].parts).toEqual([{ method: 'bit', amount: 200 }]);
  });

  it('gives an old note on a card bill the card as its method', () => {
    const bill: Invoice = makeDocument({ payMethod: 'card' });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      payMethod: null,
      creditsInvoiceId: bill.id,
    });

    expect(summarise([bill, note], ALL).receipts[0].credits[0].parts).toEqual([{ method: 'card', amount: 118 }]);
  });

  it('puts an old note on a cash bill under "not recorded"', () => {
    const bill: Invoice = makeDocument({ payMethod: 'cash' });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      payMethod: null,
      creditsInvoiceId: bill.id,
    });

    const summary = summarise([bill, note], ALL);

    expect(summary.receipts[0].credits[0].parts).toBeNull();
    expect(summary.methodLines.find((line) => line.method === UNRECORDED_METHOD)?.refunded).toBe(118);
  });

  it('splits one note between card and cash', () => {
    const bill: Invoice = makeDocument({
      payMethod: null,
      total: 1000,
      payments: [
        { method: 'card', amount: 500 },
        { method: 'cash', amount: 500 },
      ],
    });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      payMethod: null,
      total: 1000,
      creditsInvoiceId: bill.id,
      refundParts: [
        { method: 'card', amount: 500 },
        { method: 'cash', amount: 500 },
      ],
    });

    const summary = summarise([bill, note], ALL);

    expect(summary.methodLines).toEqual([
      { method: 'cash', count: 1, received: 500, refunded: 500, net: 0 },
      { method: 'card', count: 1, received: 500, refunded: 500, net: 0 },
    ]);
    expect(summary.totals.receivedNet).toBe(0);
  });

  it('does not count the debt part of a note as money that went back', () => {
    const bill: Invoice = makeDocument({
      docType: 'tax_invoice',
      payMethod: null,
      total: 1000,
    });
    const receipt: Invoice = makeDocument({
      docType: 'receipt',
      payMethod: 'card',
      total: 600,
      paysInvoiceId: bill.id,
    });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      payMethod: null,
      total: 700,
      creditsInvoiceId: bill.id,
      refundParts: [
        { method: 'debt_reduction', amount: 400 },
        { method: 'card', amount: 300 },
      ],
    });

    const summary = summarise([bill, receipt, note], ALL);

    expect(summary.totals.refunded).toBe(300);
    expect(summary.methodLines).toEqual([
      { method: 'card', count: 1, received: 600, refunded: 300, net: 300 },
    ]);
  });

  it('does not count a debt reduction as money that went back', () => {
    const bill: Invoice = makeDocument({
      docType: 'tax_invoice',
      payMethod: null,
    });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      payMethod: null,
      total: 18,
      creditsInvoiceId: bill.id,
    });

    const summary = summarise([bill, note], ALL);

    expect(summary.openInvoices[0].credits[0].parts).toEqual([{ method: 'debt_reduction', amount: 18 }]);
    expect(summary.totals.refunded).toBe(0);
    expect(summary.methodLines).toEqual([]);
  });

  it('shows a later note under the bill, but counts it only in its own period', () => {
    const bill: Invoice = makeDocument({ issuedAt: '2026-07-20T10:00:00.000Z' });
    const note: Invoice = makeDocument({
      docType: 'credit_note',
      payMethod: null,
      creditsInvoiceId: bill.id,
      refundParts: [{ method: 'cash', amount: 118 }],
      issuedAt: '2026-08-03T10:00:00.000Z',
    });

    const july = summarise([bill, note], { from: '2026-07-01', to: '2026-07-31' });
    const august = summarise([bill, note], { from: '2026-08-01', to: '2026-08-31' });

    expect(july.receipts[0].credits[0].isInPeriod).toBe(false);
    expect(july.totals.refunded).toBe(0);
    expect(august.otherCredits.map((row) => row.note.id)).toEqual([note.id]);
    expect(august.otherCredits[0].parts).toEqual([{ method: 'cash', amount: 118 }]);
    expect(august.totals.refunded).toBe(118);
  });
});

describe('summarise: lists and lines', () => {
  it('gives a line for each document type, and drops the empty types', () => {
    const summary = summarise([makeDocument({}), makeDocument({})], ALL);

    expect(summary.documentLines).toHaveLength(1);
    expect(summary.documentLines[0]).toMatchObject({
      docType: 'invoice_receipt',
      count: 2,
      gross: 236,
    });
  });

  it('lists the receipts newest first', () => {
    const older: Invoice = makeDocument({ issuedAt: '2026-08-01T10:00:00.000Z' });
    const newer: Invoice = makeDocument({ issuedAt: '2026-08-20T10:00:00.000Z' });

    expect(summarise([older, newer], ALL).receipts.map((row) => row.invoice.id)).toEqual([newer.id, older.id]);
  });
});

describe('summarise: date range', () => {
  const july: Invoice = makeDocument({ issuedAt: '2026-07-31T21:00:00.000Z' });
  const august: Invoice = makeDocument({ issuedAt: '2026-08-01T05:00:00.000Z' });

  it('includes both ends', () => {
    expect(summarise([july, august], { from: '2026-07-31', to: '2026-08-01' }).documentLines[0].count).toBe(2);
  });

  it('excludes the documents outside the range', () => {
    expect(summarise([july, august], { from: '2026-08-01', to: '' }).documentLines[0].count).toBe(1);
  });

  it('puts a document on the date part of its own timestamp', () => {
    expect(summarise([july], { from: '2026-07-31', to: '2026-07-31' }).documentLines).toHaveLength(1);
  });
});

describe('presetRange', () => {
  const day: Date = new Date(2026, 7, 9);

  it('gives this month from the first day to the last day', () => {
    expect(presetRange(PeriodPreset.ThisMonth, day)).toEqual({ from: '2026-08-01', to: '2026-08-31' });
  });

  it('gives last month when it is shorter', () => {
    expect(presetRange(PeriodPreset.LastMonth, day)).toEqual({ from: '2026-07-01', to: '2026-07-31' });
  });

  /**
   * August is the second month of the July-August VAT period.
   */
  it('gives the two-month VAT period of the day', () => {
    expect(presetRange(PeriodPreset.ThisVatPeriod, day)).toEqual({ from: '2026-07-01', to: '2026-08-31' });
  });

  it('gives the full year', () => {
    expect(presetRange(PeriodPreset.ThisYear, day)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });

  it('gives no limits for all periods', () => {
    expect(presetRange(PeriodPreset.All, day)).toEqual({ from: '', to: '' });
  });
});

describe('isPeriodPreset', () => {
  it('accepts a preset and refuses other text', () => {
    expect(isPeriodPreset('thisMonth')).toBe(true);
    expect(isPeriodPreset('')).toBe(false);
  });
});
