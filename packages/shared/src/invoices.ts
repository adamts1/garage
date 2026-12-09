/* Invoices — stored, immutable legal documents.

   Unlike tickets, the app never writes an invoice row directly: issuing a tax
   document means having the provider (iCount) allocate its legal number, which
   only the issue-invoice Edge Function may do (it holds the garage's provider
   token, which no client can read). So this module has exactly two mutating
   calls — issue and cancel — and both are Edge Function invocations. Reads come
   straight from the invoices table, which RLS scopes to the caller's garage.

   See docs/PRODUCTION.md §4a and migration 20260727000000_invoices.sql. */

import { laborCharged, partUnitCharged, type TicketWork } from './catalog';
import { getClient, invokeError } from './client';
import { watchChanges } from './realtime';
import { fetchAll } from './paging';
import {
  partInstallments, paymentsTotal, readRefundParts, type CardType, type PayMethod, type PaymentPart, type RefundPart,
} from './payment';

/* Four documents, two of which are bills.
 *
 *   invoice_receipt  חשבונית מס-קבלה — billed and paid at once
 *   tax_invoice      חשבונית מס      — billed, to be paid later
 *   receipt          קבלה            — money arriving against a tax_invoice
 *   credit_note      חשבונית זיכוי   — a correction to either bill
 */
export type InvoiceDocType = 'invoice_receipt' | 'tax_invoice' | 'receipt' | 'credit_note';
export type InvoiceStatus = 'issued' | 'cancelled';

/** The two documents that bill a ticket. A receipt and a credit note are both
 *  written against one of these, never on their own. */
export type BillDocType = 'invoice_receipt' | 'tax_invoice';

export const isBill = (i: Invoice): boolean =>
  i.docType === 'invoice_receipt' || i.docType === 'tax_invoice';

export interface InvoiceLine {
  desc: string;
  qty: number;
  unit_price: number;
  line_total: number;
  /** Which of the ticket's works the line was billed under — its position, and
   *  its name — and whether it is that work's labour or one of its parts.
   *  Frozen at issue since 20261110090000; absent on older documents and on
   *  counter sales, which have no works. */
  group?: number;
  work?: string;
  kind?: 'work' | 'part';
}

/** The car a document was issued for, as the ticket had it then. */
export interface InvoiceVehicle {
  plate: string | null;
  car: string | null;
  km: string | null;
  /** ISO — when the car came in. */
  openedAt: string | null;
  /** ISO — when the work was finished. */
  closedAt: string | null;
}

/** One issued document, exactly as stored — a frozen snapshot, never recomputed. */
export interface Invoice {
  id: string;
  ticketId: string | null;
  ticketKey: string | null;
  docType: InvoiceDocType;
  provider: string;
  /** iCount's legal document number. */
  docnum: string;
  /** מספר הקצאה; null below the threshold or when not connected to רשות המסים. */
  allocationNumber: string | null;
  pdfUrl: string | null;
  issuedAt: string;               // ISO
  customerName: string | null;
  customerIdNumber: string | null;
  customerAddress: string | null;
  customerPhone: string | null;
  lines: InvoiceLine[];
  subtotal: number;
  vatRate: number;
  vat: number;
  total: number;
  payMethod: string | null;
  payReference: string | null;
  /** Every payment the document records, when it records more than one — cash
   *  and a card at the same visit, on one receipt. Null on a document with a
   *  single method (that is `payMethod`) and on everything issued before the
   *  column existed. When set, `payMethod` is null: no one method names it. */
  payments: PaymentPart[] | null;
  /** Frozen at issue on a ticket's bill since 20261110090000; null otherwise. */
  vehicle: InvoiceVehicle | null;
  status: InvoiceStatus;
  /** the credit note that cancelled this one, if any */
  cancelledBy: string | null;
  /** On a credit note: the invoice-receipt it credits. One invoice may have
   *  several, because a credit can be for part of the bill. NULL on a receipt,
   *  and on credit notes written before the column existed. */
  creditsInvoiceId: string | null;
  /** On a receipt: the tax invoice it settles. One invoice may have several,
   *  because a customer may pay in instalments. NULL on everything else. */
  paysInvoiceId: string | null;
  /**
   * On a credit note: how the money went back, in parts that add up to the total.
   * A part with `debt_reduction` gave no money back.
   * Null when the note does not record it (all notes before 20261209090000).
   */
  refundParts: RefundPart[] | null;
  createdAt: string;
}

