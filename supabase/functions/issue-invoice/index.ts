// issue-invoice — the only path that turns a billed ticket into a real tax
// document. It runs server-side for two reasons the client cannot satisfy:
//
//   * the provider credentials live in garage_billing_secrets, which no client
//     may read;
//   * an invoice must be computed from the ticket's OWN works, not from numbers a
//     client hands us — otherwise a client could bill any amount it liked.
//
// It is provider-agnostic: it picks the garage's provider adapter from a registry
// and speaks only the InvoiceProvider interface. Adding a provider is a new
// adapter module plus one line in ADAPTERS — nothing else here changes.
//
// Authorization is RLS, not a role check: we read the ticket (and later the
// invoice) through the CALLER'S JWT, so they can only ever act on their own
// garage's rows. The privileged service_role client is used only to read the
// credentials and to write the invoices row (which authenticated cannot insert).
//
// Issuing a tax document is effectively irreversible — the only undo is a credit
// note. So issue is idempotent per ticket: a second call returns the invoice that
// already exists rather than issuing a duplicate.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { icountAdapter } from '../_shared/icount.ts';
import { NotIssued } from '../_shared/provider.ts';
import { priceTicket, type LineWork, type Work } from '../_shared/billing.ts';
import { garageProvider, PaymentsSuspended, tripOnAuth } from '../_shared/payments/registry.ts';
import type { BillDocType, InvoiceProvider, InvoiceItem, IssuedDoc, PaymentPart, ProviderCredentials } from '../_shared/provider.ts';

// The provider registry. One entry per supported accounting service.
const ADAPTERS: Record<string, InvoiceProvider> = {
  icount: icountAdapter,
};

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

/** The car, as the ticket had it when the document was issued. */
interface VehicleSnapshot {
  plate: string | null;
  car: string | null;
  km: string | null;
  /** When the car came in — the ticket's creation. */
  opened_at: string | null;
  /** When the work was finished — the ticket first reaching done or paid. */
  closed_at: string | null;
}

/* "-" is how a ticket says "not given" (no car name, say), and it printed on
   the document as "· - ·". It is no value, like the empty string. */
const blank = (v: unknown) => {
  const s = v == null ? '' : String(v).trim();
  return s === '' || s === '-' || s === '—' ? null : s;
};

function vehicleOf(t: { plate?: unknown; car?: unknown; km?: unknown; created_at?: unknown; closed_at?: unknown }): VehicleSnapshot | null {
  const v: VehicleSnapshot = {
    plate: blank(t.plate),
    car: blank(t.car),
    km: blank(t.km),
    opened_at: blank(t.created_at),
    closed_at: blank(t.closed_at),
  };
  return v.plate || v.car || v.km ? v : null;
}

/** A date as the garage reads it — Israel time, day first. */
const ilDate = (iso: string | null) => (iso
  ? new Date(iso).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' })
  : null);

