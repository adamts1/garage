/**
 * The income report of a garage, over a period that the garage selects.
 *
 * The calculation is separate from the screen and from the printed sheet.
 * Thus the screen and the sheet always show the same numbers, and the tests
 * can check the numbers without a browser.
 *
 * A credit note is a separate document with a positive total.
 * Thus each figure gets its sign from what the document does:
 * a bill adds, a credit note subtracts, a receipt adds nothing to the billed sum.
 *
 * A receipt is not new income. The bill already counted the sale,
 * and the receipt tells that the money arrived.
 * Thus the report shows "billed" and "received" side by side and never adds them.
 */

import {
  PAY_METHODS,
  creditedTotal,
  isBill,
  owedRemainder,
  paidTotal,
  payMethod,
  type Invoice,
  type InvoiceDocType,
  type PayMethod,
} from '@garage/shared';
import { localDay } from './localDay';

export interface DateRange {
  /** YYYY-MM-DD, inclusive. An empty string means no limit on that side. */
  from: string;
  to: string;
}

/**
 * The periods that a garage asks for by name.
 * The values are the i18n keys under `reports.income.periods`.
 */
export enum PeriodPreset {
  ThisMonth = 'thisMonth',
  LastMonth = 'lastMonth',
  ThisVatPeriod = 'thisVatPeriod',
  ThisYear = 'thisYear',
  All = 'all',
}

/** Tells if a text from a select box is one of the named periods. */
export function isPeriodPreset(value: string): value is PeriodPreset {
  return (Object.values(PeriodPreset) as string[]).includes(value);
}

/**
 * The row for money that has no payment method on its document.
 * Old documents and some imports do not record the method.
 */
export const UNRECORDED_METHOD = 'unrecorded';

export type IncomeMethod = PayMethod | typeof UNRECORDED_METHOD;

/** One payment on one document: how the money arrived, and how much. */
export interface MethodAmount {
  method: IncomeMethod;
  amount: number;
}

/** The money that arrived by one payment method in the period. */
export interface MethodLine {
  method: IncomeMethod;
  /** The number of payments, not the number of documents. */
  count: number;
  amount: number;
}

/** The documents of one type in the period. */
export interface DocumentTypeLine {
  docType: InvoiceDocType;
  count: number;
  /** Before VAT. Zero on a receipt, because a receipt prices nothing. */
  net: number;
  vat: number;
  /** Including VAT, as the document shows it. */
  gross: number;
}

/** A tax invoice of the period and its balance today. */
export interface OpenInvoiceRow {
  invoice: Invoice;
  paid: number;
  credited: number;
  open: number;
}

/** A credit note of the period and the bill that it corrects. */
export interface CreditRow {
  note: Invoice;
  /** Null when the bill is not in the list, or the note is older than the link. */
  original: Invoice | null;
}

export interface IncomeTotals {
  /** The bills before the credit notes, including VAT. */
  billsGross: number;
  /** Bills less credit notes, including VAT. */
  billed: number;
  billedNet: number;
  billedVat: number;
  /** All money that arrived: tax invoice-receipts and receipts. */
  received: number;
  /** The sum of the credit notes, including VAT. */
  credited: number;
  /** What the customers still owe today on the tax invoices of the period. */
  openBalance: number;
}

export interface IncomeSummary {
  totals: IncomeTotals;
  methodLines: MethodLine[];
  /** The documents that record money that arrived, newest first. */
  receipts: Invoice[];
  /** The tax invoices of the period, newest first. */
  openInvoices: OpenInvoiceRow[];
  /** The credit notes of the period, newest first. */
  credits: CreditRow[];
  documentLines: DocumentTypeLine[];
}

/**
 * The order in which a garage reads the document types:
 * billed and paid, billed and owed, money that arrived, money that went back.
 */
const DOCUMENT_ORDER: readonly InvoiceDocType[] = ['invoice_receipt', 'tax_invoice', 'receipt', 'credit_note'];

const METHOD_ORDER: readonly IncomeMethod[] = [...PAY_METHODS, UNRECORDED_METHOD];

/**
 * Tells if a document was issued inside the range.
 * The comparison uses the date part of the text, because a document
 * issued at 23:40 must stay on its own day in every timezone.
 */
export function isInRange(invoice: Invoice, range: DateRange): boolean {
  const day: string = invoice.issuedAt.slice(0, 10);

  if (range.from !== '' && day < range.from) {
    return false;
  }

  if (range.to !== '' && day > range.to) {
    return false;
  }

  return true;
}

/** Tells if a document records money that arrived. */
export function isMoneyIn(invoice: Invoice): boolean {
  return invoice.docType === 'invoice_receipt' || invoice.docType === 'receipt';
}

/**
 * Gives the method row for a stored method.
 * Free text that has no code is still a recorded method, thus it goes to "other".
 */
function methodOf(raw: string | null): IncomeMethod {
  if (raw === null || raw.trim() === '') {
    return UNRECORDED_METHOD;
  }

  return payMethod(raw) ?? 'other';
}

/**
 * Gives the payments that one document records.
 * A document with more than one method keeps them in `payments`.
 * A document with one method keeps it in `payMethod`, for its full total.
 */
export function moneyInParts(invoice: Invoice): MethodAmount[] {
  if (!isMoneyIn(invoice)) {
    return [];
  }

  if (invoice.payments !== null) {
    return invoice.payments.map((part) => ({
      method: methodOf(part.method),
      amount: part.amount,
    }));
  }

  return [{
    method: methodOf(invoice.payMethod),
    amount: invoice.total,
  }];
}