const paymentToBody = (p: PaymentPart) => ({
  method: p.method, amount: p.amount, reference: p.reference ?? null,
  ...(partInstallments(p) > 1 ? { installments: partInstallments(p) } : {}),
  ...(p.method === 'card' && p.cardLast4 ? { card_last4: p.cardLast4 } : {}),
  ...(p.method === 'card' && p.cardType ? { card_type: p.cardType } : {}),
  ...(p.method === 'card' && p.approvalNumber ? { approval_number: p.approvalNumber } : {}),
  ...(p.method === 'card' && p.cardPaymentId ? { card_payment_id: p.cardPaymentId } : {}),
});

const rowToInvoice = (r: any): Invoice => ({
  id: r.id,
  ticketId: r.ticket_id ?? null,
  ticketKey: r.ticket_key ?? null,
  docType: r.doc_type,
  provider: r.provider,
  docnum: r.provider_docnum,
  allocationNumber: r.allocation_number ?? null,
  pdfUrl: r.pdf_url ?? null,
  issuedAt: r.issued_at,
  customerName: r.customer_name ?? null,
  customerIdNumber: r.customer_id_number ?? null,
  customerAddress: r.customer_address ?? null,
  customerPhone: r.customer_phone ?? null,
  lines: (r.lines ?? []) as InvoiceLine[],
  subtotal: Number(r.subtotal),
  vatRate: Number(r.vat_rate),
  vat: Number(r.vat),
  total: Number(r.total),
  payMethod: r.pay_method ?? null,
  payReference: r.pay_reference ?? null,
  payments: Array.isArray(r.payments) && r.payments.length > 0
    ? (r.payments as Array<{
        method: PayMethod; amount: number; reference?: string | null; installments?: number | null;
        card_last4?: string | null; card_type?: CardType | null; approval_number?: string | null;
      }>).map((p) => ({
        method: p.method,
        amount: Number(p.amount),
        ...(p.reference ? { reference: p.reference } : {}),
        ...(p.installments && p.installments > 1 ? { installments: Number(p.installments) } : {}),
        ...(p.card_last4 ? { cardLast4: p.card_last4 } : {}),
        ...(p.card_type ? { cardType: p.card_type } : {}),
        ...(p.approval_number ? { approvalNumber: p.approval_number } : {}),
      }))
    : null,
  vehicle: r.vehicle && typeof r.vehicle === 'object'
    ? {
        plate: r.vehicle.plate ?? null,
        car: r.vehicle.car ?? null,
        km: r.vehicle.km ?? null,
        openedAt: r.vehicle.opened_at ?? null,
        closedAt: r.vehicle.closed_at ?? null,
      }
    : null,
  status: r.status,
  cancelledBy: r.cancelled_by ?? null,
  creditsInvoiceId: r.credits_invoice_id ?? null,
  paysInvoiceId: r.pays_invoice_id ?? null,
  refundParts: readRefundParts(r.refund_parts),
  createdAt: r.created_at,
});

/** The garage's invoices, newest first. RLS scopes this to the caller's garage. */
export const listInvoices = async (): Promise<Invoice[]> => {
  const rows = await fetchAll((from, to) => getClient()
    .from('invoices')
    .select('*')
    .order('issued_at', { ascending: false })
    .order('id')
    .range(from, to));
  return rows.map(rowToInvoice);
};

/** One ticket's documents, newest first: its bills, receipts and credit
 *  notes. Asked of the database by ticket instead of loading the garage's
 *  every invoice to keep a handful. */
export const listTicketInvoices = async (ticketKey: string): Promise<Invoice[]> => {
  const { data, error } = await getClient()
    .from('invoices')
    .select('*')
    .eq('ticket_key', ticketKey)
    .order('issued_at', { ascending: false })
    .order('id');
  if (error) throw error;
  return (data ?? []).map(rowToInvoice);
};

