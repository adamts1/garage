// iCount — one InvoiceProvider adapter. All iCount specifics (verified against a
// live account on 2026-07-27) are contained here: auth is a Bearer token header
// PLUS the cid in the POST body; invrec = חשבונית מס-קבלה, refund = חשבונית זיכוי;
// doc/create returns docnum + doc_url (and the allocation number when the tax
// authority gave one), so doc/info fetches doc_id; an invrec is rejected unless a payment block balances the
// total. To add another provider, write a sibling module exporting the same
// InvoiceProvider shape — nothing here needs to change.

import type {
  InvoiceItem, InvoiceProvider, IssueInput, CollectInput, CancelInput, ExportBookkeepingInput, IssuedDoc,
  LookupInput, PaymentPart, ProviderCredentials, RecordExpenseInput, RecordedExpense,
} from './provider.ts';
import { NotIssued } from './provider.ts';
import { validTaxId } from './taxId.ts';

/* Overridable for one reason: the local end-to-end test of issue-invoice points
   it at a stand-in server, to make the provider answer slowly, refuse, or not
   answer at all. Never set it on a hosted project. */
const BASE = Deno.env.get('ICOUNT_BASE_URL') ?? 'https://api.icount.co.il/api/v3.php';

/* Long enough for iCount on a bad day, short enough that the function answers
   well inside its own wall-clock limit — killed by the platform mid-call, it
   could not record that the outcome is unknown.

   It was 30s until 2026-12-02. iCount took 18-27s on ordinary issues that
   morning, and on 2026-11-30 two counter sales ran into the 30s and were left
   'unknown' — locked until someone checked iCount by hand. A timeout that
   iCount reaches on a slow day turns a slow document into a stuck one, so it
   is now well past the slowest seen.

   The budget, against Supabase's 150s request limit: one create (90s) plus
   doc/info (INFO_TIMEOUT_MS) leaves room for the database work around them. A
   refusal is answered at once, so issueWith's fallback forms add little. */
const TIMEOUT_MS = 90_000;

/* doc/info only looks a document up, after it exists: a slow answer costs the
   allocation number on the row (it is caught, and null), never the document.
   So it gets less of the budget than a create. */
const INFO_TIMEOUT_MS = 15_000;

interface IcountCreds { cid: string; token: string }

function readCreds(c: ProviderCredentials): IcountCreds {
  const cid = c.cid as string | undefined;
  const token = c.token as string | undefined;
  if (!cid || !token) throw new NotIssued('iCount credentials must include cid and token');
  return { cid, token };
}

/* How long each iCount call took, in the function's log: issuing a document
   took 18-27s on production (2026-12-02) with no retries, and this tells which
   call it is spent in. Only the path, the time and the outcome — never the
   body, which carries customers and the token's account. */
async function call(c: IcountCreds, path: string, body: Record<string, unknown>, timeoutMs = TIMEOUT_MS) {
  const started = performance.now();
  let outcome = 'error';
  try {
    const data = await send(c, path, body, timeoutMs);
    outcome = 'ok';
    return data;
  } catch (e) {
    outcome = e instanceof NotIssued ? 'refused' : (e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'error');
    throw e;
  } finally {
    console.log(`iCount ${path} ${Math.round(performance.now() - started)}ms ${outcome}`);
  }
}

async function send(c: IcountCreds, path: string, body: Record<string, unknown>, timeoutMs: number) {
  /* A timeout, a dropped connection or a reply that is not JSON throw as plain
     errors: the request may have been acted on. Only iCount's own "status:
     false" is a definite no, and only that throws NotIssued. */
  const res = await fetch(`${BASE}/${path}`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cid: c.cid, ...body }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json();
  if (data && typeof data === 'object' && 'status' in data && !data.status) {
    // error_details is often an empty array even on failure; fall back to the
    // description/reason so the message is never blank (e.g. "Token expired").
    const detail = (Array.isArray(data?.error_details) && data.error_details.length)
      ? data.error_details.join('; ')
      : (data?.error_description ?? data?.reason ?? 'iCount request failed');
    throw new NotIssued(`iCount ${path}: ${detail}`);
  }
  if (!data?.status) throw new Error(`iCount ${path}: unrecognised reply`);
  return data;
}