function sumMethodLines(receipts: readonly Invoice[]): MethodLine[] {
  const parts: MethodAmount[] = receipts.flatMap(moneyInParts);

  return METHOD_ORDER
    .map((method) => {
      const ofMethod: MethodAmount[] = parts.filter((part) => part.method === method);

      return {
        method,
        count: ofMethod.length,
        amount: roundMoney(ofMethod.reduce((sum, part) => sum + part.amount, 0)),
      };
    })
    .filter((line) => line.count > 0);
}

function sumDocumentLines(documents: readonly Invoice[]): DocumentTypeLine[] {
  return DOCUMENT_ORDER
    .map((docType) => {
      const ofType: Invoice[] = documents.filter((invoice) => invoice.docType === docType);

      return {
        docType,
        count: ofType.length,
        net: sumOf(ofType, (invoice) => invoice.subtotal),
        vat: sumOf(ofType, (invoice) => invoice.vat),
        gross: sumOf(ofType, (invoice) => invoice.total),
      };
    })
    .filter((line) => line.count > 0);
}

function buildOpenInvoiceRow(invoice: Invoice, allInvoices: readonly Invoice[]): OpenInvoiceRow {
  return {
    invoice,
    paid: paidTotal(invoice, allInvoices),
    credited: creditedTotal(invoice, allInvoices),
    open: owedRemainder(invoice, allInvoices),
  };
}

function buildCreditRow(note: Invoice, allInvoices: readonly Invoice[]): CreditRow {
  const original: Invoice | undefined = allInvoices.find((invoice) => invoice.id === note.creditsInvoiceId);

  return {
    note,
    original: original ?? null,
  };
}

/**
 * Makes the full report for one period.
 *
 * `allInvoices` must hold every document of the garage, not only the period.
 * The balance of a tax invoice depends on receipts and credit notes
 * that can come after the end of the period.
 *
 * The report keeps a cancelled bill. A bill becomes "cancelled" when a credit
 * note takes the last of its total, and that credit note stays in the list.
 * The bill adds and the credit note subtracts, each in its own period.
 * If the report drops the bill, the credit note subtracts a sale
 * that the report never added, and the VAT of the bill's month goes down.
 */
export function summarise(allInvoices: readonly Invoice[], range: DateRange): IncomeSummary {
  const documents: Invoice[] = allInvoices.filter((invoice) => isInRange(invoice, range));
  const bills: Invoice[] = documents.filter(isBill);
  const creditNotes: Invoice[] = documents.filter((invoice) => invoice.docType === 'credit_note');
  const receipts: Invoice[] = documents.filter(isMoneyIn);

  const openInvoices: OpenInvoiceRow[] = documents
    .filter((invoice) => invoice.docType === 'tax_invoice')
    .map((invoice) => buildOpenInvoiceRow(invoice, allInvoices));

  const totals: IncomeTotals = {
    billsGross: sumOf(bills, (invoice) => invoice.total),
    billed: roundMoney(sumOf(bills, (invoice) => invoice.total) - sumOf(creditNotes, (invoice) => invoice.total)),
    billedNet: roundMoney(sumOf(bills, (invoice) => invoice.subtotal) - sumOf(creditNotes, (invoice) => invoice.subtotal)),
    billedVat: roundMoney(sumOf(bills, (invoice) => invoice.vat) - sumOf(creditNotes, (invoice) => invoice.vat)),
    received: roundMoney(receipts.flatMap(moneyInParts).reduce((sum, part) => sum + part.amount, 0)),
    credited: sumOf(creditNotes, (invoice) => invoice.total),
    openBalance: roundMoney(openInvoices.reduce((sum, row) => sum + row.open, 0)),
  };

  return {
    totals,
    methodLines: sumMethodLines(receipts),
    receipts: sortNewestFirst(receipts),
    openInvoices: [...openInvoices].sort((first, second) => compareNewestFirst(first.invoice, second.invoice)),
    credits: sortNewestFirst(creditNotes).map((note) => buildCreditRow(note, allInvoices)),
    documentLines: sumDocumentLines(documents),
  };
}

function sumOf(invoices: readonly Invoice[], field: (invoice: Invoice) => number): number {
  return roundMoney(invoices.reduce((sum, invoice) => sum + field(invoice), 0));
}

function compareNewestFirst(first: Invoice, second: Invoice): number {
  return second.issuedAt.localeCompare(first.issuedAt);
}

function sortNewestFirst(invoices: readonly Invoice[]): Invoice[] {
  return [...invoices].sort(compareNewestFirst);
}

function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/**
 * Gives the dates of a named period.
 * The caller gives the day, because a function that reads the clock
 * gives a different result on each day and a test cannot check it.
 */
export function presetRange(preset: PeriodPreset, today: Date): DateRange {
  const year: number = today.getFullYear();
  const month: number = today.getMonth();

  if (preset === PeriodPreset.ThisMonth) {
    return {
      from: localDay(new Date(year, month, 1)),
      to: localDay(new Date(year, month + 1, 0)),
    };
  }

  if (preset === PeriodPreset.LastMonth) {
    return {
      from: localDay(new Date(year, month - 1, 1)),
      to: localDay(new Date(year, month, 0)),
    };
  }

  /**
   * A small business reports VAT for two months at a time.
   * The period starts in January, March, May, July, September or November.
   */
  if (preset === PeriodPreset.ThisVatPeriod) {
    const startMonth: number = month - (month % 2);

    return {
      from: localDay(new Date(year, startMonth, 1)),
      to: localDay(new Date(year, startMonth + 2, 0)),
    };
  }

  if (preset === PeriodPreset.ThisYear) {
    return {
      from: localDay(new Date(year, 0, 1)),
      to: localDay(new Date(year, 11, 31)),
    };
  }

  return {
    from: '',
    to: '',
  };
}