/* A ticket is billed once it has a bill - a חשבונית מס or מס-קבלה - standing
   ('issued') or fully credited ('cancelled'). Either way it is closed: its
   vehicle, customer, works and parts are frozen by the database
   (tickets_vehicle_follows_invoice, works_follow_ticket_lock, ...), and a
   fully credited one stays in שולם for good (20261206090000). These let a
   screen stop offering the edit instead of failing on save. The web reads it
   off the invoices it already loads; the phone asks with these. */
const BILLED: readonly InvoiceStatus[] = ['issued', 'cancelled'];

/** Whether a ticket is billed (see above). */
export const ticketIsBilled = async (ticketKey: string): Promise<boolean> => {
  const { count, error } = await getClient()
    .from('invoices')
    .select('id', { count: 'exact', head: true })
    .eq('ticket_key', ticketKey)
    .in('doc_type', ['invoice_receipt', 'tax_invoice'])
    .in('status', [...BILLED]);
  if (error) throw error;
  return (count ?? 0) > 0;
};

/** Which of these tickets are billed — the same rule as ticketIsBilled, for
 *  several at once. Used to tell a paid ticket that is closed (billed) from
 *  one paid with no invoice yet. */
export const ticketsBilled = async (ticketKeys: readonly string[]): Promise<Set<string>> => {
  if (!ticketKeys.length) return new Set();
  const { data, error } = await getClient()
    .from('invoices')
    .select('ticket_key')
    .in('ticket_key', [...ticketKeys])
    .in('doc_type', ['invoice_receipt', 'tax_invoice'])
    .in('status', [...BILLED]);
  if (error) throw error;
  return new Set((data ?? []).map((r) => r.ticket_key as string));
};

/* Can this garage issue a document at all?
 *
 * Asked before the app issues one on the garage's behalf rather than because
 * somebody pressed a button. A garage that has not connected its provider yet
 * is an ordinary state, not an error — it takes money and writes documents by
 * hand — and closing a ticket must not report a failure at it.
 *
 * `garage_billing` is readable by the garage's own members (RLS), so this is one
 * cheap read rather than a round trip to the Edge Function that would come back
 * with an error either way. False when the row is missing, inactive, or
 * unreadable: the manual button is still there, and it surfaces the real reason.
 */
export const invoicingActive = async (): Promise<boolean> => {
  const { data, error } = await getClient()
    .from('garage_billing')
    .select('active')
    .maybeSingle();
  if (error) return false;
  return Boolean(data?.active);
};

/* Issue a חשבונית מס-קבלה for a ticket. Irreversible — the only undo is a
   credit note. The Edge Function is idempotent per ticket, so a double click
   returns the invoice that already exists rather than issuing two. */
/** `payments` is how an invoice-receipt was paid, when it was paid by more
 *  than one method; without it the server reads the single method off the
 *  ticket. They must add up to the bill — the server refuses otherwise. */
export const issueInvoice = async (
  ticketKey: string,
  docType: BillDocType = 'invoice_receipt',
  payments?: readonly PaymentPart[],
): Promise<Invoice> => {
  const { data: t, error: tErr } = await getClient()
    .from('tickets').select('id').eq('key', ticketKey).single();
  if (tErr) throw tErr;

  const { data, error } = await getClient().functions.invoke('issue-invoice', {
    body: {
      action: 'issue', ticket_id: t.id, doc_type: docType,
      ...(payments && payments.length > 0 ? { payments: payments.map(paymentToBody) } : {}),
    },
  });
  if (error) throw await invokeError(error);
  return rowToInvoice(data.invoice);
};

/* Record money arriving against a חשבונית מס, as a קבלה of its own.
 *
 * `amount` is what the customer paid, VAT included — a receipt records a sum
 * that arrived, it does not price anything. Absent, it is everything still
 * owed, which is how most bills are settled.
 *
 * The invoice is not edited: an issued document never is. What is still owed is
 * the bill less the receipts and credits against it, so this only ever inserts.
 */
/** One typed line on a counter sale. Pre-VAT, like every price in this system. */
export interface StandaloneLine {
  desc: string;
  qty: number;
  unit_price: number;
}

