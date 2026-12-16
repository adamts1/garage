/**
 * This file builds the WhatsApp message that sends a tax document to a customer.
 * The text is not in the translation files of the apps: the customer reads it,
 * and a change of a screen label must not change it.
 */

import type { InvoiceDocType } from './invoices';
import { money } from './money';
import { rtlLines } from './rtlText';

/** The name of each document, as the customer reads it. */
const DOC_TYPE_HE: Record<InvoiceDocType, string> = {
  invoice_receipt: 'חשבונית מס-קבלה',
  tax_invoice: 'חשבונית מס',
  receipt: 'קבלה',
  credit_note: 'חשבונית זיכוי',
};

/** The Hebrew name of a document type. */
export function docTypeHe(docType: InvoiceDocType): string {
  return DOC_TYPE_HE[docType];
}

export interface InvoiceMessageInput {
  garageName: string;
  /** The name of the customer, as the ticket has it. */
  customer: string;
  docType: InvoiceDocType;
  /** The legal number of the document. */
  docnum: string;
  /** The total of the document, VAT included. */
  total: number;
  /** The car and the plate, as the document froze them. Null when the document has none. */
  car: string | null;
  plate: string | null;
  /** The address of the PDF of the document. */
  link: string;
}

/**
 * The car on one line: the name, and the plate in parentheses.
 * An empty text when the document knows neither.
 */
function carText(car: string | null, plate: string | null): string {
  const name: string = (car ?? '').trim();
  const number: string = (plate ?? '').trim();

  if (name !== '' && number !== '') {
    return `${name} (${number})`;
  }

  return name || number;
}

/**
 * The message: a greeting, the document with its number and total, the car
 * when the document has one, the link, and the name of the garage.
 */
export function invoiceMessage(input: InvoiceMessageInput): string {
  const car: string = carText(input.car, input.plate);
  const greeting: string = input.customer.trim() !== '' ? `שלום ${input.customer.trim()},` : 'שלום,';
  const document: string = `מצורפת ${docTypeHe(input.docType)} מס׳ ${input.docnum} על סך ${money(input.total)}`;

  return rtlLines([
    greeting,
    car !== '' ? `${document} עבור הרכב ${car}.` : `${document}.`,
    input.link,
    '',
    `תודה, ${input.garageName}`,
  ]);
}