/**
 * The path of the iCount call that tells which account a token opens.
 */
const AUTH_INFO_PATH = 'auth/info';

/**
 * Reads the company id from the answer of auth/info.
 * It gives null when the answer is not a success or has no company id.
 */
function companyIdOf(answer: unknown): string | null {
  if (typeof answer !== 'object' || answer === null) {
    return null;
  }

  const fields: Record<string, unknown> = answer as Record<string, unknown>;
  if (fields.status !== true || typeof fields.cid !== 'string') {
    return null;
  }

  return fields.cid.trim() || null;
}

/**
 * Asks iCount which account the token opens.
 * The request does not send the stored cid. iCount finds the account from the
 * token and does not check the cid, and a stored cid can be wrong.
 * Thus the answer of iCount is the only true name of the account.
 */
async function askAccount(token: string): Promise<string> {
  const started: number = performance.now();
  let outcome: string = 'error';

  try {
    const response: Response = await fetch(`${BASE}/${AUTH_INFO_PATH}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(INFO_TIMEOUT_MS),
    });
    const companyId: string | null = companyIdOf(await response.json());
    if (companyId === null) {
      outcome = 'refused';
      throw new Error(`iCount ${AUTH_INFO_PATH}: the answer has no company id`);
    }

    outcome = 'ok';
    return companyId;
  } finally {
    console.log(`iCount ${AUTH_INFO_PATH} ${Math.round(performance.now() - started)}ms ${outcome}`);
  }
}

/**
 * The client fields of a document that tell iCount which client it is for.
 * iCount looks for the client in this order: custom_client_id, vat_id, email,
 * client_name. With a custom_client_id that it does not know, iCount makes a
 * new client and does not look for the name (tested on 2026-12-18).
 * Thus two customers with the same name stay two clients.
 */
function clientRef(customer: { ref?: string }): { custom_client_id?: string } {
  if (!customer.ref) {
    return {};
  }

  return { custom_client_id: customer.ref };
}

/* iCount's names for the four documents. invrec and refund were verified against
   a live account on 2026-07-27; invoice and receipt are iCount's documented
   codes for חשבונית מס and קבלה and have NOT been exercised against a real
   account yet — see docs/PRODUCTION.md. */
const DOCTYPE = {
  invoice_receipt: 'invrec',
  tax_invoice: 'invoice',
  receipt: 'receipt',
  credit_note: 'refund',
} as const;

/* iCount rejects an invrec whose payments don't total the document. Only one
   payment key is set; cash is verified, the rest are best-effort.

   `pay_method` holds a code — see packages/shared/src/payment.ts, whose
   vocabulary this mirrors. Edge Functions are Deno and do not import the
   package, so the list is duplicated rather than shared; the four keys below
   are iCount's, not ours, so they would not have come from there anyway.

   The Hebrew below is legacy. It matched on substrings because the column was
   free text and 'אשראי' and 'כרטיס אשראי' were the same payment written twice.
   Rows written before 20260810000000 still hold those words, and a receipt is
   collected against an invoice that may be months old, so this stays until
   those rows are gone. Nothing writes them any more.

   'bit' goes out as iCount's payment app, brand "bit", so the receipt says
   ביט rather than מזומן. That is the generic `payments` map, keyed by method
   code (payment_method/get_list: `payment_app`, brands bit/paybox/kashcash/
   other, one per document; read 2026-11-26 off a live account). An account
   that refuses it gets the document again with Bit as cash — what it was
   before — rather than no document; see `issueWith`. `apps: false` is that
   second try. */
function paymentBlock(method: string | null, total: number, apps = true): Record<string, unknown> {
  const m = (method ?? '').trim().toLowerCase();
  if (m === 'card' || m.includes('אשראי') || m.includes('credit')) return { cc: { sum: total } };
  if (m === 'bank_transfer' || m.includes('העברה') || m.includes('transfer')) return { banktransfer: { sum: total } };
  if (m === 'cheque' || m.includes('צ׳ק') || m.includes("צ'ק") || m.includes('check')) return { cheques: [{ sum: total }] };
  if (apps && (m === 'bit' || m.includes('ביט'))) return { payments: { payment_app: { sum: total, card_brand: 'bit' } } };
  return { cash: { sum: total } };
}

/* iCount's own names for the brands; its example uses "VISA". */
const ICOUNT_CARD_TYPE: Record<string, string> = {
  visa: 'VISA', mastercard: 'MASTERCARD', amex: 'AMEX', diners: 'DINERS', isracard: 'ISRACARD',
};

function ccDetails(p: PaymentPart): Record<string, unknown> {
  const d: Record<string, unknown> = {};
  if ((p.installments ?? 1) > 1) d.num_of_payments = p.installments;
  if (p.cardLast4) d.card_number = p.cardLast4;
  if (p.cardType && ICOUNT_CARD_TYPE[p.cardType]) d.card_type = ICOUNT_CARD_TYPE[p.cardType];
  if (p.approvalNumber) d.confirmation_code = p.approvalNumber;
  return d;
}

/* Several payments on one document: each part is mapped as above and parts
   landing on the same key are added together. Cheques stay one entry per
   cheque, because a cheque is a piece of paper and iCount lists them. The
   block still balances the document, since the parts add up to it — the
   function checks that before anything reaches here. */
function paymentsBlock(parts: PaymentPart[], apps = true): Record<string, unknown> {
  const sums: Record<'cash' | 'cc' | 'banktransfer', number> = { cash: 0, cc: 0, banktransfer: 0 };
  let app = 0;
  /* A card's details — installments, last four, brand, approval number — are
     printed only when ONE card paid: iCount's cc block is a single object and
     is summed here, so two cards have no single set of details to show.
     Field names are iCount's (help/methods/doc/create, read 2026-11-20). */
  const cards = parts.filter((p) => paymentBlock(p.method, p.amount).cc);
  const details = cards.length === 1 ? ccDetails(cards[0]) : {};
  const cheques: Array<{ sum: number }> = [];
  for (const p of parts) {
    const one = paymentBlock(p.method, p.amount, apps);
    if ('cheques' in one) cheques.push({ sum: p.amount });
    // One payment app per document (allow_multiple 0): Bit parts add up.
    else if ('payments' in one) app = Math.round((app + p.amount) * 100) / 100;
    else for (const key of Object.keys(sums) as Array<keyof typeof sums>) {
      if (key in one) sums[key] = Math.round((sums[key] + p.amount) * 100) / 100;
    }
  }
  const block: Record<string, unknown> = {};
  for (const [key, sum] of Object.entries(sums)) if (sum > 0) block[key] = { sum };
  if (block.cc) block.cc = { ...(block.cc as object), ...details };
  if (cheques.length > 0) block.cheques = cheques;
  if (app > 0) block.payments = { payment_app: { sum: app, card_brand: 'bit' } };
  return block;
}

/** The payment block for a document: every part when there are several, else
 *  the single method. */
const payBlock = (payments: PaymentPart[] | undefined, method: string | null, total: number, apps = true) =>
  payments && payments.length > 0 ? paymentsBlock(payments, apps) : paymentBlock(method, total, apps);

/** Does this document's money include a payment app? Then a refusal may be
 *  the account not taking one, and there is a second form to try. */
const usesApp = (payments: PaymentPart[] | undefined, method: string | null, total: number) =>
  'payments' in payBlock(payments, method, total);

/* Two cards on one document: iCount's cc block is ONE card, so they are summed
   there with no details (above), and each card is listed in the remark
   instead — amount, brand, last four, approval, installments — so the
   customer and the bookkeeper can still tell them apart. Nothing for one card:
   its details are in the cc block itself. */
function cardsNote(payments: PaymentPart[] | undefined): string | undefined {
  const cards = (payments ?? []).filter((p) => 'cc' in paymentBlock(p.method, p.amount));
  if (cards.length < 2) return undefined;
  return 'פירוט אשראי: ' + cards.map((p) => [
    `₪${p.amount.toFixed(2)}`,
    p.cardType ? ICOUNT_CARD_TYPE[p.cardType] ?? p.cardType : null,
    p.cardLast4 ? `המסתיים ב-${p.cardLast4}` : null,
    (p.installments ?? 1) > 1 ? `${p.installments} תשלומים` : null,
    p.approvalNumber ? `אישור ${p.approvalNumber}` : null,
  ].filter(Boolean).join(' ')).join(' | ');
}

/* Creates a document, falling back form by form on iCount's definite "no"
   (NotIssued: nothing was created, so another try cannot duplicate it): first
   as asked; then without the remark, which is never worth a document; then
   with Bit as cash, for an account that takes no payment app. Anything else —
   a timeout, a dropped line — is thrown at once: the document may exist. */
async function issueWith(
  create: (note: string | undefined, apps: boolean) => Promise<Record<string, unknown>>,
  note: string | undefined,
  app: boolean,
): Promise<Record<string, unknown>> {
  const forms: Array<[string | undefined, boolean]> = [[note, true]];
  if (note) forms.push([undefined, true]);
  if (app) {
    if (note) forms.push([note, false]);
    forms.push([undefined, false]);
  }
  let last: unknown;
  for (const [n, a] of forms) {
    try {
      return await create(n, a);
    } catch (e) {
      if (!(e instanceof NotIssued)) throw e;
      last = e;
      console.warn(`iCount refused the document (${n ? 'with' : 'without'} remark, ${a ? 'payment app' : 'Bit as cash'}): ${e.message}`);
    }
  }
  throw last;
}

/**
 * The allocation number (מספר הקצאה) of the tax authority.
 * iCount asks the tax authority for it in doc/create, when the account is connected to חשבוניות ישראל
 * and the document is above the threshold.
 * The doc/create reply holds the number when the request succeeds.
 * doc/info has a time limit and can fail. Thus we read the doc/create reply first.
 */
function allocationFrom(data: Record<string, unknown>): string | null {
  const value: unknown = data.invoice_reference_number;
  if (value === undefined || value === null || value === '') {
    return null;
  }

  return String(value);
}

/**
 * iCount sends vat_id (the ח.פ. or ע.מ. of the customer) to the tax authority for the allocation number.
 * client_idno only prints the number on the document.
 * We do not know if iCount refuses a document when the tax authority refuses the number.
 * A refusal is a definite "no", and iCount created nothing.
 * Thus we issue the document again without vat_id. A document without an allocation number is better than no document.
 */
async function issueWithVatId(
  issue: (sendVatId: boolean) => Promise<Record<string, unknown>>,
  hasVatId: boolean,
): Promise<Record<string, unknown>> {
  if (!hasVatId) {
    return issue(false);
  }

  try {
    return await issue(true);
  } catch (error) {
    if (!(error instanceof NotIssued)) {
      throw error;
    }

    console.warn(`iCount refused the document with vat_id; issuing it without vat_id: ${error.message}`);
    return issue(false);
  }
}

const joinNotes = (...notes: Array<string | undefined>) => notes.filter(Boolean).join(' · ') || undefined;

/** doc/create returns only docnum + doc_url; doc/info has doc_id + allocation. */
async function docInfo(c: IcountCreds, doctype: string, docnum: string) {
  const data = await call(c, 'doc/info', { doctype, docnum }, INFO_TIMEOUT_MS);
  const d = data.doc_info ?? {};
  return {
    docId: d.doc_id ? String(d.doc_id) : null,
    allocationNumber: d.invoice_reference_number ? String(d.invoice_reference_number) : null,
    issueDate: d.issue_date || d.dateissued || null,
  };
}

/* Lines as iCount gets them. Its documents are a flat list with no styling of
   ours, so a part is set under the work above it by its text alone: indented
   with no-break spaces, then the "◦" the printed copy uses — the line order
   (work, then its parts) does the rest. No-break spaces because a renderer
   collapses ordinary ones; the mark because it may trim even those, and then
   the part is still told apart from the work. */
const PART_INDENT = '\u00A0'.repeat(6) + '◦ ';
const icountItems = (items: InvoiceItem[]) => items.map(({ indent, unitpriceIncVat, ...item }) => {
  const line = indent ? { ...item, description: `${PART_INDENT}${item.description}` } : item;
  /* A VAT-inclusive price replaces the pre-VAT one: iCount takes the VAT out of
     it, so the document comes to exactly that sum. */
  if (unitpriceIncVat == null) return line;
  const { unitprice: _pre, ...rest } = line;
  return { ...rest, unitprice_incvat: unitpriceIncVat };
});

/* The document's free-text remark — where the car, its mileage and its dates
   go, since iCount has no fields of its own for them.

   UNVERIFIED: `hwc` is the remark field of iCount's older create_doc API, and
   v3 kept most of those names, but this has not been seen printed on a v3
   document yet (the trial account had expired). So it may be ignored; and if
   iCount refuses the request because of it, the document is issued again
   without it. A refusal is iCount's definite "no" — nothing was created — so
   the second attempt cannot make a duplicate. A remark is never worth a
   document that was not issued. */
const NOTE_FIELD = 'hwc';

export const icountAdapter: InvoiceProvider = {
  async issue(input: IssueInput): Promise<IssuedDoc> {
    const c = readCreds(input.credentials);
    const doctype = DOCTYPE[input.docType];
    const paying = input.docType === 'invoice_receipt';
    const vatId: string | null = validTaxId(input.customer.idNo);
    const create = (note: string | undefined, apps: boolean, sendVatId: boolean) => call(c, 'doc/create', {
      ...(note ? { [NOTE_FIELD]: note } : {}),
      ...(sendVatId && vatId ? { vat_id: vatId } : {}),
      doctype,
      ...clientRef(input.customer),
      client_name: input.customer.name,
      client_idno: input.customer.idNo || undefined,
      client_address: input.customer.address || undefined,
      lang: 'he',
      currency: 'ILS',
      items: icountItems(input.items),
      /* A payment block only on the document that IS a payment. An invrec is
         rejected without one; a plain invoice describes money not yet received,
         and claiming it was paid is the one thing that would make the document
         a lie. */
      ...(paying ? payBlock(input.payments, input.payMethod, input.total, apps) : {}),
      email_to_client: false,
      send_email: false,
    });
    const data = await issueWithVatId(
      (sendVatId: boolean) => issueWith(
        (note: string | undefined, apps: boolean) => create(note, apps, sendVatId),
        joinNotes(input.note, paying ? cardsNote(input.payments) : undefined),
        paying && usesApp(input.payments, input.payMethod, input.total),
      ),
      vatId !== null,
    );
    const docnum = String(data.docnum);
    const info = await docInfo(c, doctype, docnum).catch(() => null);
    return {
      docnum,
      docId: info?.docId ?? null,
      pdfUrl: data.doc_url ?? null,
      allocationNumber: allocationFrom(data) ?? info?.allocationNumber ?? null,
      issueDate: info?.issueDate ?? null,
    };
  },

  /* A receipt prices nothing — it says money arrived and names the invoice it
     arrived against — but iCount will not create a document with no lines. It
     answers `missing_items`, and spells out the same fact three ways: no line
     with a description, no line with a unit price, and a document total of 0
     against a payment of the full amount. `based_on` does not fill them in; the
     link is recorded, and the lines are still ours to send.

     So the receipt carries one line for the money itself, priced at the gross
     that arrived. No VAT is named on it — iCount adds none to a receipt, and
     the invoice settled the tax already. Sending the amount as one line is also
     what keeps the two halves of the document agreeing: the total iCount
     computes from the lines is exactly the total the payment block declares,
     which is the balance it was refusing on. */
  async collect(input: CollectInput): Promise<IssuedDoc> {
    const c = readCreds(input.credentials);
    const create = (note: string | undefined, apps: boolean) => call(c, 'doc/create', {
      ...(note ? { [NOTE_FIELD]: note } : {}),
      doctype: DOCTYPE.receipt,
      ...clientRef(input.customer),
      client_name: input.customer.name,
      client_idno: input.customer.idNo || undefined,
      lang: 'he',
      currency: 'ILS',
      items: [{
        description: `תשלום על חשבונית ${input.basedOnDocnum}`,
        unitprice: input.amount,
        quantity: 1,
      }],
      ...payBlock(input.payments, input.payMethod, input.amount, apps),
      based_on: [{ doctype: DOCTYPE.tax_invoice, docnum: input.basedOnDocnum }],
      email_to_client: false,
      send_email: false,
    });
    const data = await issueWith(create, joinNotes(input.note, cardsNote(input.payments)), usesApp(input.payments, input.payMethod, input.amount));
    const docnum = String(data.docnum);
    const info = await docInfo(c, DOCTYPE.receipt, docnum).catch(() => null);
    return { docnum, docId: info?.docId ?? null, pdfUrl: data.doc_url ?? null, allocationNumber: info?.allocationNumber ?? null, issueDate: info?.issueDate ?? null };
  },

  /* A credit note takes no payment block (iCount: payments are only for
     receipts and invoice-receipts), so how the money went back — the card,
     the approval — goes in the remark, with the same fallback as issue(). */
  async cancel(input: CancelInput): Promise<IssuedDoc> {
    const c = readCreds(input.credentials);
    const create = (note?: string) => call(c, 'doc/create', {
      ...(note ? { [NOTE_FIELD]: note } : {}),
      doctype: DOCTYPE.credit_note,
      ...clientRef(input.customer),
      client_name: input.customer.name,
      client_idno: input.customer.idNo || undefined,
      lang: 'he',
      currency: 'ILS',
      items: icountItems(input.items),
      refundreason: input.reason,
      based_on: [{ doctype: DOCTYPE.invoice_receipt, docnum: input.basedOnDocnum }],
    });
    let data;
    try {
      data = await create(input.note);
    } catch (e) {
      if (!(input.note && e instanceof NotIssued)) throw e;
      console.warn(`iCount refused the credit note with a remark; issuing without it: ${e.message}`);
      data = await create();
    }
    const docnum = String(data.docnum);
    const info = await docInfo(c, DOCTYPE.credit_note, docnum).catch(() => null);
    return { docnum, docId: info?.docId ?? null, pdfUrl: data.doc_url ?? null, allocationNumber: info?.allocationNumber ?? null, issueDate: info?.issueDate ?? null };
  },

  /* A document iCount already has. doc/info answers status:false for a number
     it does not know, which `call` throws as NotIssued — "no such document".
     doc_url is taken when doc/info carries it; that field has not been seen
     on a live account (only doc/create's is verified), so a document recorded
     this way may have no PDF link until someone adds it. */
  async lookup(input: LookupInput): Promise<IssuedDoc> {
    const c = readCreds(input.credentials);
    const data = await call(c, 'doc/info', { doctype: DOCTYPE[input.docType], docnum: input.docnum });
    const d = data.doc_info ?? {};
    /* An empty answer is not evidence that the document exists: recording a
       document on it could store one iCount never issued. */
    if (!d.doc_id && !d.invoice_reference_number && !d.issue_date && !d.dateissued) {
      throw new NotIssued(`iCount has no ${input.docType} numbered ${input.docnum}`);
    }
    return {
      docnum: String(input.docnum),
      docId: d.doc_id ? String(d.doc_id) : null,
      pdfUrl: d.doc_url ? String(d.doc_url) : null,
      allocationNumber: d.invoice_reference_number ? String(d.invoice_reference_number) : null,
      issueDate: d.issue_date || d.dateissued || null,
    };
  },

  async account(credentials: ProviderCredentials): Promise<string> {
    return askAccount(readCreds(credentials).token);
  },

  // ---- expenses ----
  // iCount needs three things an expense references to exist first: the supplier,
  // an expense type (category), and a document number. Resolve/create the first
  // two, then create the expense. Returns both provider ids to store back.
  async recordExpense(input: RecordExpenseInput): Promise<RecordedExpense> {
    const c = readCreds(input.credentials);

    // 1) supplier — reuse if we already synced one; else match an existing iCount
    //    supplier by vat_id (iCount enforces it unique, so a blind add would fail
    //    for a supplier created earlier or outside our app); else create.
    let supplierId = input.supplier.providerSupplierId ?? null;
    if (!supplierId && input.supplier.taxId) {
      supplierId = await findSupplierByVatId(c, input.supplier.taxId);
    }
    if (!supplierId) {
      const s = await call(c, 'supplier/add', {
        supplier_name: input.supplier.name,
        vat_id: input.supplier.taxId || undefined,
        email: input.supplier.email || undefined,
        phone: input.supplier.phone || undefined,
      });
      supplierId = String(s.supplier_id);
    }

    // 2) expense type — match the category by name, or create it. Default the
    //    category to "כללי" (general) when the expense has none.
    const typeName = (input.category && input.category.trim()) || 'כללי';
    const typeId = await resolveExpenseType(c, typeName);

    // 3) the expense itself. docnum is required by iCount.
    //    IMPORTANT: iCount's expense_sum is the GROSS total (VAT-inclusive), and
    //    it derives VAT from it. So send subtotal+vat, and pin the exact VAT with
    //    expense_manual_vat so our figure is used verbatim rather than re-derived.
    //    (VAT-free expenses (vat 0) are an iCount type-level setting we don't set
    //    yet — the native record stays correct; see docs/PRODUCTION.md §4c.)
    const gross = Math.round((input.subtotal + input.vat) * 100) / 100;
    const exp = await call(c, 'expense/create', {
      supplier_id: supplierId,
      expense_type_id: typeId,
      expense_sum: gross,
      expense_manual_vat: 1,
      expense_vat: input.vat,
      expense_date: input.date,
      expense_docnum: input.docnum,
      expense_description: input.description || undefined,
    });

    return { providerSupplierId: supplierId, providerExpenseId: String(exp.expense_id) };
  },

  /* The accountant's file, ordered rather than fetched.

     iCount answers this one with `status: true` and nothing else — no file, no
     job id, not even a handle to ask about later. The file is built in the
     background and announced by a POST to `webhook_url` carrying a download
     link. So there is nothing useful to return, and the caller's job is to have
     already written down what it is waiting for.

     That missing job id is also why the webhook URL has to carry a secret of
     our own: it is the only thing that will tie the callback back to the row
     that ordered it. See the callback function and the migration.

     Auth is the Bearer token every other call here uses. iCount also accepts a
     username and password on this endpoint; we do not store either, and would
     not — a token can be revoked, a password opens the whole account. */
  async exportBookkeeping(input: ExportBookkeepingInput): Promise<void> {
    const c = readCreds(input.credentials);
    await call(c, 'export/accounting_data', {
      export_type: input.format,
      start_date: input.startDate,
      end_date: input.endDate,
      export_docs: input.docs,
      export_expenses: input.expenses,
      export_clients: input.clients,
      export_suppliers: input.suppliers,
      export_cards: input.cards,
      webhook_url: input.webhookUrl,
      webhook_method: 'JSON',
    });
  },
};

/** Match an existing iCount supplier by vat_id, or null. iCount enforces vat_id
 *  unique per account, so a supplier already there must be reused, not re-added. */
interface IcountSupplier {
  supplier_id: number | string;
  vat_id?: string;
}

async function findSupplierByVatId(c: IcountCreds, vatId: string): Promise<string | null> {
  const list = await call(c, 'supplier/get_list', {});

  /* iCount hands this back as a list on some accounts and as an object keyed by
     supplier id on others, so it is typed as the union it actually is. It used
     to be cast to an array and THEN checked with Array.isArray — which left the
     non-array branch narrowed to `never`, Object.values() unable to infer an
     element type from it, and every field access on the loop variable an error.
     The runtime behaviour was right all along; the cast was describing only
     half of what the API returns. */
  const raw = (list.suppliers ?? []) as IcountSupplier[] | Record<string, IcountSupplier>;
  const suppliers: IcountSupplier[] = Array.isArray(raw) ? raw : Object.values(raw);

  for (const s of suppliers) {
    if (s.vat_id && String(s.vat_id) === String(vatId)) return String(s.supplier_id);
  }
  return null;
}

/** Find an expense type by name, creating it if the account has none matching.
 *  iCount rejects expense/create without a valid expense_type_id. */
async function resolveExpenseType(c: IcountCreds, name: string): Promise<string> {
  const list = await call(c, 'expense/types', {});
  const types = (list.expense_types ?? {}) as Record<string, { expense_type_id: number; expense_type_name: string }>;
  for (const t of Object.values(types)) {
    if (t.expense_type_name === name) return String(t.expense_type_id);
  }
  const added = await call(c, 'expense_type/add', { expense_type_name: name });
  return String(added.expense_type_id);
}