export interface StandaloneInvoiceInput {
  /* Minted when the dialog OPENS, not when the button is pressed.
     That is the whole point of it: every press of one dialog carries the same
     key, so a slow first request and an impatient second click produce one
     document rather than two legal numbers to credit back. */
  idempotencyKey: string;
  customerName: string;
  customerIdNumber?: string | null;
  customerAddress?: string | null;
  customerPhone?: string | null;
  /** The car it was for — frozen on the document as its `vehicle`, like a
   *  ticket's, and printed in the provider's remark line. */
  vehiclePlate?: string | null;
  /** The car's name ("טויוטה קורולה 2019"), frozen beside the plate. */
  vehicleCar?: string | null;
  lines: readonly StandaloneLine[];
  docType?: BillDocType;
  /** Only meaningful on an invoice-receipt: a tax invoice records no payment. */
  payMethod?: string | null;
  payReference?: string | null;
  /** A card taken on a terminal the system does not talk to: what was typed
   *  from its slip. Only with payMethod 'card'; each part optional. */
  card?: StandaloneCard | null;
}

export interface StandaloneCard {
  /** Regular installments (תשלומים); absent or 1 is a single payment. */
  installments?: number;
  cardLast4?: string;
  approvalNumber?: string;
}

/** Issue a document with no work order behind it — a counter sale.
 *
 *  Admin only, and the Edge Function is where that is enforced. Billing a
 *  ticket is open to anyone because its amounts come from works that only an
 *  admin could price; here the amounts are typed, so the same hand has to be on
 *  it. A member calling this gets a 403, not a document. */
const cardToBody = (c: StandaloneCard) => ({
  ...(c.installments && c.installments > 1 ? { installments: c.installments } : {}),
  ...(c.cardLast4 ? { card_last4: c.cardLast4 } : {}),
  ...(c.approvalNumber ? { approval_number: c.approvalNumber } : {}),
});

export const issueStandaloneInvoice = async (input: StandaloneInvoiceInput): Promise<Invoice> => {
  const { data, error } = await getClient().functions.invoke('issue-invoice', {
    body: {
      action: 'issue_standalone',
      idempotency_key: input.idempotencyKey,
      doc_type: input.docType ?? 'invoice_receipt',
      customer_name: input.customerName,
      customer_id_number: input.customerIdNumber ?? null,
      customer_address: input.customerAddress ?? null,
      customer_phone: input.customerPhone ?? null,
      vehicle_plate: input.vehiclePlate ?? null,
      vehicle_car: input.vehicleCar ?? null,
      pay_method: input.payMethod ?? null,
      pay_reference: input.payReference ?? null,
      ...(input.payMethod === 'card' && input.card ? { card: cardToBody(input.card) } : {}),
      lines: input.lines.map((l) => ({ desc: l.desc, qty: l.qty, unit_price: l.unit_price })),
    },
  });
  if (error) throw await invokeError(error);
  return rowToInvoice(data.invoice);
};

/* ---- counter sales that did not become a document (20261202090000) ----

   A counter sale lives only in its dialog until the provider issues it. When
   the provider refuses, or its answer is lost, the attempt keeps the sale as it
   was asked for, and these list it until it is issued or settled. */

/** A counter sale as issue-invoice stored it on its attempt: the request
 *  body, checked. Snake_case, as stored. */
export interface StoredCounterSale {
  doc_type: BillDocType;
  customer_name: string;
  customer_id_number: string | null;
  customer_address: string | null;
  customer_phone: string | null;
  vehicle_plate: string | null;
  vehicle_car: string | null;
  pay_method: string | null;
  pay_reference: string | null;
  card?: { installments?: number; card_last4?: string; approval_number?: string } | null;
  lines: StandaloneLine[];
}

export interface UnissuedSale {
  attemptId: string;
  /** The sale's idempotency key. Issuing it again must carry this one, or
   *  the lock cannot tell it is the same sale. */
  key: string;
  /** failed: the provider said no, nothing exists — issue it again or drop it.
   *  unknown: no answer — a document may exist; someone must look.
   *  orphaned: the provider issued it (providerDocnum), storing it failed. */
  state: 'failed' | 'unknown' | 'orphaned';
  createdAt: string;
  /** VAT-inclusive, as billed. Null on attempts from before 2026-12-02. */
  amount: number | null;
  error: string | null;
  providerDocnum: string | null;
  /** Null on attempts from before 2026-12-02: the sale was not kept then. */
  sale: StoredCounterSale | null;
  /** Set once an admin checked the provider and found nothing. */
  resolvedAt: string | null;
}

