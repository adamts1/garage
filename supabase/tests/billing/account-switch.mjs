#!/usr/bin/env node
/**
 * A garage changes its invoicing account, and the new account gives a number
 * that the old account gave before (20261218090000_invoice_provider_account).
 * Local only. The setup is the one of race.mjs:
 *
 *   npx supabase start
 *   node supabase/tests/billing/fake-icount.mjs &
 *   echo 'ICOUNT_BASE_URL=http://host.docker.internal:8787/api/v3.php' > /tmp/billing.env
 *   npx supabase functions serve issue-invoice --env-file /tmp/billing.env &
 *   SUPABASE_ANON_KEY=… SUPABASE_SERVICE_ROLE_KEY=… node supabase/tests/billing/account-switch.mjs
 *
 * What it is about: on 2026-12-18 a staging garage was connected to a second
 * iCount account. The new account created tax invoice 2001. The garage had a
 * tax invoice 2001 from the first account, the row was refused, and the ticket
 * stayed locked. Against the function and the schema of before, checks I, J
 * and K fail.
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
const OLD_ACCOUNT = 'account-old';
const NEW_ACCOUNT = 'account-new';
/** The fake gives the number after this one to the next document. */
const NUMBER_BEFORE_FIRST = 7000;
const FIRST_NUMBER = '7001';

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

async function setMode(mode) {
  await fetch(`${FAKE}/__mode`, { method: 'POST', body: JSON.stringify({ mode }) });
}

async function restartNumbers() {
  await fetch(`${FAKE}/__next`, { method: 'POST', body: JSON.stringify({ docnum: NUMBER_BEFORE_FIRST }) });
}

async function countCreates() {
  const response = await fetch(`${FAKE}/__creates`);

  return (await response.json()).length;
}

