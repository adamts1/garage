// The contract every invoicing provider implements. The handler speaks only
// this interface; each provider (iCount today, others later) is one module that
// satisfies it. Adding a provider changes nothing in the handler beyond one
// line in the ADAPTERS registry.
//
// Everything provider-specific — auth format, payload shape, payment mapping,
// how the document number / allocation number / PDF are fetched — lives behind
// this boundary. The handler passes normalized inputs and stores a normalized
// result, so the invoices table and the whole app stay provider-agnostic.

/** Thrown when the provider certainly created nothing: it answered, and the
 *  answer was no (or we never got as far as asking). Anything else an adapter
 *  throws — a timeout, a dropped connection, a reply that is not the provider's
 *  — means a document MAY exist, and the caller must not guess which. The
 *  handler keeps the target locked in that case (see billing_attempts). */
export class NotIssued extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotIssued';
  }
}

/**
 * A note on `customer.ref` in the three inputs below.
 * It is our own id of the customer, when the document has one.
 * The provider keeps one client for each id. Without it the provider finds the
 * client by the tax id and then by the name, and two customers with the same
 * name become one client.
 */

/** Provider credentials, exactly as stored in garage_billing_secrets.credentials.
 *  Shape is provider-defined (iCount: { cid, token }). */
export type ProviderCredentials = Record<string, unknown>;

export interface InvoiceItem {
  description: string;
  unitprice: number; // pre-VAT
  quantity: number;
  /** A part, printed under the work it was used in. Providers list lines flat,
   *  so each adapter marks it the way its documents can show — the stored line
   *  keeps the plain name. */
  indent?: boolean;
  /** The line's price INCLUDING VAT, when that is the figure that must come
   *  out exactly: the provider takes the VAT out of it rather than adding VAT
   *  to `unitprice`. Pre-VAT, ₪10.00 is unreachable at 18% (8.47 → 9.99,
   *  8.48 → 10.01); VAT-inclusive, iCount issues 8.47 + 1.53 = 10.00
   *  (demo doc 3098, 2026-11-24). `unitprice` is still set, as the stored
   *  line's pre-VAT price. */
  unitpriceIncVat?: number;
}

/** The two kinds of bill. A מס-קבלה is billed and settled at once; a חשבונית מס
 *  is a bill that will be paid later, and is settled by its own receipt. */
export type BillDocType = 'invoice_receipt' | 'tax_invoice';

/** One payment among several on a single document — cash and a card at the
 *  same visit, on one receipt. `method` is a code (cash | card | bit |
 *  bank_transfer | cheque | other); see packages/shared/src/payment.ts. */
export interface PaymentPart {
  method: string;
  /** VAT-inclusive. */
  amount: number;
  reference?: string | null;
  /** Regular installments on a card; absent or 1 is a single payment. */
  installments?: number;
  /** A card's details for the document, when known. Card only. */
  cardLast4?: string;
  /** visa | mastercard | amex | diners | isracard */
  cardType?: string;
  approvalNumber?: string;
  /** The card_payments row of a card the clearing provider charged. Never
   *  sent to the invoicing provider; issue-invoice checks it and links it. */
  cardPaymentId?: string;
}

export interface IssueInput {
  credentials: ProviderCredentials;
  docType: BillDocType;
  customer: { name: string; idNo?: string; address?: string; ref?: string };
  items: InvoiceItem[];
  /** Null on a tax invoice: nothing has been paid, so there is nothing to
   *  describe. Providers that demand a balancing payment must not be given one. */
  payMethod: string | null;
  /** Set when the document was paid by more than one method; then it replaces
   *  `payMethod`. Must add up to `total`. Never set on a tax invoice. */
  payments?: PaymentPart[];
  total: number; // VAT-inclusive, for providers that need a balancing payment
  /** Free text printed on the document — the car, its mileage, when it came in
   *  and when the work was done. Optional: a provider that cannot print it
   *  issues the document without it rather than not at all. */
  note?: string;
}