const rowToUnissued = (r: any): UnissuedSale => ({
  attemptId: r.id,
  key: r.target_id,
  state: r.state,
  createdAt: r.created_at,
  amount: r.amount == null ? null : Number(r.amount),
  error: r.error ?? null,
  providerDocnum: r.provider_docnum ?? null,
  sale: r.request ?? null,
  resolvedAt: r.resolved_at ?? null,
});

/** This garage's counter sales whose last attempt did not end in a document,
 *  newest first. */
export const listUnissuedSales = async (): Promise<UnissuedSale[]> => {
  const { data, error } = await getClient().from('counter_sales_not_issued')
    .select('id, target_id, state, created_at, amount, error, provider_docnum, request, resolved_at')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(rowToUnissued);
};

/** The dialog's input for issuing a stored sale again — under its own key. */
export const standaloneInputFrom = (u: UnissuedSale & { sale: StoredCounterSale }): StandaloneInvoiceInput => ({
  idempotencyKey: u.key,
  customerName: u.sale.customer_name,
  customerIdNumber: u.sale.customer_id_number,
  customerAddress: u.sale.customer_address,
  customerPhone: u.sale.customer_phone,
  vehiclePlate: u.sale.vehicle_plate,
  vehicleCar: u.sale.vehicle_car,
  lines: u.sale.lines,
  docType: u.sale.doc_type,
  payMethod: u.sale.pay_method,
  payReference: u.sale.pay_reference,
  card: u.sale.card
    ? { installments: u.sale.card.installments, cardLast4: u.sale.card.card_last4, approvalNumber: u.sale.card.approval_number }
    : null,
});

/** An admin settles a sale that was not issued.
 *    not_created  an unknown one: the provider has no such document.
 *    created      an unknown or orphaned one: the provider has it, number
 *                 `docnum` (orphaned ones know theirs). Looked up there and
 *                 recorded; resolves with the stored document.
 *    dismiss      a failed one that will not be issued: off the list. */
export const resolveUnissuedSale = async (
  attemptId: string,
  outcome: 'not_created' | 'created' | 'dismiss',
  docnum?: string,
): Promise<Invoice | null> => {
  const { data, error } = await getClient().functions.invoke('issue-invoice', {
    body: { action: 'resolve_attempt', attempt_id: attemptId, outcome, ...(docnum ? { docnum } : {}) },
  });
  if (error) throw await invokeError(error);
  return data?.invoice ? rowToInvoice(data.invoice) : null;
};

/** One receipt against a tax invoice, for every payment taken at this visit.
 *  Their sum is what is collected; it may be less than what is owed. */
export const collectInvoice = async (
  invoiceId: string,
  payments: readonly PaymentPart[],
): Promise<{ receipt: Invoice; owed: number }> => {
  const { data, error } = await getClient().functions.invoke('issue-invoice', {
    body: {
      action: 'collect',
      invoice_id: invoiceId,
      amount: paymentsTotal(payments),
      payments: payments.map(paymentToBody),
    },
  });
  if (error) throw await invokeError(error);
  return { receipt: rowToInvoice(data.receipt), owed: Number(data.owed ?? 0) };
};

/* Give a customer back part of what they paid — or all of it.
 *
 * There was a `cancelInvoice(id, reason)` beside this, for the all-or-nothing
 * case. It is this call with the amount left at the full remainder — the same
 * request, the same document, the same effect on the original — so keeping both
 * meant two names for one act and two buttons a user had to choose between. The
 * Edge Function still answers `action: 'cancel'` for anything not yet
 * redeployed; nothing here sends it.
 *
 * `amount` is what the CUSTOMER receives: VAT included, the figure on the
 * document in their hand. The server prices the credit line pre-VAT from it,
 * the way every other line on a document is priced.
 *
 * A credit for less than what is outstanding leaves the invoice issued and
 * standing; one for the rest of it cancels the invoice, which is what
 * cancelInvoice above has always been. The server decides which happened —
 * `cancelled` comes back only in the second case — because only it knows what
 * other credits landed in the meantime.
 *
 * Admin only, refused with 403 at the function itself and not merely hidden in
 * the UI: money going back to a customer is the same call as repricing a work.
 */