// ---- setup: a garage, its admin, invoicing connected to the old account ----
const stamp = Date.now();
const email = `account-${stamp}@test.local`;
const password = 'e2e-password-123';
const user = must(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user;
const garage = must(await admin.from('garages').insert({ name: 'E2E account switch' }).select().single());
must(await admin.from('garage_members').insert({ garage_id: garage.id, user_id: user.id, role: 'admin' }));
must(await admin.from('garage_billing').insert({ garage_id: garage.id, provider: 'icount', active: true }));
must(await admin.from('garage_billing_secrets').insert({ garage_id: garage.id, credentials: { cid: 'x', token: 'old:1' } }));
const me = createClient(API, ANON, { auth: { persistSession: false } });
must(await me.auth.signInWithPassword({ email, password }));

let ticketCount = 0;

async function newTicket() {
  ticketCount++;
  const ticket = must(await admin.from('tickets')
    .insert({ garage_id: garage.id, key: `GAR-S${ticketCount}`, title: 't', customer_name: 'לקוח' })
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

async function setToken(token) {
  must(await admin.from('garage_billing_secrets').update({ credentials: { cid: 'x', token } }).eq('garage_id', garage.id));
}

async function storedAccount() {
  return must(await admin.from('garage_billing').select('provider_account').eq('garage_id', garage.id).single()).provider_account;
}

async function billOf(ticketId) {
  return must(await admin.from('invoices').select('*').eq('ticket_id', ticketId).in('doc_type', ['tax_invoice', 'invoice_receipt']).maybeSingle());
}

async function lastAttemptState(targetId) {
  const rows = must(await admin.from('billing_attempts').select('state').eq('target_id', targetId).order('created_at'));

  return rows.at(-1)?.state ?? null;
}

// H. the first document keeps the account that issued it
const oldTicket = await newTicket();
{
  await setMode('ok');
  await restartNumbers();
  const issued = await call({ action: 'issue', ticket_id: oldTicket.id, doc_type: 'tax_invoice' });
  const bill = await billOf(oldTicket.id);
  check('H first document: issued and stored', issued.status === 200 && bill?.provider_docnum === FIRST_NUMBER, `${issued.status} ${issued.data?.error ?? ''}`);
  check('H … the row keeps the account', bill?.provider_account === OLD_ACCOUNT, String(bill?.provider_account));
  check('H … the garage keeps the account', await storedAccount() === OLD_ACCOUNT, String(await storedAccount()));
}

// I. a new token of the same account: the account is asked again, and it is the same
{
  await setToken('old:2');
  check('I token rotation: the stored account is forgotten', await storedAccount() === null, String(await storedAccount()));
  await setMode('ok');
  const collected = await call({ action: 'collect', invoice_id: (await billOf(oldTicket.id)).id, amount: 10 });
  check('I … a receipt for the old bill is issued', collected.status === 200 && collected.data?.receipt?.provider_account === OLD_ACCOUNT, `${collected.status} ${collected.data?.error ?? ''}`);
  check('I … the garage keeps the account again', await storedAccount() === OLD_ACCOUNT, String(await storedAccount()));
}

// J. the garage goes to a new account, and the new account gives the same number
const newTicketOne = await newTicket();
{
  await setToken('new:1');
  await setMode('ok');
  await restartNumbers();
  const issued = await call({ action: 'issue', ticket_id: newTicketOne.id, doc_type: 'tax_invoice' });
  const bill = await billOf(newTicketOne.id);
  check('J new account, same number: issued and stored', issued.status === 200 && bill?.provider_docnum === FIRST_NUMBER, `${issued.status} ${issued.data?.error ?? ''}`);
  check('J … the row keeps the new account', bill?.provider_account === NEW_ACCOUNT, String(bill?.provider_account));
  check('J … the attempt is done', await lastAttemptState(newTicketOne.id) === 'done', String(await lastAttemptState(newTicketOne.id)));
}

// K. one account numbers each document type by itself
{
  const ticket = await newTicket();
  await setMode('ok');
  await restartNumbers();
  const issued = await call({ action: 'issue', ticket_id: ticket.id, doc_type: 'invoice_receipt' });
  const bill = await billOf(ticket.id);
  check('K same number, other document type: issued and stored', issued.status === 200 && bill?.provider_docnum === FIRST_NUMBER, `${issued.status} ${issued.data?.error ?? ''}`);
}

// L. a receipt or a credit note for a bill of the old account is refused, and nothing is created
{
  const oldBill = await billOf(oldTicket.id);
  await setMode('ok');
  const collected = await call({ action: 'collect', invoice_id: oldBill.id });
  check('L receipt for a bill of the old account: refused', collected.status === 409 && collected.data?.code === 'billing_other_account', `${collected.status} ${collected.data?.error ?? ''}`);
  const credited = await call({ action: 'credit', invoice_id: oldBill.id, reason: 'x' });
  check('L credit note for a bill of the old account: refused', credited.status === 409 && credited.data?.code === 'billing_other_account', `${credited.status} ${credited.data?.error ?? ''}`);
  check('L … nothing was created at the provider', await countCreates() === 0, `creates=${await countCreates()}`);
}

// M. the same account, the same type and the same number is one document: a second row is refused
{
  const ticket = await newTicket();
  await setMode('ok');
  await restartNumbers();
  const issued = await call({ action: 'issue', ticket_id: ticket.id, doc_type: 'tax_invoice' });
  check('M same account, type and number: reported as not stored', issued.status === 500 && issued.data?.code === 'billing_not_stored', `${issued.status} ${issued.data?.error ?? ''}`);
  check('M … the attempt is orphaned', await lastAttemptState(ticket.id) === 'orphaned', String(await lastAttemptState(ticket.id)));
  await setMode('ok');
  const again = await call({ action: 'issue', ticket_id: ticket.id, doc_type: 'tax_invoice' });
  check('M … a second request is refused and creates nothing', again.status === 409 && again.data?.code === 'billing_needs_check' && await countCreates() === 0, `${again.status} creates=${await countCreates()}`);
}

// N. the provider does not name the account: nothing is reserved and nothing is created
{
  const ticket = await newTicket();
  await setToken('other:1');
  await setMode('no_account');
  const refused = await call({ action: 'issue', ticket_id: ticket.id, doc_type: 'tax_invoice' });
  check('N no account from the provider: refused', refused.status === 500 && String(refused.data?.error).startsWith('billing_account_unknown'), `${refused.status} ${refused.data?.error ?? ''}`);
  check('N … no attempt and no document', await lastAttemptState(ticket.id) === null && await countCreates() === 0, `creates=${await countCreates()}`);
  await setMode('ok');
  const issued = await call({ action: 'issue', ticket_id: ticket.id, doc_type: 'tax_invoice' });
  check('N … the next request goes through', issued.status === 200 && issued.data?.invoice?.provider_account === 'account-other', `${issued.status} ${issued.data?.error ?? ''}`);
}

// O. a document that is older than the column: its account can be filled one time, and nothing else can change
{
  const ticket = await newTicket();
  const legacy = must(await admin.from('invoices').insert({
    garage_id: garage.id,
    ticket_id: ticket.id,
    ticket_key: ticket.key,
    doc_type: 'tax_invoice',
    provider: 'icount',
    provider_docnum: `LEGACY-${stamp}`,
    customer_name: 'לקוח',
    lines: [],
    subtotal: 100,
    vat_rate: 0.18,
    vat: 18,
    total: 118,
    status: 'issued',
  }).select().single());
  check('O legacy row: no account on file', legacy.provider_account === null);

  const withOther = await admin.from('invoices').update({ provider_account: OLD_ACCOUNT, customer_name: 'אחר' }).eq('id', legacy.id);
  check('O … the account with a second change: refused', Boolean(withOther.error), withOther.error?.message ?? 'no error');
  const filled = await admin.from('invoices').update({ provider_account: OLD_ACCOUNT }).eq('id', legacy.id);
  check('O … the account alone: permitted', !filled.error, filled.error?.message ?? '');
  const changed = await admin.from('invoices').update({ provider_account: NEW_ACCOUNT }).eq('id', legacy.id);
  check('O … a second value: refused', Boolean(changed.error), changed.error?.message ?? 'no error');
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
