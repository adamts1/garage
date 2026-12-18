#!/usr/bin/env node
/**
 * Each document tells the provider which customer it is for, by our own id
 * (20261218100000_invoice_provider_client_ref). Local only. The setup is the
 * one of race.mjs:
 *
 *   npx supabase start
 *   node supabase/tests/billing/fake-icount.mjs &
 *   echo 'ICOUNT_BASE_URL=http://host.docker.internal:8787/api/v3.php' > /tmp/billing.env
 *   npx supabase functions serve issue-invoice --env-file /tmp/billing.env &
 *   SUPABASE_ANON_KEY=… SUPABASE_SERVICE_ROLE_KEY=… node supabase/tests/billing/client-ref.mjs
 *
 * What it is about: iCount found the client of a document by its name. Two
 * customers with the same name were one client there. With an external id
 * (custom_client_id) iCount keeps them apart. The fake records the external
 * id of each document that it creates, and the checks read that record.
 */
import { createClient } from '@supabase/supabase-js';

const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = process.env.SUPABASE_ANON_KEY;
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(API)) {
  console.error(`Refusing to run against ${API}: this test creates garages and documents. Local only.`);
  process.exit(1);
}
if (!SERVICE || !ANON) {
  console.error('Set SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (npx supabase status).');
  process.exit(1);
}

const FAKE = 'http://127.0.0.1:8787';
const SAME_NAME = 'ישראל ישראלי';

const admin = createClient(API, SERVICE, { auth: { persistSession: false } });

let failures = 0;

function check(label, isOk, extra = '') {
  console.log(`${isOk ? '✓' : '✗'} ${label}${extra ? '  — ' + extra : ''}`);
  if (!isOk) {
    failures++;
  }
}

function must({ data, error }) {
  if (error) {
    throw new Error(error.message);
  }

  return data;
}

/** Sets the mode of the fake. This also empties its record of created documents. */
async function startRecord() {
  await fetch(`${FAKE}/__mode`, { method: 'POST', body: JSON.stringify({ mode: 'ok' }) });
}

async function createdDocuments() {
  const response = await fetch(`${FAKE}/__creates`);

  return response.json();
}

// ---- setup: a garage, its admin, invoicing connected, two customers with one name ----
const stamp = Date.now();
const email = `client-ref-${stamp}@test.local`;
const password = 'e2e-password-123';
const user = must(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user;
const garage = must(await admin.from('garages').insert({ name: 'E2E client ref' }).select().single());
must(await admin.from('garage_members').insert({ garage_id: garage.id, user_id: user.id, role: 'admin' }));
must(await admin.from('garage_billing').insert({ garage_id: garage.id, provider: 'icount', active: true }));
must(await admin.from('garage_billing_secrets').insert({ garage_id: garage.id, credentials: { cid: 'x', token: `ref${stamp}:1` } }));
const me = createClient(API, ANON, { auth: { persistSession: false } });
must(await me.auth.signInWithPassword({ email, password }));

async function newCustomer(phone) {
  return must(await admin.from('customers').insert({ garage_id: garage.id, name: SAME_NAME, phone }).select().single());
}

const firstCustomer = await newCustomer('0500000001');
const secondCustomer = await newCustomer('0500000002');

let ticketCount = 0;

async function newTicket(customerId) {
  ticketCount++;
  const ticket = must(await admin.from('tickets')
    .insert({ garage_id: garage.id, key: `GAR-C${ticketCount}`, title: 't', customer_name: SAME_NAME, customer_id: customerId })
    .select().single());
  must(await admin.from('works').insert({ ticket_id: ticket.id, uid: 'w1', name: 'עבודה', labor: 100 }));

  return ticket;
}

async function call(body) {
  const { data, error } = await me.functions.invoke('issue-invoice', { body });
  if (!error) {
    return { status: 200, data };
  }

  let answer = null;
  try {
    answer = await error.context.json();
  } catch {
    answer = null;
  }

  return { status: error.context?.status ?? 0, data: answer };
}

// P. two customers with one name: each bill carries the id of its own customer
const firstTicket = await newTicket(firstCustomer.id);
let firstBill = null;
{
  await startRecord();
  const first = await call({ action: 'issue', ticket_id: firstTicket.id, doc_type: 'tax_invoice' });
  const second = await call({ action: 'issue', ticket_id: (await newTicket(secondCustomer.id)).id, doc_type: 'invoice_receipt' });
  const created = await createdDocuments();
  firstBill = first.data?.invoice ?? null;
  check('P two bills issued', first.status === 200 && second.status === 200, `${first.status} ${second.status} ${first.data?.error ?? second.data?.error ?? ''}`);
  check('P … the provider got a different client id for each', created.length === 2
    && created[0].custom_client_id === firstCustomer.id && created[1].custom_client_id === secondCustomer.id,
    JSON.stringify(created.map((document) => document.custom_client_id)));
  check('P … each row keeps the id that was sent', firstBill?.provider_client_ref === firstCustomer.id
    && second.data?.invoice?.provider_client_ref === secondCustomer.id);
}

// Q. a receipt and a credit note go to the client of their bill
{
  await startRecord();
  const collected = await call({ action: 'collect', invoice_id: firstBill.id, amount: 50 });
  const credited = await call({ action: 'credit', invoice_id: firstBill.id, amount: 10, reason: 'x' });
  const created = await createdDocuments();
  check('Q receipt and credit note issued', collected.status === 200 && credited.status === 200, `${collected.status} ${credited.status} ${collected.data?.error ?? credited.data?.error ?? ''}`);
  check('Q … both carry the client id of the bill', created.length === 2 && created.every((document) => document.custom_client_id === firstCustomer.id),
    JSON.stringify(created.map((document) => document.custom_client_id)));
  check('Q … both rows keep it', collected.data?.receipt?.provider_client_ref === firstCustomer.id
    && credited.data?.credit_note?.provider_client_ref === firstCustomer.id);
}

// R. a ticket with no customer: no id is sent, and the row has none
{
  await startRecord();
  const issued = await call({ action: 'issue', ticket_id: (await newTicket(null)).id, doc_type: 'invoice_receipt' });
  const created = await createdDocuments();
  check('R ticket with no customer: issued', issued.status === 200, `${issued.status} ${issued.data?.error ?? ''}`);
  check('R … no client id was sent or kept', created[0]?.custom_client_id === null && issued.data?.invoice?.provider_client_ref === null,
    JSON.stringify(created[0]?.custom_client_id));
}

// S. a bill that is older than the column: its receipt sends no id, also when the ticket has a customer
{
  const ticket = await newTicket(firstCustomer.id);
  const legacyBill = must(await admin.from('invoices').insert({
    garage_id: garage.id,
    ticket_id: ticket.id,
    ticket_key: ticket.key,
    doc_type: 'tax_invoice',
    provider: 'icount',
    provider_docnum: `LEGACY-${stamp}`,
    customer_name: SAME_NAME,
    lines: [],
    subtotal: 100,
    vat_rate: 0.18,
    vat: 18,
    total: 118,
    status: 'issued',
  }).select().single());
  await startRecord();
  const collected = await call({ action: 'collect', invoice_id: legacyBill.id, amount: 20 });
  const created = await createdDocuments();
  check('S receipt for an old bill: issued', collected.status === 200, `${collected.status} ${collected.data?.error ?? ''}`);
  check('S … no client id was sent or kept', created[0]?.custom_client_id === null && collected.data?.receipt?.provider_client_ref === null,
    JSON.stringify(created[0]?.custom_client_id));
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