/** Money that went back to a card with a credit, as the provider answered. */
export interface CardRefundDone {
  amount: number;
  /** cancel: voided before the broadcast. refund: credited to the card. */
  kind: 'cancel' | 'refund';
  approvalNumber: string | null;
  providerRefundId: string | null;
  /** The charge it went back from. */
  originalRef: string | null;
  cardLast4: string | null;
  cardBrand: string | null;
}

/** `refundToCard`: return the credited sum (up to what the card can still
 *  take back) to the card the clearing provider charged for this bill, BEFORE
 *  the credit note is issued. If the provider refuses, nothing is issued and
 *  this throws. `refunded` says what went back to the card. */
export const creditInvoice = async (
  invoiceId: string,
  amount: number,
  reason: string,
  refundToCard = false,
  /** How the money goes back, in parts. The report shows them under the bill. */
  refundParts: RefundPart[] | null = null,
): Promise<{
  note: Invoice;
  cancelled: boolean;
  remaining: number;
  refunded: CardRefundDone | null;
}> => {
  const { data, error } = await getClient().functions.invoke('issue-invoice', {
    body: {
      action: 'credit',
      invoice_id: invoiceId,
      amount,
      reason,
      ...(refundToCard ? { refund_to_card: true } : {}),
      ...(refundParts !== null ? { refund_parts: refundParts } : {}),
    },
  });
  if (error) throw await invokeError(error);
  return {
    note: rowToInvoice(data.credit_note),
    cancelled: Boolean(data.cancelled),
    remaining: Number(data.remaining ?? 0),
    refunded: data.refunded ? {
      amount: Number(data.refunded.amount),
      kind: data.refunded.kind,
      approvalNumber: data.refunded.approvalNumber ?? null,
      providerRefundId: data.refunded.providerRefundId ?? null,
      originalRef: data.refunded.originalRef ?? null,
      cardLast4: data.refunded.cardLast4 ?? null,
      cardBrand: data.refunded.cardBrand ?? null,
    } : null,
  };
};

/* ---------- what an invoice is still worth ----------

   A credit note is stored as a positive total on its own document — it is a
   second piece of paper, not a negative number on the first. So "what did this
   invoice actually earn" is the invoice minus the notes against it, and every
   figure a garage acts on has to be computed that way or it overstates the
   takings by exactly the amount that was handed back.

   Kept here, next to the row shape, because both the invoices page and the
   ticket page ask it and the answer must not differ between them. */

/** The credit notes issued against an invoice, newest first. */
export const creditNotesFor = (invoice: Invoice, all: readonly Invoice[]): Invoice[] =>
  all.filter((i) => i.docType === 'credit_note' && i.creditsInvoiceId === invoice.id);

/** How much of an invoice has already been given back. */
export const creditedTotal = (invoice: Invoice, all: readonly Invoice[]): number =>
  round2(creditNotesFor(invoice, all).reduce((sum, note) => sum + note.total, 0));

/** What may still be credited: the total, less what already was.
 *
 *  Zero for anything that is not a live invoice-receipt — a credit note cannot
 *  be credited, and a cancelled invoice has nothing left in it. The server
 *  checks this again against the database, which is where it is authoritative;
 *  this is what lets the UI offer a sane maximum and refuse before a round trip. */
export const creditableRemainder = (invoice: Invoice, all: readonly Invoice[]): number => {
  if (!isBill(invoice) || invoice.status !== 'issued') return 0;
  return Math.max(0, round2(invoice.total - creditedTotal(invoice, all)));
};

/* ---------- what an invoice is still owed ----------

   The mirror of the credit arithmetic above, and separate from it on purpose:
   money handed back and money never collected are different facts about a bill,
   and a garage acts on them differently. One is a refund it made; the other is a
   debt somebody owes it.

   A מס-קבלה was paid the moment it was issued, so it is never owed anything —
   which is why every function here answers zero for one. */

