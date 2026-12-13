#!/usr/bin/env node
/**
 * The allocation number (מספר הקצאה) of the tax authority. Local only, set up as race.mjs is:
 *
 *   npx supabase start
 *   node supabase/tests/billing/fake-icount.mjs &
 *   echo 'ICOUNT_BASE_URL=http://host.docker.internal:8787/api/v3.php' > /tmp/billing.env
 *   npx supabase functions serve issue-invoice --env-file /tmp/billing.env &
 *   SUPABASE_ANON_KEY=… SUPABASE_SERVICE_ROLE_KEY=… node supabase/tests/billing/allocation.mjs
 *
 * iCount asks the tax authority for the number in doc/create.
 * It needs the ח.פ. or ע.מ. of the customer in vat_id, and returns the number in the doc/create reply.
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
const admin = createClient(API, SERVICE, { auth: { persistSession: false } });

let failures = 0;
const check = (label, isOk, extra = '') => {
  console.log(`${isOk ? '✓' : '✗'} ${label}${extra ? '  — ' + extra : ''}`);
  if (!isOk) {
    failures++;
  }
};
const setMode = (mode) => fetch(`${FAKE}/__mode`, { method: 'POST', body: JSON.stringify({ mode }) });
const creates = async () => (await fetch(`${FAKE}/__creates`)).json();
const must = ({ data, error }) => {
  if (error) {
    throw new Error(error.message);
  }
  return data;
};

/** A garage with an admin, invoicing connected. */
const stamp = Date.now();
const garage = must(await admin.from('garages').insert({ name: 'E2E allocation' }).select().single());
must(await admin.from('garage_billing').insert({ garage_id: garage.id, provider: 'icount', active: true }));
must(await admin.from('garage_billing_secrets').insert({ garage_id: garage.id, credentials: { cid: 'x', token: 'y' } }));
const email = `alloc-${stamp}@test.local`;
const password = 'e2e-password-123';
const user = must(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user;
must(await admin.from('garage_members').insert({ garage_id: garage.id, user_id: user.id, role: 'admin' }));
const me = createClient(API, ANON, { auth: { persistSession: false } });
must(await me.auth.signInWithPassword({ email, password }));

const sale = async (key, idNumber) => {
  const { data, error } = await me.functions.invoke('issue-invoice', {
    body: {
      action: 'issue_standalone',
      idempotency_key: key,
      customer_name: 'חברה בע״מ',
      customer_phone: '0501234567',
      customer_id_number: idNumber,
      doc_type: 'invoice_receipt',
      pay_method: 'bank_transfer',
      lines: [{ desc: 'החלפת מנוע', qty: 1, unit_price: 9000 }],
    },
  });
  if (error) {
    let body = null;
    try {
      body = await error.context.json();
    } catch {
      body = null;
    }
    return { status: error.context?.status ?? 0, data: body };
  }
  return { status: 200, data };
};
const stored = async (docnum) => must(await admin.from('invoices').select('allocation_number').eq('garage_id', garage.id).eq('provider_docnum', docnum).single());
const docnumOf = (result) => result.data?.invoice?.provider_docnum ?? result.data?.provider_docnum ?? result.data?.docnum;

try {
  /** A valid ח.פ. goes out as vat_id, and the number in the reply is stored. */
  await setMode('ok');
  const withId = await sale(crypto.randomUUID(), '516179157');
  const [first] = await creates();
  check('valid number is sent as vat_id', first?.vat_id === '516179157', JSON.stringify(first));
  check('document issued', withId.status === 200, JSON.stringify(withId.data));
  const firstRow = await stored(first.docnum);
  check('allocation number stored from the create reply', firstRow.allocation_number === `ALLOC-${first.docnum}`, JSON.stringify(firstRow));

  /** An invalid number is not sent: the tax authority refuses it. */
  await setMode('ok');
  await sale(crypto.randomUUID(), '123456789');
  const [second] = await creates();
  check('invalid number is not sent as vat_id', second && second.vat_id === null, JSON.stringify(second));

  /** iCount refuses vat_id: the document still goes out, without it. */
  await setMode('refuse_vat_id');
  const refused = await sale(crypto.randomUUID(), '516179157');
  const [third] = await creates();
  check('refused vat_id: document issued without it', refused.status === 200 && third?.vat_id === null, JSON.stringify({ status: refused.status, third }));
  const thirdRow = await stored(third.docnum);
  check('refused vat_id: no allocation number', thirdRow.allocation_number === null, JSON.stringify(thirdRow));
} finally {
  await setMode('ok');
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
