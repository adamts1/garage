import { describe, expect, it } from 'vitest';
import { docTypeHe, invoiceMessage } from './invoiceMessage';
import { RLM } from './rtlText';

const LINK = 'https://icount.example/doc/123.pdf';

const linesOf = (message: string): string[] => message.split('\n');

describe('the message that sends a document to a customer', () => {
  it('names the customer, the document, the total, the car and the garage, with the link bare', () => {
    const message: string = invoiceMessage({
      garageName: 'מוסך הצפון',
      customer: 'דנה כהן',
      docType: 'invoice_receipt',
      docnum: '4021',
      total: 1180,
      car: 'טויוטה קורולה',
      plate: '12-345-67',
      link: LINK,
    });

    expect(linesOf(message)).toEqual([
      `${RLM}שלום דנה כהן,`,
      `${RLM}מצורפת חשבונית מס-קבלה מס׳ 4021 על סך ₪1,180.00 עבור הרכב טויוטה קורולה (12-345-67).`,
      LINK,
      '',
      `${RLM}תודה, מוסך הצפון`,
    ]);
  });

  it('leaves the car out when the document has none', () => {
    const message: string = invoiceMessage({
      garageName: 'מוסך',
      customer: 'דנה',
      docType: 'receipt',
      docnum: '7',
      total: 200,
      car: null,
      plate: null,
      link: LINK,
    });

    expect(linesOf(message)[1]).toBe(`${RLM}מצורפת קבלה מס׳ 7 על סך ₪200.00.`);
  });

  it('shows the plate alone when the car has no name', () => {
    const message: string = invoiceMessage({
      garageName: 'מוסך',
      customer: '',
      docType: 'credit_note',
      docnum: '9',
      total: 50,
      car: null,
      plate: '11-222-33',
      link: LINK,
    });

    expect(linesOf(message)[0]).toBe(`${RLM}שלום,`);
    expect(linesOf(message)[1]).toBe(`${RLM}מצורפת חשבונית זיכוי מס׳ 9 על סך ₪50.00 עבור הרכב 11-222-33.`);
  });

  it('names every document type', () => {
    expect(docTypeHe('tax_invoice')).toBe('חשבונית מס');
    expect(docTypeHe('invoice_receipt')).toBe('חשבונית מס-קבלה');
  });
});