/** The receipts issued against a tax invoice, newest first. */
export const receiptsFor = (invoice: Invoice, all: readonly Invoice[]): Invoice[] =>
  all.filter((i) => i.docType === 'receipt' && i.paysInvoiceId === invoice.id);

/** How much of a tax invoice has been collected. */
export const paidTotal = (invoice: Invoice, all: readonly Invoice[]): number =>
  round2(receiptsFor(invoice, all).reduce((sum, r) => sum + r.total, 0));

/** What the customer still owes on a bill: its total, less what was collected,
 *  less what was credited. Zero for anything that is not a live tax invoice.
 *
 *  Credits come off because money written off is not money owed — an invoice for
 *  ₪1,000 with ₪200 credited is settled by ₪800, and a report that says
 *  otherwise sends somebody chasing a debt that does not exist. */
export const owedRemainder = (invoice: Invoice, all: readonly Invoice[]): number => {
  if (invoice.docType !== 'tax_invoice' || invoice.status !== 'issued') return 0;
  return Math.max(0, round2(invoice.total - paidTotal(invoice, all) - creditedTotal(invoice, all)));
};

/* ---------- what a credit note can actually be issued for ----------

   Every line on every document is priced BEFORE VAT, and the provider adds the
   VAT itself. So the gross a customer sees is never chosen directly: it is
   whatever `subtotal + round(subtotal × rate)` lands on, and at 18% the reachable
   grosses step in jumps of one or two agorot with gaps between them.

   ₪100.00 is one of the gaps. Divide it out and you get ₪84.75, whose VAT rounds
   to ₪15.26 and whose gross is ₪100.01 — a document for an agora more than was
   agreed. ₪84.74 undershoots to ₪99.99. Nothing prices to exactly ₪100.00.

   Storing ₪100.00 while the provider prints ₪100.01 is the worse answer: the
   ledger and the document in the customer's hand disagree, and every sum built
   on the row is wrong by the difference. So the amount is snapped to a gross
   that can actually be issued, and the dialog shows the advisor which one before
   they confirm.

   Ties go to the lower amount, and `cap` is never exceeded: an agora too little
   back is a rounding artefact, an agora too much is money the garage did not
   agree to return — and, on a last credit, a sum of notes larger than the
   invoice they credit. */

export interface CreditAmounts {
  /** Pre-VAT, the figure the provider is given. */
  subtotal: number;
  vat: number;
  /** What the customer gets back, and what the document will say. */
  total: number;
}

/** The issuable credit closest to `requested`, never above `cap`, or null when
 *  nothing at or below the cap is worth issuing.
 *
 *  Mirrored in supabase/functions/issue-invoice, which is authoritative — it
 *  re-derives this from the stored invoice rather than trusting the amount a
 *  client sends. This copy exists so the dialog can name the real figure instead
 *  of one the server will quietly change. */
export const issuableCredit = (
  requested: number,
  vatRate: number,
  cap: number,
): CreditAmounts | null => {
  const start = round2(requested / (1 + vatRate));
  let best: CreditAmounts | null = null;

  /* Two agorot either side of the naive answer is more than enough room: one
     step of subtotal moves the gross by about 1.18 agorot, so the bracket
     around any reachable gross is at most a step wide. Ascending, so an equal
     distance never displaces the lower total already held. */
  for (let step = -2; step <= 2; step++) {
    const subtotal = round2(start + step / 100);
    if (subtotal <= 0) continue;
    const vat = round2(subtotal * vatRate);
    const total = round2(subtotal + vat);
    if (total <= 0 || total > cap) continue;
    if (!best || Math.abs(total - requested) < Math.abs(best.total - requested) - 1e-9) {
      best = { subtotal, vat, total };
    }
  }
  return best;
};

/** Money is stored to the agora; JS addition is not. */
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Fires `onChange` whenever an invoice is issued or cancelled, in this
 *  garage, or only on one ticket's documents when `ticketKey` is given.
 *  Invoices are never deleted, so no delete is missed by filtering. */