/** The car on one line of text, for the provider's remark field. */
function vehicleNote(v: VehicleSnapshot | null): string | undefined {
  if (!v) return undefined;
  const parts = [
    v.plate && `מספר רכב: ${v.plate}`,
    v.car,
    v.km && `ק״מ: ${v.km}`,
    v.opened_at && `כניסה: ${ilDate(v.opened_at)}`,
    v.closed_at && `סיום: ${ilDate(v.closed_at)}`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : undefined;
}

/** The work order a document belongs to, as the garage reads it on the
 *  ticket ("כרטיס עבודה #183" for GAR-183). Nothing for a counter sale, which
 *  has no ticket. */
function ticketNote(key: string | null | undefined): string | undefined {
  if (!key) return undefined;
  return `כרטיס עבודה: ${key.split('-')[1] ?? key}`;
}

/** Remark pieces on one line; nothing when there are none. */
const joinNote = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(' · ') || undefined;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A counter sale as it was asked for: kept on its billing attempt, so a sale
 *  that did not become a document can be issued again — or recorded, when the
 *  provider turns out to have it — without anyone typing it twice. Read back
 *  by packages/shared/src/invoices.ts. */
interface StandaloneRequest {
  doc_type: BillDocType;
  customer_name: string;
  customer_id_number: string | null;
  customer_address: string | null;
  customer_phone: string | null;
  vehicle_plate: string | null;
  vehicle_car: string | null;
  /** Null on a tax invoice: it records no payment. */
  pay_method: string | null;
  pay_reference: string | null;
  /** A card taken on a terminal the system does not talk to (2026-12-03):
   *  what was typed from its slip, as a ticket's close dialog takes it. Only
   *  on an invoice-receipt paid by card; absent when nothing was typed. */
  card?: { installments?: number; card_last4?: string; approval_number?: string } | null;
  /** Pre-VAT, as every price here. */
  lines: Array<{ desc: string; qty: number; unit_price: number }>;
}

/** A counter sale's card details as one payment of the whole bill, or null
 *  when there are none. Checked by readPayments, as a ticket's are. */
function standaloneCardPart(r: StandaloneRequest, total: number): PaymentPart | null | string {
  if (!r.card || r.pay_method !== 'card') return null;
  const read = readPayments([{ method: 'card', amount: total, reference: r.pay_reference, ...r.card }]);
  if (typeof read === 'string') return read;
  if (!read || !hasCardDetails(read[0])) return null;
  return read[0];
}

/** A counter sale's figures: the lines as typed, VAT on their sum. */
function standaloneTotals(items: Array<{ unitprice: number; quantity: number }>, vatRate: number) {
  const subtotal = round2(items.reduce((s, i) => s + i.unitprice * i.quantity, 0));
  const vat = round2(subtotal * vatRate);
  return { subtotal, vat, total: round2(subtotal + vat) };
}

/** The invoices row of a counter sale's document — the same whether it was
 *  just issued or found at the provider after its answer was lost. */
function standaloneRow(garageId: string, provider: string, account: string, key: string, r: StandaloneRequest, doc: IssuedDoc, vatRate: number) {
  const { subtotal, vat, total } = standaloneTotals(r.lines.map((l) => ({ unitprice: l.unit_price, quantity: l.qty })), vatRate);
  /* Checked before the document was issued; a stored request that no longer
     reads simply records the method alone. */
  const part = standaloneCardPart(r, total);
  const cardPart = typeof part === 'string' ? null : part;
  return {
    garage_id: garageId,
    ticket_id: null,
    ticket_key: null,
    doc_type: r.doc_type,
    provider,
    provider_account: account,
    provider_docnum: doc.docnum,
    allocation_number: doc.allocationNumber,
    provider_doc_id: doc.docId,
    pdf_url: doc.pdfUrl,
    issued_at: doc.issueDate ? new Date(doc.issueDate).toISOString() : new Date().toISOString(),
    customer_name: r.customer_name,
    customer_id_number: r.customer_id_number,
    customer_address: r.customer_address,
    customer_phone: r.customer_phone,
    lines: r.lines.map((l) => ({ ...l, line_total: round2(l.unit_price * l.qty) })),
    /* The car, when one was given: the same snapshot a ticket's invoice
       freezes, minus what a counter sale does not know (km, dates). */
    vehicle: vehicleOf({ plate: r.vehicle_plate, car: r.vehicle_car }),
    subtotal,
    vat_rate: vatRate,
    vat,
    total,
    ...(cardPart
      ? paymentColumns([cardPart])
      : { pay_method: r.pay_method, pay_reference: r.pay_reference }),
    status: 'issued',
    idempotency_key: key,
  };
}

/* Mirrors PAY_METHODS in packages/shared/src/payment.ts. Deno does not import
   the package, so the list is repeated; a code outside it is refused rather
   than stored, because the column it lands in is read back as a code. */
const PAY_METHODS = ['cash', 'card', 'bit', 'bank_transfer', 'cheque', 'other'];
/**
 * Mirrors REFUND_METHODS in packages/shared/src/payment.ts.
 * The payment methods, and 'debt_reduction' for a part that gives no money back.
 */
const REFUND_METHODS = [...PAY_METHODS, 'debt_reduction'];

interface RefundPart {
  method: string;
  amount: number;
}

/**
 * Reads the refund parts of a credit request.
 * Absent gives null: an old client sends none, and the column stays null.
 * A text is the reason that the request is refused.
 */
function readRefundParts(raw: unknown): RefundPart[] | null | string {
  if (raw === undefined || raw === null) {
    return null;
  }

  if (!Array.isArray(raw) || raw.length === 0) {
    return 'refund_parts must be a non-empty list';
  }

  const parts: RefundPart[] = [];

  for (const item of raw) {
    const method: unknown = item?.method;
    const amount: number = round2(Number(item?.amount));

    if (typeof method !== 'string' || !REFUND_METHODS.includes(method)) {
      return `unknown refund method: ${String(method)}`;
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      return 'each refund part needs a positive amount';
    }

    parts.push({ method, amount });
  }

  return parts;
}
/* Mirrors CARD_TYPES in packages/shared/src/payment.ts. */
const CARD_TYPES = ['visa', 'mastercard', 'amex', 'diners', 'isracard'];

/** The `payments` a request carries, checked: absent → null, malformed → a
 *  message to refuse with. Each part a known method and a positive sum. */
function readPayments(raw: unknown): PaymentPart[] | null | string {
  if (raw == null) return null;
  if (!Array.isArray(raw) || raw.length === 0) return 'payments must be a non-empty list';
  const parts: PaymentPart[] = [];
  for (const p of raw) {
    const method = String(p?.method ?? '');
    const amount = round2(Number(p?.amount));
    if (!PAY_METHODS.includes(method)) return `unknown payment method: "${method}"`;
    if (!Number.isFinite(amount) || amount <= 0) return 'every payment needs a positive amount';
    const reference = p?.reference == null ? null : String(p.reference).trim() || null;
    /* Regular installments on a card. Any other method, or 1, is a single
       payment and carries nothing. */
    const n = p?.installments == null ? 1 : Number(p.installments);
    if (!Number.isInteger(n) || n < 1 || n > 36) return 'installments must be a whole number from 1 to 36';
    if (n > 1 && method !== 'card') return 'only a card payment can be in installments';
    /* A card's details for the receipt. Each is optional and checked for
       shape only — a malformed one is refused, not printed. */
    const card: Partial<PaymentPart> = {};
    if (p?.card_last4 != null || p?.card_type != null || p?.approval_number != null) {
      if (method !== 'card') return 'card details belong on a card payment';
      if (p.card_last4 != null) {
        if (!/^\d{4}$/.test(String(p.card_last4))) return 'card_last4 must be four digits';
        card.cardLast4 = String(p.card_last4);
      }
      if (p.card_type != null) {
        if (!CARD_TYPES.includes(String(p.card_type))) return `unknown card type: "${p.card_type}"`;
        card.cardType = String(p.card_type);
      }
      if (p.approval_number != null) {
        if (!/^[0-9A-Za-z-]{1,20}$/.test(String(p.approval_number))) return 'approval_number must be up to 20 letters or digits';
        card.approvalNumber = String(p.approval_number);
      }
    }
    /* A card the clearing provider charged: its card_payments row. The row,
       not anything else in this part, is then the evidence — see bindCards. */
    if (p?.card_payment_id != null) {
      if (method !== 'card') return 'card_payment_id belongs on a card payment';
      if (!/^[0-9a-f-]{36}$/i.test(String(p.card_payment_id))) return 'card_payment_id is not an id';
      card.cardPaymentId = String(p.card_payment_id);
    }
    parts.push({ method, amount, reference, ...(n > 1 ? { installments: n } : {}), ...card });
  }
  return parts;
}

/** A part as `invoices.payments` stores it: snake_case, like every other
 *  column, and as packages/shared/src/invoices.ts reads it back. */
const storedPart = (p: PaymentPart) => ({
  method: p.method,
  amount: p.amount,
  reference: p.reference ?? null,
  ...(p.installments && p.installments > 1 ? { installments: p.installments } : {}),
  ...(p.cardLast4 ? { card_last4: p.cardLast4 } : {}),
  ...(p.cardType ? { card_type: p.cardType } : {}),
  ...(p.approvalNumber ? { approval_number: p.approvalNumber } : {}),
  ...(p.cardPaymentId ? { card_payment_id: p.cardPaymentId } : {}),
});

const hasCardDetails = (p: PaymentPart) =>
  !!(p.installments && p.installments > 1) || !!p.cardLast4 || !!p.cardType || !!p.approvalNumber || !!p.cardPaymentId;

/** How a list of payments is stored. One part still names the document in
 *  pay_method / pay_reference, exactly as before — the screens and the print
 *  read the reference from there. Card details have no column of their own,
 *  so a part that carries any is ALSO kept in `payments`. Several parts go
 *  into `payments`, and no one method names the document. */
function paymentColumns(parts: PaymentPart[]) {
  if (parts.length === 1) {
    return {
      pay_method: parts[0].method,
      pay_reference: parts[0].reference ?? null,
      payments: hasCardDetails(parts[0]) ? parts.map(storedPart) : null,
    };
  }
  return { pay_method: null, pay_reference: null, payments: parts.map(storedPart) };
}

/** Card payments the clearing provider charged, checked against their rows:
 *  this garage's, this ticket's, paid, on no document yet, and for exactly the
 *  part's sum. The row's details replace whatever the request said — the
 *  provider's record is the evidence, not the browser. A message when any
 *  fails; null when all hold (or there are none). */
// deno-lint-ignore no-explicit-any
async function bindCards(admin: any, parts: PaymentPart[], garageId: string, ticketId: string | null): Promise<string | null> {
  const ids = parts.map((p) => p.cardPaymentId).filter(Boolean) as string[];
  if (ids.length === 0) return null;
  if (new Set(ids).size !== ids.length) return 'the same card payment is listed twice';
  const { data: rows, error } = await admin.from('card_payments').select('*').in('id', ids);
  if (error) return error.message;
  for (const p of parts) {
    if (!p.cardPaymentId) continue;
    // deno-lint-ignore no-explicit-any
    const r = (rows ?? []).find((x: any) => x.id === p.cardPaymentId);
    if (!r || r.garage_id !== garageId || (ticketId && r.ticket_id !== ticketId)) return 'card payment not found for this ticket';
    if (r.purpose === 'check') return 'a terminal check is not a payment';
    if (r.status !== 'paid') return 'card payment is not paid';
    if (r.invoice_id) return 'card payment is already on a document';
    if (round2(Number(r.amount)) !== round2(p.amount)) return `card payment was ${r.amount}, not ${p.amount}`;
    p.installments = Number(r.installments) > 1 ? Number(r.installments) : undefined;
    p.cardLast4 = r.card_last4 ?? undefined;
    p.cardType = r.card_type ?? undefined;
    p.approvalNumber = r.approval_number ?? undefined;
  }
  return null;
}

/** Ties each charged card to the document that records it. After the document
 *  is stored; a failure here is logged, never thrown — the document exists. */
// deno-lint-ignore no-explicit-any
async function linkCards(admin: any, parts: PaymentPart[] | null, invoiceId: string | null) {
  const ids = (parts ?? []).map((p) => p.cardPaymentId).filter(Boolean) as string[];
  if (!ids.length || !invoiceId) return;
  const { error } = await admin.from('card_payments').update({ invoice_id: invoiceId }).in('id', ids).is('invoice_id', null);
  if (error) console.error(`card payments ${ids.join(',')} not linked to ${invoiceId}`, error.message);
}

/** The visit's money now has a document: what the ticket held while waiting
 *  for one (tickets.pending_payments — cash, Bit, cheques) is cleared, so the
 *  next receipt does not count it again. Cleared here rather than only by the
 *  app, because the app may never hear back. Logged, never thrown. */
// deno-lint-ignore no-explicit-any
async function clearPending(admin: any, ticketId: string | null) {
  if (!ticketId) return;
  const { error } = await admin.from('tickets').update({ pending_payments: null }).eq('id', ticketId);
  if (error) console.error(`pending payments on ticket ${ticketId} not cleared`, error.message);
}

const sumOf = (parts: PaymentPart[]) => round2(parts.reduce((s, p) => s + p.amount, 0));

/** Money a card already gave for this ticket that no document records: paid
 *  through the clearing provider, on no document yet. A charge whose receipt
 *  failed — the customer has paid, and the next receipt for this ticket must
 *  say so, with that card's details, or the books and the clearing statement
 *  part ways (and the card can no longer be refunded through the system).
 *  Only this garage's, only this ticket's: never another customer's card. */
// deno-lint-ignore no-explicit-any
async function unclaimedCards(admin: any, garageId: string, ticketId: string | null): Promise<PaymentPart[]> {
  if (!ticketId) return [];
  const { data, error } = await admin.from('card_payments').select('id, amount')
    .eq('garage_id', garageId).eq('ticket_id', ticketId)
    .eq('status', 'paid').eq('purpose', 'charge').is('invoice_id', null)
    .order('created_at', { ascending: true });
  if (error) throw new Error(`could not read the ticket's card payments: ${error.message}`);
  return (data ?? []).map((r: { id: string; amount: number }) =>
    ({ method: 'card', amount: round2(Number(r.amount)), cardPaymentId: r.id }));
}

/** The refusal when a request would leave such a charge off its receipt. The
 *  screen reads `code` and `charged`, and asks the advisor for the rest. */
const unclaimedRefusal = (charged: PaymentPart[], message: string) => json({
  error: message,
  code: 'card_unclaimed',
  charged: charged.map((p) => ({ card_payment_id: p.cardPaymentId, amount: p.amount })),
}, 409);

/** A request's own payments, checked against the ticket's unclaimed charges.
 *  A list that names payments must name every one of them — a receipt for
 *  cash while a card charge for the same visit sits on no document is the
 *  customer paying twice. A message to refuse with, or null. */
function missingCharges(payments: PaymentPart[], charged: PaymentPart[]): string | null {
  const listed = new Set(payments.map((p) => p.cardPaymentId).filter(Boolean));
  const missing = charged.filter((c) => !listed.has(c.cardPaymentId));
  if (!missing.length) return null;
  return `card charges on this ticket are on no document yet (${missing.map((c) => c.amount).join(', ')}) — they belong on this receipt`;
}

/**
 * The head of the error when the provider does not tell which account the
 * credentials open. No document is asked for in that state. The screen reads
 * this code and shows its own words.
 */
const ACCOUNT_UNKNOWN_CODE = 'billing_account_unknown';

/**
 * The head of the error when a receipt or a credit note is asked for a bill
 * that a different provider account issued.
 */
const OTHER_ACCOUNT_CODE = 'billing_other_account';

/**
 * The head of the error when the provider created the document and the
 * database refused its row. The attempt stays 'orphaned' and the target stays
 * locked. A second request must not create a second document.
 */
const NOT_STORED_CODE = 'billing_not_stored';

/**
 * Tells if a different provider account issued the bill.
 * A receipt and a credit note refer to their bill by its number, and the
 * number is true only in the account that issued the bill.
 * A bill with no account on file is older than the column. Its account is
 * not known, thus it passes as before.
 */
function isFromOtherAccount(bill: { provider_account?: unknown }, account: string): boolean {
  const billAccount: unknown = bill.provider_account;

  return typeof billAccount === 'string' && billAccount !== '' && billAccount !== account;
}

/**
 * Gives the external client id of a customer for the provider, or null.
 * The id is the id of the customer in our database.
 */
function clientRefOf(customerId: unknown): string | null {
  return typeof customerId === 'string' && customerId !== '' ? customerId : null;
}

/** The refusal for a bill of a different provider account. */
function otherAccountRefusal(bill: { provider_account?: unknown }): Response {
  return json({
    error: `${OTHER_ACCOUNT_CODE}: this document was issued in a different invoicing account (${String(bill.provider_account)}); `
      + 'a receipt or a credit note for it cannot be issued from the account that is connected now',
    code: OTHER_ACCOUNT_CODE,
  }, 409);
}

/** The answer when the provider has the document and the database has no row for it. */
function notStoredRefusal(kind: string, docnum: string, reason: string): Response {
  return json({
    error: `${NOT_STORED_CODE}: ${kind} issued at provider (docnum ${docnum}) but not stored: ${reason}`,
    code: NOT_STORED_CODE,
  }, 500);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  /* The billing attempt this request owns, if any (see reserve below). Declared
     outside the try so the catch at the bottom can close it whatever threw. */
  const held = { id: null as string | null, calling: false };
  let settle: (id: string, patch: Record<string, unknown>) => Promise<void> = async () => {};

  try {
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader) return json({ error: 'unauthorized' }, 401);

    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const userClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
    const admin = createClient(url, serviceKey);

    const body = await req.json().catch(() => ({}));
    const action = body.action as string;

    /* ---- the lock: see migration 20261109090000_billing_attempts ----

       Every act that creates a document reserves its target first, and the
       second of two overlapping calls is refused here rather than after the
       provider has already issued it a legal number. */

    /* An attempt still pending after this long did not end in this world: the
       function was killed mid-call. Whether the provider acted is unknowable, so
       it becomes 'unknown' — never 'failed', which would free the target. */
    const STALE_MS = 3 * 60_000;

    settle = async (id: string, patch: Record<string, unknown>) => {
      const { error } = await admin.from('billing_attempts')
        .update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
      if (error) console.error(`billing_attempts ${id} not updated`, patch, error.message);
    };

    /** Take the target, or say why it cannot be taken. Returns a Response to
     *  send back when the target is busy or needs a person to look at it. */
    async function reserve(garageId: string, act: string, targetId: string, amount: number | null, request?: unknown): Promise<Response | null> {
      const { data: me } = await userClient.auth.getUser();
      const { data, error } = await admin.from('billing_attempts')
        .insert({
          garage_id: garageId, action: act, target_id: targetId, amount, created_by: me?.user?.id ?? null,
          ...(request === undefined ? {} : { request }),
        })
        .select('id').single();
      if (!error) { held.id = data.id; return null; }
      if (error.code !== '23505') throw new Error(`could not reserve the billing attempt: ${error.message}`);

      const { data: open } = await admin.from('billing_attempts')
        .select('id, state, provider_docnum, created_at')
        .eq('target_id', targetId).in('state', ['pending', 'unknown', 'orphaned'])
        .maybeSingle();
      if (open?.state === 'pending' && Date.now() - new Date(open.created_at).getTime() < STALE_MS) {
        return json({ error: 'billing_in_progress: another request is already issuing a document for this', code: 'billing_in_progress' }, 409);
      }
      if (open?.state === 'pending') await settle(open.id, { state: 'unknown', error: 'pending past its time; the outcome at the provider is unknown' });
      return json({
        error: 'billing_needs_check: an earlier attempt did not finish cleanly — check the provider before billing this again'
          + (open?.provider_docnum ? ` (provider docnum ${open.provider_docnum})` : ''),
        code: 'billing_needs_check',
        attempt_id: open?.id ?? null,
      }, 409);
    }

    /** Ask the provider, and record which of the three outcomes it was. */
    async function provide(fn: () => Promise<IssuedDoc>): Promise<IssuedDoc | Response> {
      held.calling = true;
      try {
        const doc = await fn();
        held.calling = false;
        await settle(held.id!, { provider_docnum: doc.docnum });
        return doc;
      } catch (e) {
        held.calling = false;
        const message = e instanceof Error ? e.message : String(e);
        if (e instanceof NotIssued) {
          await settle(held.id!, { state: 'failed', error: message });
          held.id = null;
          return json({ error: message }, 502);
        }
        await settle(held.id!, { state: 'unknown', error: message });
        held.id = null;
        return json({
          error: `billing_needs_check: no clear answer from the provider (${message}) — a document may have been created; check the provider before trying again`,
          code: 'billing_needs_check',
        }, 502);
      }
    }

    /** The document exists at the provider; record whether its row made it in. */
    async function stored(invoiceId: string | null, failure?: string) {
      if (!held.id) return;
      await settle(held.id, invoiceId
        ? { state: 'done', invoice_id: invoiceId }
        : { state: 'orphaned', error: failure ?? 'not stored' });
      held.id = null;
    }

    /** Gave up before the provider was asked: the target is free again. */
    async function release(reason: string) {
      if (!held.id) return;
      await settle(held.id, { state: 'failed', error: reason });
      held.id = null;
    }

    // ---- a garage's provider + credentials, service_role only ----
    /**
     * Gives the provider account that the garage uses now.
     * The database sets the stored account to null when the credentials change
     * (20261218090000). Thus an empty value means: ask the provider and keep
     * the answer. With no clear answer the request stops here, before a
     * document is reserved or created.
     */
    async function currentAccount(garageId: string, storedAccount: unknown, adapter: InvoiceProvider, credentials: ProviderCredentials): Promise<string> {
      if (typeof storedAccount === 'string' && storedAccount !== '') {
        return storedAccount;
      }

      let account: string;
      try {
        account = await adapter.account(credentials);
      } catch (error) {
        const reason: string = error instanceof Error ? error.message : String(error);
        throw new Error(`${ACCOUNT_UNKNOWN_CODE}: the invoicing provider did not confirm the account (${reason}); nothing was issued, try again`);
      }

      const { error: writeError } = await admin.from('garage_billing')
        .update({ provider_account: account })
        .eq('garage_id', garageId)
        .is('provider_account', null);
      if (writeError) {
        console.error(`garage_billing ${garageId}: provider account not kept`, writeError.message);
      }

      return account;
    }

    async function billing(garageId: string): Promise<{ provider: string; adapter: InvoiceProvider; credentials: ProviderCredentials; account: string; vatRate: number; defaultDocType: BillDocType }> {
      const { data: cfg } = await admin.from('garage_billing').select('*').eq('garage_id', garageId).maybeSingle();
      if (!cfg || !cfg.active) throw new Error('invoicing is not configured for this garage');
      const adapter = ADAPTERS[cfg.provider];
      if (!adapter) throw new Error(`unknown invoicing provider: ${cfg.provider}`);
      const { data: sec } = await admin.from('garage_billing_secrets').select('credentials').eq('garage_id', garageId).maybeSingle();
      if (!sec?.credentials) throw new Error('invoicing credentials missing for this garage');
      /**
       * A database without the account column refuses the row of each new
       * document, after the provider created the document.
       * Thus the request stops here when the migration is not applied.
       */
      if (!('provider_account' in cfg)) {
        throw new Error('the database has no provider_account column; apply migration 20261218090000 before this function runs');
      }
      const { error: columnError } = await admin.from('invoices').select('provider_account, provider_client_ref').limit(1);
      if (columnError) {
        throw new Error(`the invoices table is older than this function (${columnError.message}); apply migrations 20261218090000 and 20261218100000 first`);
      }
      const credentials: ProviderCredentials = sec.credentials as ProviderCredentials;
      return {
        provider: cfg.provider,
        adapter,
        credentials,
        account: await currentAccount(garageId, cfg.provider_account, adapter, credentials),
        vatRate: Number(cfg.vat_rate),
        defaultDocType: (cfg.doc_type as BillDocType) ?? 'invoice_receipt',
      };
    }

    // ============================ ISSUE ============================
    if (action === 'issue') {
      const ticketId = body.ticket_id as string;
      if (!ticketId) return json({ error: 'ticket_id required' }, 400);

      // Caller's JWT -> RLS guarantees this is their garage's ticket, or nothing.
      const { data: ticket, error: tErr } = await userClient
        .from('tickets')
        .select('id, garage_id, key, customer_id, customer_name, id_number, address, phone, pay_method, reference, plate, car, km, created_at, closed_at, final_price, works(name, labor, labor_discount, labor_vat_discount, work_items(name, qty, price, discount, vat_discount))')
        .eq('id', ticketId)
        .maybeSingle();
      if (tErr) return json({ error: tErr.message }, 400);
      if (!ticket) return json({ error: 'ticket not found in your garage' }, 404);

      /* Idempotent across BOTH kinds of bill, not just the one being asked for.
         A ticket has one bill: issuing a חשבונית מס for a ticket that already
         carries a מס-קבלה is not a second document, it is the same money billed
         twice, and the second one is the one nobody notices. */
      const { data: existing } = await admin
        .from('invoices').select('*')
        .eq('ticket_id', ticketId).eq('status', 'issued')
        .in('doc_type', ['invoice_receipt', 'tax_invoice'])
        .maybeSingle();
      if (existing) return json({ invoice: existing, reused: true });

      /* Several methods at one visit, when the caller sends them. Checked here,
         before anything is reserved; their sum is checked against the bill once
         the bill is priced, below. */
      const read = readPayments(body.payments);
      if (typeof read === 'string') return json({ error: read }, 400);
      let payments: PaymentPart[] | null = read;
      /* Cards already charged for this visit and on no document — see
         unclaimedCards. A list must carry them all; no list is settled below,
         once the bill is priced. */
      const charged = await unclaimedCards(admin, ticket.garage_id, ticket.id);
      const missing = payments && missingCharges(payments, charged);
      if (missing) return unclaimedRefusal(charged, missing);
      const unbound = payments && await bindCards(admin, payments, ticket.garage_id, ticket.id);
      if (unbound) return json({ error: unbound }, 400);

      const { provider, adapter, credentials, account, vatRate, defaultDocType } = await billing(ticket.garage_id);

      const busy = await reserve(ticket.garage_id, 'issue', ticket.id, null);
      if (busy) return busy;

      /* Asked again now that the ticket is ours: a call that overlapped this one
         may have finished, and stored its bill, between the check above and the
         reservation. */
      const { data: landed } = await admin
        .from('invoices').select('*')
        .eq('ticket_id', ticketId).eq('status', 'issued')
        .in('doc_type', ['invoice_receipt', 'tax_invoice'])
        .maybeSingle();
      if (landed) {
        await release('already billed by an overlapping call');
        return json({ invoice: landed, reused: true });
      }

      /* Which document this is, decided by the caller and falling back to the
         garage's default. Anything else is refused rather than coerced: a
         receipt or a credit note is not a thing you can bill a ticket with. */
      const docType = (body.doc_type as BillDocType) ?? defaultDocType;
      if (docType !== 'invoice_receipt' && docType !== 'tax_invoice') {
        await release('bad doc type');
        return json({ error: `a ticket can be billed with an invoice-receipt or a tax invoice, not ${docType}` }, 400);
      }

      const priced = priceTicket(ticket.works as unknown as Work[], ticket.final_price, vatRate);
      if (priced === 'no priced works') {
        await release('no priced works');
        return json({ error: 'nothing to invoice — the ticket has no priced works' }, 400);
      }
      if (priced === 'final price above the works') {
        await release('final price above the works');
        return json({ error: 'the ticket\'s final price is above what its works come to; change or remove it first' }, 400);
      }
      const { items, owners, subtotal, vat, total } = priced;
      const vehicle = vehicleOf(ticket);

      /* An invoice-receipt asked for without a list ("issue the receipt", the
         button after a failed one) while cards were charged for this visit:
         those charges ARE the payment. Exactly the bill → they become the
         receipt's payments, with each card's details. Anything else is a
         question only the advisor can answer — how the rest was paid, or why a
         card took more than the bill — so it is asked, never guessed. A tax
         invoice records no payment; the charges wait for its receipt. */
      if (!payments && charged.length && docType === 'invoice_receipt') {
        const cards = sumOf(charged);
        if (cards !== total) {
          await release('card charges do not cover the bill');
          return unclaimedRefusal(charged, cards < total
            ? `${cards} was charged to a card for this ticket and is on no document; the bill is ${total} — say how the other ${round2(total - cards)} was paid`
            : `card charges for this ticket (${cards}) are more than the bill (${total}) — check them before issuing`);
        }
        payments = charged;
        const unboundNow = await bindCards(admin, payments, ticket.garage_id, ticket.id);
        if (unboundNow) {
          await release(unboundNow);
          return json({ error: unboundNow }, 400);
        }
      }

      /* A tax invoice records no payment, so a list of them is a mistake in the
         caller. An invoice-receipt says the bill was paid — all of it — so the
         parts must add up to exactly the bill, or the document would claim a
         payment that did not happen (or hide one that did). */
      if (payments && docType !== 'invoice_receipt') {
        await release('payments on a tax invoice');
        return json({ error: 'a tax invoice records no payment; collect against it with a receipt' }, 400);
      }
      /* The screen rounds VAT and total together, this function rounds the VAT
         first — the two can land an agora apart on the same works. That much,
         and no more, the last payment absorbs: it is the part that "paid the
         rest", and the single-method path has always used this function's
         total in the same way. Anything larger is a real disagreement. */
      if (payments) {
        const diff = round2(total - sumOf(payments));
        /* Never a card the provider charged: its sum is what left the card,
           and a receipt saying otherwise disagrees with the clearing
           statement. card-payment charges the bill's own figure when a card
           pays the rest, so with only charged cards there is nothing to
           absorb; if there is, it is a real disagreement. */
        const absorbing = [...payments].reverse().find((p) => !p.cardPaymentId);
        if (Math.abs(diff) > 0.02 || (diff !== 0 && (!absorbing || round2(absorbing.amount + diff) <= 0))) {
          await release('payments do not add up');
          return json({ error: `the payments add up to ${sumOf(payments)}, the bill is ${total}`, total }, 400);
        }
        if (absorbing) absorbing.amount = round2(absorbing.amount + diff);
      }

      /**
       * A ticket with no customer has no id to send.
       * The provider then finds the client by the tax id or by the name, as before.
       */
      const clientRef: string | null = clientRefOf(ticket.customer_id);

      const doc = await provide(() => adapter.issue({
        credentials,
        docType,
        customer: {
          name: ticket.customer_name || 'לקוח',
          idNo: ticket.id_number || undefined,
          address: ticket.address || undefined,
          ref: clientRef ?? undefined,
        },
        items,
        /* A tax invoice records no payment, so it carries none — not the pay
           method sitting on the ticket, which describes how it WILL be paid. */
        payMethod: docType === 'invoice_receipt' ? ticket.pay_method : null,
        payments: payments ?? undefined,
        total,
        note: joinNote(ticketNote(ticket.key), vehicleNote(vehicle)),
      }));
      if (doc instanceof Response) return doc;

      const row = {
        garage_id: ticket.garage_id,
        ticket_id: ticket.id,
        ticket_key: ticket.key,
        doc_type: docType,
        provider,
        provider_account: account,
        provider_client_ref: clientRef,
        provider_docnum: doc.docnum,
        allocation_number: doc.allocationNumber,
        provider_doc_id: doc.docId,
        pdf_url: doc.pdfUrl,
        issued_at: doc.issueDate ? new Date(doc.issueDate).toISOString() : new Date().toISOString(),
        customer_name: ticket.customer_name,
        customer_id_number: ticket.id_number,
        customer_address: ticket.address,
        customer_phone: ticket.phone,
        lines: items.map((i, n) => ({
          desc: i.description, qty: i.quantity, unit_price: i.unitprice, line_total: round2(i.unitprice * i.quantity),
          ...owners[n],
        })),
        vehicle,
        subtotal,
        vat_rate: vatRate,
        vat,
        total,
        ...(payments
          ? paymentColumns(payments)
          : {
              pay_method: docType === 'invoice_receipt' ? ticket.pay_method : null,
              pay_reference: docType === 'invoice_receipt' ? ticket.reference : null,
            }),
        status: 'issued',
      };
      const { data: inserted, error: iErr } = await admin.from('invoices').insert(row).select().single();
      await stored(inserted?.id ?? null, iErr?.message);
      if (iErr) {
        return notStoredRefusal('invoice', doc.docnum, iErr.message);
      }
      await linkCards(admin, payments, inserted.id);
      // A חשבונית מס records no money; its receipt (collect) clears them.
      if (docType === 'invoice_receipt') await clearPending(admin, ticket.id);
      return json({ invoice: inserted });
    }

    /* ====================== ISSUE, NO TICKET ======================

       A counter sale: one part, one customer, no work order. The lines are
       typed rather than derived, which is the whole difference and the whole
       risk — nothing upstream has priced them, so this is the one place in the
       system where somebody decides what a customer is charged by typing it.

       That is why it is admin-only. Billing a ticket is not: its amounts come
       from works, and only an admin can price a work (save_ticket_works
       enforces it). Keeping the same hand on both means the rule is "whoever
       may set a price may issue a document for it" rather than two rules that
       happen to differ.

       Idempotent on a key the caller mints, because there is no ticket to
       deduplicate on and a second click would buy a second legal number. */
    if (action === 'issue_standalone') {
      const { data: isAdmin, error: roleErr } = await userClient.rpc('is_garage_admin');
      if (roleErr) return json({ error: roleErr.message }, 400);
      if (!isAdmin) return json({ error: 'only an admin may issue an invoice with no work order behind it' }, 403);

      /* The garage comes from the caller's own membership, never from the body:
         a garage_id in a request is a garage_id somebody can change. */
      const { data: garages, error: gErr } = await userClient.rpc('my_garages');
      if (gErr) return json({ error: gErr.message }, 400);
      const garageId = garages?.[0]?.garage_id as string | undefined;
      if (!garageId) return json({ error: 'no garage for this user' }, 403);

      const key = body.idempotency_key as string | undefined;
      if (!key) return json({ error: 'idempotency_key required' }, 400);

      // Already issued under this key: hand back that document, ask for nothing.
      const { data: already } = await admin
        .from('invoices').select('*')
        .eq('garage_id', garageId).eq('idempotency_key', key)
        .maybeSingle();
      if (already) return json({ invoice: already, reused: true });

      const customerName = String(body.customer_name ?? '').trim();
      if (!customerName) return json({ error: 'customer_name required' }, 400);

      /* Validated here rather than trusted from the form: this builds a legal
         document, and a line with a NaN price would reach the provider as one. */
      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      const items: InvoiceItem[] = [];
      for (const l of rawLines) {
        const description = String(l?.desc ?? '').trim();
        const quantity = Number(l?.qty);
        const unitprice = Number(l?.unit_price);
        if (!description) return json({ error: 'every line needs a description' }, 400);
        if (!Number.isFinite(quantity) || quantity <= 0) {
          return json({ error: `quantity must be a positive number: "${description}"` }, 400);
        }
        if (!Number.isFinite(unitprice) || unitprice < 0) {
          return json({ error: `price must be a number: "${description}"` }, 400);
        }
        items.push({ description, quantity, unitprice });
      }
      if (items.length === 0) return json({ error: 'nothing to invoice — no lines' }, 400);

      const { provider, adapter, credentials, account, vatRate, defaultDocType } = await billing(garageId);

      const docType = (body.doc_type as BillDocType) ?? defaultDocType;
      if (docType !== 'invoice_receipt' && docType !== 'tax_invoice') {
        return json({ error: `a counter sale is an invoice-receipt or a tax invoice, not ${docType}` }, 400);
      }

      /* The sale as it was asked for, kept on the attempt (20261202090000): a
         sale that does not become a document is listed, and issued again from
         this, under the same key, rather than lost with the dialog. Every
         field is the checked one, not the raw body. */
      const request: StandaloneRequest = {
        doc_type: docType,
        customer_name: customerName,
        customer_id_number: (body.customer_id_number as string) || null,
        customer_address: (body.customer_address as string) || null,
        customer_phone: (body.customer_phone as string) || null,
        /**
         * A counter sale does not always have a car.
         * Thus the plate and the car name are optional.
         * If the client sends them, the document keeps them.
         */
        vehicle_plate: (body.vehicle_plate as string) || null,
        vehicle_car: (body.vehicle_car as string) || null,
        pay_method: docType === 'invoice_receipt' ? (body.pay_method as string | null) ?? null : null,
        pay_reference: (body.pay_reference as string) || null,
        card: docType === 'invoice_receipt' && body.pay_method === 'card' && body.card && typeof body.card === 'object'
          ? body.card as StandaloneRequest['card']
          : null,
        lines: items.map((i) => ({ desc: i.description, qty: i.quantity, unit_price: i.unitprice })),
      };
      const { total } = standaloneTotals(items, vatRate);
      /* The card's details go on the receipt as a ticket's do; malformed ones
         are refused here, before anything is reserved or issued. */
      const cardPart = standaloneCardPart(request, total);
      if (typeof cardPart === 'string') return json({ error: cardPart }, 400);

      /* The key is the target: two presses of one dialog arrive with the same
         one, and only the first gets past this. */
      const busy = await reserve(garageId, 'issue_standalone', key, total, request);
      if (busy) return busy;
      const { data: landed } = await admin
        .from('invoices').select('*')
        .eq('garage_id', garageId).eq('idempotency_key', key)
        .maybeSingle();
      if (landed) {
        await release('already issued under this key by an overlapping call');
        return json({ invoice: landed, reused: true });
      }

      const vehicle = vehicleOf({ plate: request.vehicle_plate, car: request.vehicle_car });

      const doc = await provide(() => adapter.issue({
        credentials,
        docType,
        customer: {
          name: customerName,
          idNo: request.customer_id_number || undefined,
          address: request.customer_address || undefined,
        },
        items,
        payMethod: request.pay_method,
        payments: cardPart ? [cardPart] : undefined,
        total,
        note: vehicleNote(vehicle),
      }));
      if (doc instanceof Response) return doc;

      const { data: inserted, error: iErr } = await admin.from('invoices')
        .insert(standaloneRow(garageId, provider, account, key, request, doc, vatRate)).select().single();
      await stored(inserted?.id ?? null, iErr?.message);
      if (iErr) {
        return notStoredRefusal('invoice', doc.docnum, iErr.message);
      }
      return json({ invoice: inserted });
    }

    /* ================= A COUNTER SALE THAT WAS NOT ISSUED =================

       Settled by an admin from the documents page (20261202090000). Only for
       counter sales: a ticket's bill has its ticket to be billed again from,
       and its 'unknown' attempts still go by docs/PRODUCTION.md.

         not_created  'unknown' → 'failed'. The admin looked in the provider
                      and found nothing; the sale may be issued again, with
                      its own key, from the list.
         created      'unknown' or 'orphaned' → 'done'. The provider has the
                      document: it is looked up there by its number (never
                      taken on the admin's word alone) and recorded from the
                      stored request. 'orphaned' already knows its number.
         dismiss      a 'failed' sale that will not be issued: off the list.

       An 'unknown' one cannot be dismissed. Taking it off the list without
       saying whether the document exists is the one answer that loses it. */
    if (action === 'resolve_attempt') {
      const { data: isAdmin, error: roleErr } = await userClient.rpc('is_garage_admin');
      if (roleErr) return json({ error: roleErr.message }, 400);
      if (!isAdmin) return json({ error: 'only a garage admin may settle a sale that was not issued' }, 403);

      const attemptId = String(body.attempt_id ?? '');
      const outcome = String(body.outcome ?? '');
      if (!attemptId) return json({ error: 'attempt_id required' }, 400);

      // Caller's JWT -> RLS: their garage's attempt, or nothing.
      const { data: att, error: aErr } = await userClient.from('billing_attempts').select('*').eq('id', attemptId).maybeSingle();
      if (aErr) return json({ error: aErr.message }, 400);
      if (!att) return json({ error: 'attempt not found in your garage' }, 404);
      if (att.action !== 'issue_standalone') return json({ error: 'only a counter sale is settled here' }, 400);

      /* Only the sale's latest attempt speaks for it: an earlier one was
         already answered by the attempt that came after it. */
      const { data: latest } = await admin.from('billing_attempts').select('id')
        .eq('target_id', att.target_id).order('created_at', { ascending: false }).limit(1).single();
      if (latest?.id !== att.id) return json({ error: 'this sale was tried again since; settle the latest attempt' }, 409);

      const { data: me } = await userClient.auth.getUser();
      const by = { resolved_by: me?.user?.id ?? null, resolved_at: new Date().toISOString() };

      if (outcome === 'dismiss') {
        if (att.state !== 'failed') return json({ error: 'only a sale that certainly was not issued can be removed from the list' }, 409);
        await settle(att.id, { dismissed_at: new Date().toISOString(), ...by });
        return json({ ok: true });
      }

      if (outcome === 'not_created') {
        if (att.state !== 'unknown') return json({ error: `this attempt is ${att.state}, not waiting for a check` }, 409);
        await settle(att.id, { state: 'failed', error: `${att.error ?? ''} / checked in the provider: not created`.trim(), ...by });
        return json({ ok: true });
      }

      if (outcome === 'created') {
        if (att.state !== 'unknown' && att.state !== 'orphaned') {
          return json({ error: `this attempt is ${att.state}; only an unanswered one can be recorded as created` }, 409);
        }
        const request = att.request as StandaloneRequest | null;
        if (!request) return json({ error: 'this sale was attempted before its details were kept; record it by hand (docs/PRODUCTION.md)' }, 409);
        const docnum = String(att.provider_docnum ?? body.docnum ?? '').trim();
        if (!/^\d{1,12}$/.test(docnum)) return json({ error: 'the document number from the provider is required' }, 400);

        const { provider, adapter, credentials, account, vatRate } = await billing(att.garage_id);
        let doc: IssuedDoc;
        try {
          doc = await adapter.lookup({ credentials, docType: request.doc_type, docnum });
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          return json({ error: e instanceof NotIssued ? `not found in the provider: ${message}` : `could not ask the provider: ${message}` }, e instanceof NotIssued ? 404 : 502);
        }

        const { data: inserted, error: iErr } = await admin.from('invoices')
          .insert(standaloneRow(att.garage_id, provider, account, att.target_id, request, doc, vatRate)).select().single();
        /* The unique indexes are the guard against recording one document
           twice: its number per garage, the sale's key. */
        if (iErr) return json({ error: `not recorded: ${iErr.message}` }, 409);
        await settle(att.id, { state: 'done', invoice_id: inserted.id, provider_docnum: docnum, ...by });
        return json({ invoice: inserted });
      }

      return json({ error: `unknown outcome: ${outcome}` }, 400);
    }

    /* =========================== COLLECT ===========================

       Money arriving against a חשבונית מס, as its own document — which is what
       the customer is owed when they pay, and what turns an open bill into a
       settled one.

       Not an edit to the invoice: an issued document is never touched. What is
       still owed is the invoice less the receipts and credits against it, so
       settling is an insert and nothing else. */
    if (action === 'collect') {
      const invoiceId = body.invoice_id as string;
      if (!invoiceId) return json({ error: 'invoice_id required' }, 400);

      // Caller's JWT -> RLS: their garage's invoice, or nothing.
      const { data: inv, error: rErr } = await userClient.from('invoices').select('*').eq('id', invoiceId).maybeSingle();
      if (rErr) return json({ error: rErr.message }, 400);
      if (!inv) return json({ error: 'invoice not found in your garage' }, 404);
      if (inv.doc_type !== 'tax_invoice') {
        return json({ error: 'only a tax invoice is settled by a receipt — an invoice-receipt was already paid when it was issued' }, 400);
      }
      if (inv.status === 'cancelled') return json({ error: 'invoice is cancelled' }, 409);

      /* Every payment taken at this visit, on one receipt. Their sum is the
         amount; an `amount` sent beside them must agree, or one of the two is
         wrong and nobody can say which. */
      const read = readPayments(body.payments);
      if (typeof read === 'string') return json({ error: read }, 400);
      let payments: PaymentPart[] | null = read;
      if (payments && body.amount != null && round2(Number(body.amount)) !== sumOf(payments)) {
        return json({ error: `amount ${body.amount} does not match the payments (${sumOf(payments)})` }, 400);
      }
      /* Cards already charged for this visit and on no document (see
         unclaimedCards) come first: a list must carry them, and no list means
         they are this receipt — a bare "collect" while a card has already paid
         would otherwise record the same money a second time. */
      const charged = await unclaimedCards(admin, inv.garage_id, inv.ticket_id);
      if (payments) {
        const missing = missingCharges(payments, charged);
        if (missing) return unclaimedRefusal(charged, missing);
      } else if (charged.length) {
        if (body.amount != null && round2(Number(body.amount)) !== sumOf(charged)) {
          return unclaimedRefusal(charged, `${sumOf(charged)} was charged to a card for this bill and is on no document — collect it first, then the rest`);
        }
        payments = charged;
      }
      const asked = payments ? sumOf(payments) : body.amount == null ? null : round2(Number(body.amount));
      const unbound = payments && await bindCards(admin, payments, inv.garage_id, inv.ticket_id);
      if (unbound) return json({ error: unbound }, 400);

      const { provider, adapter, credentials, account } = await billing(inv.garage_id);
      if (isFromOtherAccount(inv, account)) {
        return otherAccountRefusal(inv);
      }

      /* Reserved before what is owed is read, not after. The read alone could not
         stop two advisors taking payment at once — both read the same balance,
         and both receipts were created before either was stored. With the
         invoice reserved, the second is refused here and the balance below is
         the one that will still be true when the receipt lands. */
      const busy = await reserve(inv.garage_id, 'collect', inv.id, asked);
      if (busy) return busy;

      /* What is still owed, asked of the database. */
      const [{ data: paidSoFar, error: pErr }, { data: creditedSoFar, error: cErr }] = await Promise.all([
        userClient.rpc('invoice_paid_total', { invoice: inv.id }),
        userClient.rpc('invoice_credited_total', { invoice: inv.id }),
      ]);
      if (pErr) { await release(pErr.message); return json({ error: pErr.message }, 400); }
      if (cErr) { await release(cErr.message); return json({ error: cErr.message }, 400); }

      const owed = round2(Number(inv.total) - Number(paidSoFar ?? 0) - Number(creditedSoFar ?? 0));
      if (owed <= 0) { await release('already settled'); return json({ error: 'this invoice is already settled' }, 409); }

      // Absent, the whole of what is left — paying in full is the common case.
      const requested = asked ?? owed;
      if (!Number.isFinite(requested) || requested <= 0) {
        await release('bad amount');
        return json({ error: 'amount must be a positive number' }, 400);
      }
      if (requested > owed) {
        await release('more than owed');
        return json({ error: `amount exceeds what is still owed on this invoice (${owed})`, owed }, 400);
      }

      /* No snapping here, unlike a credit note. A receipt has no lines and no
         VAT of its own — it records a sum of money that arrived, and any sum of
         money can arrive. The VAT was settled by the invoice. */
      const payMethod = (body.pay_method as string) ?? inv.pay_method ?? null;

      const doc = await provide(() => adapter.collect({
        credentials,
        /**
         * The external id of the bill, and not the customer of the ticket.
         * The receipt or the credit note must go to the client that has the bill.
         */
        customer: {
          name: inv.customer_name || 'לקוח',
          idNo: inv.customer_id_number || undefined,
          ref: clientRefOf(inv.provider_client_ref) ?? undefined,
        },
        payMethod,
        payments: payments ?? undefined,
        amount: requested,
        basedOnDocnum: inv.provider_docnum,
        note: ticketNote(inv.ticket_key),
      }));
      if (doc instanceof Response) return doc;

      const { data: receipt, error: nErr } = await admin.from('invoices').insert({
        garage_id: inv.garage_id,
        ticket_id: inv.ticket_id,
        ticket_key: inv.ticket_key,
        doc_type: 'receipt',
        pays_invoice_id: inv.id,
        provider,
        provider_account: account,
        provider_client_ref: clientRefOf(inv.provider_client_ref),
        provider_docnum: doc.docnum,
        allocation_number: doc.allocationNumber,
        provider_doc_id: doc.docId,
        pdf_url: doc.pdfUrl,
        issued_at: doc.issueDate ? new Date(doc.issueDate).toISOString() : new Date().toISOString(),
        customer_name: inv.customer_name,
        customer_id_number: inv.customer_id_number,
        customer_address: inv.customer_address,
        customer_phone: inv.customer_phone,
        /* A receipt prices nothing. The money is the whole document, and
           splitting it into net and VAT would be inventing a second opinion
           about tax the invoice already settled. */
        lines: [],
        subtotal: requested,
        vat_rate: Number(inv.vat_rate),
        vat: 0,
        total: requested,
        ...(payments
          ? paymentColumns(payments)
          : { pay_method: payMethod, pay_reference: (body.reference as string) ?? null }),
        status: 'issued',
      }).select().single();
      await stored(receipt?.id ?? null, nErr?.message);
      if (nErr) {
        return notStoredRefusal('receipt', doc.docnum, nErr.message);
      }
      await linkCards(admin, payments, receipt.id);
      await clearPending(admin, inv.ticket_id);

      return json({ receipt, collected: requested, owed: round2(owed - requested) });
    }

    /* ======================= CANCEL / CREDIT =======================

       One path, because they are one act: giving money back with a document
       that says so. 'cancel' is 'credit' for the whole remaining amount, and
       is kept as its own action so older clients keep working.

       A credit for part of the bill leaves the original ISSUED — it corrects
       the invoice, it does not void it — and several may be issued against one
       invoice over time. A credit that takes the last of what is still owed
       back voids it, which is the case 'cancel' always was. */
    /* What the advisor and the credit note are told about money that went back
       to a card: the same facts in both places. */
    // deno-lint-ignore no-explicit-any
    async function refundDetails(refund: any) {
      const { data: card } = await admin.from('card_payments')
        .select('card_last4, card_brand, provider_ref, raw').eq('id', refund.card_payment_id).maybeSingle();
      const r = refund.raw?.ResultData ?? {};
      return {
        amount: Number(refund.amount),
        kind: refund.kind as 'cancel' | 'refund',
        approvalNumber: String(r.DebitApproveNumber ?? r.AuthManpikNo ?? '').trim() || null,
        providerRefundId: refund.provider_refund_id ?? null,
        originalRef: card?.provider_ref ?? card?.raw?.ResultData?.TransactionPelecardId ?? null,
        cardLast4: card?.card_last4 ?? null,
        cardBrand: card?.card_brand ?? null,
        at: refund.updated_at ?? refund.created_at ?? null,
      };
    }
    type RefundInfo = Awaited<ReturnType<typeof refundDetails>>;
    const refundNote = (d: RefundInfo) => [
      `${d.kind === 'cancel' ? 'בוטלה עסקת האשראי' : 'הוחזר לכרטיס האשראי'}: ₪${d.amount.toFixed(2)}`,
      [d.cardBrand, d.cardLast4 ? `המסתיים ב-${d.cardLast4}` : null].filter(Boolean).join(' '),
      d.approvalNumber && `מס. אישור: ${d.approvalNumber}`,
      d.providerRefundId && `אסמכתא: ${d.providerRefundId}`,
    ].filter(Boolean).join(' · ');

    /* Returns up to `total` of this bill to the card that paid it, through the
       garage's clearing provider. The refund row, or a Response to send back
       (the billing reservation released). See the credit action. */
    /**
     * With `isExact`, the refund is exactly `total` or nothing.
     * The request then names the card part of a split refund, and a smaller refund
     * gives the customer a sum that is different from the credit note.
     */
    // deno-lint-ignore no-explicit-any
    async function refundToCard(inv: any, total: number, isExact: boolean): Promise<any> {
      const refuse = async (status: number, error: string, code?: string) => {
        await release(error);
        return json({ error, ...(code ? { code } : {}) }, status);
      };

      /* The cards on this bill: on the invoice itself (a מס-קבלה), or on the
         receipts that settled it (a חשבונית מס). */
      const { data: receipts } = await admin.from('invoices').select('id').eq('pays_invoice_id', inv.id);
      const docs = [inv.id, ...(receipts ?? []).map((r: { id: string }) => r.id)];
      const { data: cards, error: cErr } = await admin.from('card_payments').select('*')
        .in('invoice_id', docs).eq('status', 'paid');
      if (cErr) return refuse(500, cErr.message);
      if (!cards?.length) return refuse(400, 'this bill was not paid by a card charged through the system', 'no_card');

      const ids = cards.map((c: { id: string }) => c.id);
      const { data: earlier, error: rErr } = await admin.from('card_refunds').select('*').in('card_payment_id', ids);
      if (rErr) return refuse(500, rErr.message);
      // deno-lint-ignore no-explicit-any
      if ((earlier ?? []).some((r: any) => r.status === 'pending' || r.status === 'unknown')) {
        return refuse(409, 'a refund to this card has no clear answer yet — check it with the provider first', 'refund_unresolved');
      }

      /* Money already returned for this bill that no document shows yet — a
         credit whose document failed after its refund. That refund is this
         credit's; returning the money again would pay the customer twice. */
      // deno-lint-ignore no-explicit-any
      const orphan = (earlier ?? []).find((r: any) => r.status === 'refunded' && !r.credit_note_id && r.invoice_id === inv.id);
      if (orphan) {
        /* Exactly that much: a credit note for more would say the card got
           back money it did not, and one for less would leave returned money
           no document shows. */
        if (round2(Number(orphan.amount)) !== total) {
          return refuse(409, `${orphan.amount} was already returned to the card for this bill without a credit note — issue the credit note for exactly ${orphan.amount} first`, 'refund_orphan');
        }
        return orphan;
      }

      /* What each card can still take back: what it was charged, less what
         has been returned from it. Pelecard does not keep this limit — it
         accepted refunds adding up to more than the charge — so it is kept
         here. The card with the most left pays the refund. */
      // deno-lint-ignore no-explicit-any
      const back = (id: string) => round2((earlier ?? []).filter((r: any) => r.card_payment_id === id && r.status === 'refunded')
        .reduce((sum: number, r: { amount: number }) => sum + Number(r.amount), 0));
      // deno-lint-ignore no-explicit-any
      const card = cards.map((c: any) => ({ ...c, left: round2(Number(c.amount) - back(c.id)) }))
        .sort((a: { left: number }, b: { left: number }) => b.left - a.left)[0];
      const amount = round2(Math.min(total, card.left));
      if (amount <= 0) return refuse(409, 'everything charged to this card has already been returned', 'refunded_in_full');
      if (isExact && amount < total) {
        return refuse(409, `the card can take back only ${card.left}, not ${total}`, 'card_over_limit');
      }

      const providerRef = card.provider_ref || card.raw?.ResultData?.TransactionPelecardId;
      if (!providerRef) return refuse(500, 'the card payment carries no provider reference to refund');

      let provider;
      try {
        // A garage that has stopped taking cards may still owe a refund.
        provider = await garageProvider(admin, inv.garage_id, false);
      } catch (e) {
        if (e instanceof PaymentsSuspended) return refuse(423, e.message, 'payments_suspended');
        return refuse(400, (e as Error).message);
      }

      const { data: me } = await userClient.auth.getUser();
      const { data: row, error: iErr } = await admin.from('card_refunds').insert({
        garage_id: inv.garage_id,
        card_payment_id: card.id,
        invoice_id: inv.id,
        amount,
        created_by: me?.user?.id ?? null,
      }).select('*').single();
      if (iErr) {
        // The unique index: another refund on this card is under way.
        return refuse(409, 'a refund to this card is already under way', 'refund_unresolved');
      }

      let result;
      try {
        result = await provider.adapter.refund({
          credentials: provider.credentials,
          paymentId: card.id,
          providerRef: String(providerRef),
          providerUid: card.raw?.ResultData?.Uid ? String(card.raw.ResultData.Uid) : null,
          chargedAmount: Number(card.amount),
          amount,
          whole: amount === round2(Number(card.amount)) && back(card.id) === 0,
          entry: card.entry ?? null,
        });
      } catch (e) {
        /* Only a credential rejection is thrown — and then nothing was
           refunded: the provider refused to talk to us at all. */
        const err = await tripOnAuth(admin, inv.garage_id, e);
        const message = err instanceof Error ? err.message : String(err);
        await admin.from('card_refunds').update({ status: 'failed', message }).eq('id', row.id);
        return refuse(err instanceof PaymentsSuspended ? 423 : 502, message, err instanceof PaymentsSuspended ? 'payments_suspended' : 'refund_failed');
      }

      const patch = result.status === 'refunded'
        ? { status: 'refunded', kind: result.kind, provider_refund_id: result.providerRefundId, raw: result.raw, message: null }
        : { status: result.status, message: result.message, raw: result.raw };
      const { data: saved, error: uErr } = await admin.from('card_refunds').update(patch).eq('id', row.id).select('*').single();
      if (uErr) console.error(`card refund ${row.id} answer not stored`, patch, uErr.message);

      if (result.status === 'failed') return refuse(502, `the card refund was refused: ${result.message}`, 'refund_failed');
      if (result.status === 'unknown') {
        return refuse(502, `no clear answer from the provider about the card refund (${result.message}) — money may have been returned; check before trying again`, 'refund_needs_check');
      }
      return saved ?? { ...row, ...patch };
    }

    if (action === 'cancel' || action === 'credit') {
      const invoiceId = body.invoice_id as string;
      const reason = (body.reason as string) || 'ביטול חשבונית';
      if (!invoiceId) return json({ error: 'invoice_id required' }, 400);

      /**
       * How the money goes back, for the income report.
       * The sum is checked below, when the total of the note is known.
       */
      const refundParts = readRefundParts(body.refund_parts);
      if (typeof refundParts === 'string') {
        return json({ error: refundParts }, 400);
      }

      /* Money going back to a customer is an admin's call — the same line the
         database draws around repricing a work (save_ticket_works). Checked
         here rather than in the UI alone: this function is a URL, and a member
         who can read their own JWT can call it.

         is_garage_admin() runs under the caller's JWT, so it answers for the
         garage they are actually in. */
      const { data: isAdmin, error: roleErr } = await userClient.rpc('is_garage_admin');
      if (roleErr) return json({ error: roleErr.message }, 400);
      if (!isAdmin) return json({ error: 'only a garage admin may credit a customer' }, 403);

      // Caller's JWT -> RLS: they can only credit their own garage's invoice.
      const { data: inv, error: rErr } = await userClient.from('invoices').select('*').eq('id', invoiceId).maybeSingle();
      if (rErr) return json({ error: rErr.message }, 400);
      if (!inv) return json({ error: 'invoice not found in your garage' }, 404);
      if (inv.status === 'cancelled') return json({ error: 'invoice is already cancelled' }, 409);
      /* Either kind of bill can be corrected. A credit note against a מס-קבלה
         hands money back; against a חשבונית מס it reduces what is owed, and if
         some of it was already collected it hands back the difference. What it
         cannot credit is a document that is not a bill — a receipt records a
         payment, and a credit note is not how you undo one. */
      if (inv.doc_type !== 'invoice_receipt' && inv.doc_type !== 'tax_invoice') {
        return json({ error: 'only a bill can be credited, not a ' + inv.doc_type }, 400);
      }

      const { adapter, credentials, account } = await billing(inv.garage_id);
      if (isFromOtherAccount(inv, account)) {
        return otherAccountRefusal(inv);
      }

      /* Reserved first, for the reason collect is: two advisors crediting the
         same invoice at once both read the same remainder, and both credit
         notes existed at the provider before either was stored. */
      const busy = await reserve(inv.garage_id, 'credit', inv.id, body.amount == null ? null : round2(Number(body.amount)));
      if (busy) return busy;

      /* What is still creditable, asked of the database rather than computed
         from what the client is holding. */
      const { data: creditedSoFar, error: cErr } = await userClient.rpc('invoice_credited_total', { invoice: inv.id });
      if (cErr) { await release(cErr.message); return json({ error: cErr.message }, 400); }
      const remaining = round2(Number(inv.total) - Number(creditedSoFar ?? 0));
      if (remaining <= 0) {
        await release('already credited in full');
        return json({ error: 'this invoice has already been credited in full' }, 409);
      }

      /* The amount is what the CUSTOMER gets back — VAT included, the figure on
         the document they are holding. Absent (or 'cancel'), it is everything
         still outstanding. */
      const requested = action === 'cancel' || body.amount == null ? remaining : round2(Number(body.amount));
      if (!Number.isFinite(requested) || requested <= 0) {
        await release('bad amount');
        return json({ error: 'amount must be a positive number' }, 400);
      }
      if (requested > remaining) {
        await release('more than creditable');
        return json({ error: `amount exceeds what is left to credit on this invoice (${remaining})`, remaining }, 400);
      }

      const full = requested >= remaining;
      const vatRate = Number(inv.vat_rate);

      /* A full credit of an untouched invoice copies its own lines, so the two
         documents are the same money written twice — no rounding to argue
         about later. Anything else is one line for exactly the amount agreed,
         VAT included: the line is sent VAT-inclusive and the provider takes
         the VAT out of it, so ₪10.00 is ₪10.00 (8.47 + 1.53), not the 9.99 or
         10.01 a pre-VAT price would land on. What is stored is what the
         provider issues: the net to the agora, the VAT as the difference. */
      const untouched = full && Number(creditedSoFar ?? 0) === 0;
      const exactNet = round2(requested / (1 + vatRate));
      const priced = untouched
        ? { subtotal: Number(inv.subtotal), vat: Number(inv.vat), total: Number(inv.total) }
        : { subtotal: exactNet, vat: round2(requested - exactNet), total: requested };
      const { subtotal, vat, total } = priced;

      /**
       * The parts must add up to the note, or the report shows a refund
       * that is different from the document.
       */
      if (refundParts !== null && round2(refundParts.reduce((sum, part) => sum + part.amount, 0)) !== round2(total)) {
        await release('refund parts do not add up');
        return json({ error: `the refund parts do not add up to the credit (${total})`, total }, 400);
      }

      /* ---- money back to the card, BEFORE the document ----
         Asked for by the dialog when the bill was paid by a card the
         clearing provider charged. The money goes first: a credit note that
         says the customer was refunded, over a refund that failed, is the
         worse of the two orders. If the provider refuses, nothing is issued.
         If the document then fails, the refund stays recorded without one,
         and the next credit on this bill uses it rather than refunding again. */
      // deno-lint-ignore no-explicit-any
      let refund: any = null;
      if (body.refund_to_card === true) {
        /**
         * With refund parts, the card gets back exactly its own part, and the other
         * parts go back by their own methods. Without parts (an old client), the card
         * gets back the full credit, as before.
         */
        const toCard: number = refundParts === null
          ? total
          : round2(refundParts.filter((part) => part.method === 'card').reduce((sum, part) => sum + part.amount, 0));
        if (toCard <= 0) {
          await release('refund to card without a card part');
          return json({ error: 'refund_to_card needs a card part in refund_parts' }, 400);
        }
        const r = await refundToCard(inv, toCard, refundParts !== null);
        if (r instanceof Response) return r;
        refund = r;
      }

      const items: InvoiceItem[] = untouched
        ? (inv.lines as Array<{ desc: string; qty: number; unit_price: number; kind?: string }>).map((l) => ({
            description: l.desc, unitprice: l.unit_price, quantity: l.qty, indent: l.kind === 'part',
          }))
        : [{ description: reason ? `זיכוי - ${reason}` : 'זיכוי', unitprice: subtotal, quantity: 1, unitpriceIncVat: total }];

      const refundInfo = refund ? await refundDetails(refund) : null;
      const doc = await provide(() => adapter.cancel({
        credentials,
        /**
         * The external id of the bill, and not the customer of the ticket.
         * The receipt or the credit note must go to the client that has the bill.
         */
        customer: {
          name: inv.customer_name || 'לקוח',
          idNo: inv.customer_id_number || undefined,
          ref: clientRefOf(inv.provider_client_ref) ?? undefined,
        },
        items,
        reason,
        basedOnDocnum: inv.provider_docnum,
        note: joinNote(ticketNote(inv.ticket_key), refundInfo ? refundNote(refundInfo) : undefined),
      }));
      if (doc instanceof Response) return doc;

      // Store the credit note as its own immutable row, naming what it credits...
      const { data: note, error: nErr } = await admin.from('invoices').insert({
        garage_id: inv.garage_id,
        ticket_id: inv.ticket_id,
        ticket_key: inv.ticket_key,
        doc_type: 'credit_note',
        credits_invoice_id: inv.id,
        refund_parts: refundParts,
        provider: inv.provider,
        provider_account: account,
        provider_client_ref: clientRefOf(inv.provider_client_ref),
        provider_docnum: doc.docnum,
        allocation_number: doc.allocationNumber,
        provider_doc_id: doc.docId,
        pdf_url: doc.pdfUrl,
        issued_at: doc.issueDate ? new Date(doc.issueDate).toISOString() : new Date().toISOString(),
        customer_name: inv.customer_name,
        customer_id_number: inv.customer_id_number,
        customer_address: inv.customer_address,
        customer_phone: inv.customer_phone,
        lines: items.map((i) => ({ desc: i.description, qty: i.quantity, unit_price: i.unitprice, line_total: round2(i.unitprice * i.quantity) })),
        subtotal,
        vat_rate: vatRate,
        vat,
        total,
        status: 'issued',
      }).select().single();
      if (nErr) {
        await stored(null, nErr.message);
        return notStoredRefusal('credit note', doc.docnum, nErr.message);
      }

      /* A partial credit ends here: the original is still a live invoice for
         what the customer keeps owing us, or kept paying. Only a credit that
         takes the last of it voids the document — and that is the one update
         the immutability trigger permits. */
      if (refund) {
        const { error: lErr } = await admin.from('card_refunds').update({ credit_note_id: note.id }).eq('id', refund.id);
        if (lErr) console.error(`card refund ${refund.id} not linked to credit note ${note.id}`, lErr.message);
      }
      const refunded = refundInfo;

      if (!full) {
        await stored(note.id);
        return json({ credit_note: note, credited: total, remaining: round2(remaining - total), refunded });
      }

      const { data: cancelled, error: uErr } = await admin.from('invoices')
        .update({ status: 'cancelled', cancelled_by: note.id })
        .eq('id', inv.id).select().single();
      if (uErr) {
        await stored(null, `credit note ${note.id} stored, original not marked cancelled: ${uErr.message}`);
        return json({ error: `credit note stored but original not marked cancelled: ${uErr.message}` }, 500);
      }
      await stored(note.id);

      return json({ credit_note: note, cancelled, credited: total, remaining: 0, refunded });
    }

    return json({ error: `unknown action: ${action}` }, 400);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    /* Whatever threw, an attempt this request still holds is closed here: as
       'failed' if the provider was never reached, 'unknown' if it was mid-call —
       never left pending to look like work in progress. */
    if (held.id) await settle(held.id, held.calling ? { state: 'unknown', error: message } : { state: 'failed', error: message });
    return json({ error: message }, 500);
  }
});