/** Money arriving against a tax invoice already issued. */
export interface CollectInput {
  credentials: ProviderCredentials;
  customer: { name: string; idNo?: string; ref?: string };
  payMethod: string | null;
  /** Set when the money arrived by more than one method; then it replaces
   *  `payMethod`. Must add up to `amount`. */
  payments?: PaymentPart[];
  /** VAT-inclusive — a receipt records a payment, it does not price anything. */
  amount: number;
  /** The tax invoice being settled. */
  basedOnDocnum: string;
  /** Free text for the document's remark — the work order it belongs to. */
  note?: string;
}

export interface CancelInput {
  credentials: ProviderCredentials;
  customer: { name: string; idNo?: string; ref?: string };
  items: InvoiceItem[];
  reason: string;
  basedOnDocnum: string; // the document being cancelled
  /** Free text printed on the credit note — how the money went back, when it
   *  went back to a card. Optional, as on issue: a provider that cannot print
   *  it issues the document without it. */
  note?: string;
}

export interface LookupInput {
  credentials: ProviderCredentials;
  docType: BillDocType;
  docnum: string;
}

/** The normalized result of issuing or cancelling — the legal identity of the
 *  document, whatever the provider. */
export interface IssuedDoc {
  docnum: string;
  docId: string | null;
  pdfUrl: string | null;
  allocationNumber: string | null; // מספר הקצאה, when the provider returns one
  issueDate: string | null;        // ISO date, or null to default to now
}

// ---- expenses (money out) ----
// A supplier expense the garage recorded, pushed to the provider for the
// accountant's books / input-VAT. The provider resolves the supplier and the
// expense category (creating them if needed) and returns the ids to store back.
export interface RecordExpenseInput {
  credentials: ProviderCredentials;
  supplier: {
    name: string;
    taxId?: string;
    email?: string;
    phone?: string;
    providerSupplierId?: string | null; // reuse if already synced
  };
  category: string | null; // maps to a provider expense type
  date: string;            // YYYY-MM-DD
  docnum: string;          // the supplier's document number (required by iCount)
  subtotal: number;        // pre-VAT
  vat: number;
  description?: string;
}

export interface RecordedExpense {
  providerSupplierId: string;
  providerExpenseId: string;
}

// ---- bookkeeping export (the accountant's file) ----
// A range of the garage's books in the format its accounting software imports —
// חשבשבת's movein.dat today. The provider builds it asynchronously and calls
// `webhookUrl` with a download link when it is done, so this returns as soon as
// the order is accepted and carries no file of its own.
export interface ExportBookkeepingInput {
  credentials: ProviderCredentials;
  /** Provider's name for the target format, e.g. iCount's `hash_dos_long`. */
  format: string;
  startDate: string;   // YYYY-MM-DD
  endDate: string;     // YYYY-MM-DD
  docs: boolean;
  expenses: boolean;
  clients: boolean;
  suppliers: boolean;
  /** Sent as export_cards. This, not clients/suppliers, is what puts
   *  heshin.dat and heshin.prm in the archive (and only for some formats). */
  cards: boolean;
  /** Where to call back. Carries the export's secret in its path — it is the
   *  only thing that ties a callback to the export that asked for it, since the
   *  order itself comes back with no identifier. */
  webhookUrl: string;
}

export interface InvoiceProvider {
  issue(input: IssueInput): Promise<IssuedDoc>;
  /** Issue a receipt against a tax invoice. Separate from issue() because it
   *  produces a different kind of document: it collects money rather than
   *  billing for anything, so it carries an amount and no lines. */
  collect(input: CollectInput): Promise<IssuedDoc>;
  cancel(input: CancelInput): Promise<IssuedDoc>;
  /** A document the provider already has, by its number — for recording one
   *  that was created while the answer was lost (an 'unknown' attempt that
   *  turned out to exist). Throws NotIssued when the provider has no such
   *  document. */
  lookup(input: LookupInput): Promise<IssuedDoc>;
  /**
   * Gives the account that the credentials open, by the name that the provider gives it.
   * A document number is unique only in one account.
   * Thus each stored document keeps the account that issued it.
   * It throws when the provider gives no clear answer.
   */
  account(credentials: ProviderCredentials): Promise<string>;
  recordExpense(input: RecordExpenseInput): Promise<RecordedExpense>;
  /** Orders the export. Resolves when the provider has accepted the job, NOT
   *  when the file exists — the callback is what says that. */
  exportBookkeeping(input: ExportBookkeepingInput): Promise<void>;
}