export const subscribeToInvoices = (onChange: () => void, ticketKey?: string) =>
  watchChanges(
    ticketKey ? 'ticket-invoices' : 'invoices',
    [{ table: 'invoices', ...(ticketKey ? { filter: `ticket_key=eq.${ticketKey}` } : {}) }],
    onChange,
  );

/* ---------------- regrouping a frozen invoice under its works ----------------

   An invoice's lines are flat and frozen: issue-invoice walked the ticket's
   works and emitted one line for each work's labour and one for each of its
   parts, in that order, and what it sent is what the provider printed. Nothing
   in the stored row says which line was a work and which was a part.

   So the grouping cannot be inferred from the lines alone — a part bought once
   and a work's labour are both a line with quantity 1 — and guessing would put
   a part under the wrong heading on a document a customer keeps.

   What can be done is a check rather than a guess: take the ticket's works,
   emit the lines they WOULD produce under the same rule, and compare against
   the frozen ones. If every line matches in order, the works are provably the
   ones this invoice was issued from, and grouping by them shows the same
   figures better organised. If anything differs — a work renamed, a part
   repriced, a ticket edited after billing — this returns null and the caller
   prints the flat list it can vouch for.

   The rule below mirrors supabase/functions/issue-invoice/index.ts. If that
   one changes, this stops matching and every invoice quietly falls back to
   flat — which is the safe direction to fail in, but worth knowing. */

/** One work, and the frozen lines that came from it. */
export interface InvoiceGroup {
  name: string;
  /** The work's labour line, absent when the work was not charged for. */
  labour: InvoiceLine | null;
  parts: InvoiceLine[];
}

/** Groups lines that say which work they belong to, in the order issued. Null
 *  unless every line says so — a document is grouped whole or not at all. */
const groupFrozenLines = (lines: readonly InvoiceLine[]): InvoiceGroup[] | null => {
  if (!lines.length || !lines.every((l) => typeof l.group === 'number' && l.work && l.kind)) return null;
  const groups: InvoiceGroup[] = [];
  let at: number | null = null;
  for (const l of lines) {
    if (l.group !== at) {
      groups.push({ name: l.work!, labour: null, parts: [] });
      at = l.group!;
    }
    const g = groups[groups.length - 1];
    if (l.kind === 'work') g.labour = l;
    else g.parts.push(l);
  }
  return groups;
};

/** Money compares to the agora; these have been through a float and a database. */
const sameMoney = (a: number, b: number) => Math.abs(Number(a) - Number(b)) < 0.005;

export const groupInvoiceLines = (
  inv: Pick<Invoice, 'lines'>,
  works: readonly TicketWork[] | undefined,
): InvoiceGroup[] | null => {
  /* A document issued since its lines carried their work needs no ticket and
     no check: the grouping is part of what was issued. */
  const frozen = groupFrozenLines(inv.lines);
  if (frozen) return frozen;

  if (!works?.length || !inv.lines.length) return null;

  const groups: InvoiceGroup[] = [];
  let i = 0;

  const take = (desc: string, qty: number, unit: number): InvoiceLine | null => {
    const line = inv.lines[i];
    if (!line || line.desc !== desc || Number(line.qty) !== qty || !sameMoney(line.unit_price, unit)) {
      return null;
    }
    i += 1;
    return line;
  };

  for (const w of works) {
    const group: InvoiceGroup = { name: w.name, labour: null, parts: [] };

    // `> 0`, and the fallback name, exactly as the issuing function has them.
    // After both discounts, as issue-invoice bills it (see catalog.ts).
    const labour = laborCharged({ ...w, labor: Number(w.labor) });
    if (labour > 0) {
      const line = take(w.name || 'עבודה', 1, labour);
      if (!line) return null;
      group.labour = line;
    }
    for (const p of w.items) {
      const unit = partUnitCharged({ ...p, price: Number(p.price) });
      if (unit === 0) continue;
      const line = take(p.name || 'חלק', Number(p.qty) || 1, unit);
      if (!line) return null;
      group.parts.push(line);
    }
    if (group.labour || group.parts.length) groups.push(group);
  }

  // Lines left over belong to something these works do not explain.
  if (i !== inv.lines.length) return null;
  return groups.length ? groups : null;
};
