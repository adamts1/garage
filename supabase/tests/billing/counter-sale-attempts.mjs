#!/usr/bin/env node
/* A counter sale that did not become a document is listed and can be settled
 * (20261202090000_counter_sale_attempts). Local only, set up as race.mjs is:
 *
 *   npx supabase start
 *   node supabase/tests/billing/fake-icount.mjs &
 *   echo 'ICOUNT_BASE_URL=http://host.docker.internal:8787/api/v3.php' > /tmp/billing.env
 *   npx supabase functions serve issue-invoice --env-file /tmp/billing.env &
 *   SUPABASE_ANON_KEY=… SUPABASE_SERVICE_ROLE_KEY=… node supabase/tests/billing/counter-sale-attempts.mjs
 *
 * What it is about: on 2026-11-30 two counter sales ended 'unknown' and the
 * only way out was support, while closing the dialog lost the sale and a new
 * one went past the lock under a new key. */
import { createClient } from '@supabase/supabase-js';

const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY, ANON = process.env.SUPABASE_ANON_KEY;
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(API)) {
  console.error(`Refusing to run against ${API}: this test creates garages and documents. Local only.`);
  process.exit(1);
}
if (!SERVICE || !ANON) { console.error('Set SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (npx supabase status).'); process.exit(1); }
const FAKE = 'http://127.0.0.1:8787';
const admin = createClient(API, SERVICE, { auth: { persistSession: false } });

let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${label}${extra ? '  — ' + extra : ''}`); if (!ok) failures++; };
const mode = (m) => fetch(`${FAKE}/__mode`, { method: 'POST', body: JSON.stringify({ mode: m }) });
const creates = async () => (await (await fetch(`${FAKE}/__creates`)).json());
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

// ---- setup: a garage with an admin and a member, invoicing connected ----
const stamp = Date.now();
const garage = must(await admin.from('garages').insert({ name: 'E2E counter sales' }).select().single());
must(await admin.from('garage_billing').insert({ garage_id: garage.id, provider: 'icount', active: true }));
must(await admin.from('garage_billing_secrets').insert({ garage_id: garage.id, credentials: { cid: 'x', token: 'y' } }));
const signIn = async (role) => {
  const email = `cs-${role}-${stamp}@test.local`, password = 'e2e-password-123';
  const user = must(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user;
  must(await admin.from('garage_members').insert({ garage_id: garage.id, user_id: user.id, role }));
  const c = createClient(API, ANON, { auth: { persistSession: false } });
  must(await c.auth.signInWithPassword({ email, password }));
  return c;
};
const me = await signIn('admin');
const member = await signIn('member');

const call = async (body, as = me) => {
  const { data, error } = await as.functions.invoke('issue-invoice', { body });
  if (!error) return { status: 200, data };
  const res = error.context; let b = null; try { b = await res.json(); } catch {}
  return { status: res?.status ?? 0, data: b };
};
const sale = (key, name = 'לקוח') => ({
  action: 'issue_standalone', idempotency_key: key, customer_name: name, customer_phone: '0501234567',
  vehicle_plate: '12-345-67', doc_type: 'invoice_receipt', pay_method: 'cash',
  lines: [{ desc: 'מסנן שמן', qty: 2, unit_price: 40 }, { desc: 'שמן', qty: 1, unit_price: 70 }],
});
const listed = async (as = me) => must(await as.from('counter_sales_not_issued').select('*'));
const resolve = (attemptId, outcome, extra = {}, as = me) => call({ action: 'resolve_attempt', attempt_id: attemptId, outcome, ...extra }, as);

// G. refused: listed with its request, issued again under the same key
{
  const key = crypto.randomUUID();
  await mode('refuse');
  const no = await call(sale(key));
  check('G refused: an error', no.status === 502, `${no.status} ${no.data?.error}`);
  const l = await listed();
  const row = l.find((r) => r.target_id === key);
  check('G … listed as failed, with its amount and lines', row?.state === 'failed' && Number(row.amount) === 177 && row.request?.lines?.length === 2,
    JSON.stringify(row && { state: row.state, amount: row.amount, lines: row.request?.lines?.length }));
  await mode('ok');
  const yes = await call({ ...sale(key), ...row.request, action: 'issue_standalone', idempotency_key: key });
  check('G … issued again from the stored request, same key', yes.status === 200 && yes.data?.invoice?.idempotency_key === key, `${yes.status} ${yes.data?.error ?? ''}`);
  check('G … off the list', !(await listed()).some((r) => r.target_id === key));
}

// H. answer lost after the document was created: recorded from the provider
{
  const key = crypto.randomUUID();
  await mode('created_then_html');
  const lost = await call(sale(key, 'לקוח H'));
  check('H lost answer: needs check', lost.status === 502 && lost.data?.code === 'billing_needs_check', `${lost.status}`);
  const made = (await creates())[0]?.docnum;
  const row = (await listed()).find((r) => r.target_id === key);
  check('H … listed as unknown', row?.state === 'unknown');

  await mode('ok');
  const again = await call(sale(key, 'לקוח H'));
  check('H … the same sale cannot be issued again while unknown', again.status === 409 && again.data?.code === 'billing_needs_check' && (await creates()).length === 0, `${again.status}`);

  const byMember = await resolve(row.id, 'not_created', {}, member);
  check('H … a member cannot settle it', byMember.status === 403, `${byMember.status}`);
  const dismiss = await resolve(row.id, 'dismiss');
  check('H … an unknown sale cannot just be removed', dismiss.status === 409, `${dismiss.status}`);
  const wrong = await resolve(row.id, 'created', { docnum: '999999' });
  check('H … a number the provider does not have is refused', wrong.status === 404, `${wrong.status} ${wrong.data?.error}`);
  const right = await resolve(row.id, 'created', { docnum: made });
  const inv = right.data?.invoice;
  check('H … recorded from the provider and the stored request', right.status === 200 && inv?.provider_docnum === made
    && inv?.idempotency_key === key && Number(inv?.total) === 177 && inv?.lines?.length === 2 && inv?.vehicle?.plate === '12-345-67',
    `${right.status} ${right.data?.error ?? JSON.stringify({ docnum: inv?.provider_docnum, total: inv?.total })}`);
  check('H … off the list, attempt done', !(await listed()).some((r) => r.target_id === key)
    && must(await admin.from('billing_attempts').select('state').eq('id', row.id).single()).state === 'done');
  const twice = await resolve(row.id, 'created', { docnum: made });
  check('H … cannot be recorded twice', twice.status === 409, `${twice.status}`);
  const replay = await call(sale(key, 'לקוח H'));
  check('H … the dialog pressed again gets that document', replay.status === 200 && replay.data?.reused === true && replay.data?.invoice?.provider_docnum === made);
}

// I. answer lost, nothing created (2026-11-30): checked, then issued again
{
  const key = crypto.randomUUID();
  await mode('html_nothing_created');
  await call(sale(key, 'לקוח I'));
  const row = (await listed()).find((r) => r.target_id === key);
  check('I nothing created: listed as unknown', row?.state === 'unknown' && (await creates()).length === 0);
  const ok = await resolve(row.id, 'not_created');
  const after = (await listed()).find((r) => r.target_id === key);
  check('I … checked: now failed, still listed', ok.status === 200 && after?.state === 'failed' && after?.resolved_by, `${ok.status} ${after?.state}`);
  await mode('ok');
  const yes = await call(sale(key, 'לקוח I'));
  check('I … issued again under the same key', yes.status === 200 && (await creates()).length === 1 && !(await listed()).some((r) => r.target_id === key));
}

// J. refused and given up: removed from the list, kept on record
{
  const key = crypto.randomUUID();
  await mode('refuse');
  await call(sale(key, 'לקוח J'));
  const row = (await listed()).find((r) => r.target_id === key);
  const gone = await resolve(row.id, 'dismiss');
  check('J dismissed: off the list', gone.status === 200 && !(await listed()).some((r) => r.target_id === key), `${gone.status}`);
  check('J … the attempt is kept', !!must(await admin.from('billing_attempts').select('dismissed_at').eq('id', row.id).single()).dismissed_at);
}

// K. an attempt that is not the sale's latest cannot be settled
{
  const key = crypto.randomUUID();
  await mode('refuse');
  await call(sale(key, 'לקוח K'));
  const first = (await listed()).find((r) => r.target_id === key);
  await call(sale(key, 'לקוח K'));
  const stale = await resolve(first.id, 'dismiss');
  check('K settling an earlier attempt is refused', stale.status === 409, `${stale.status}`);
}

// L. another garage's sales are not visible
{
  const other = createClient(API, ANON, { auth: { persistSession: false } });
  const email = `cs-other-${stamp}@test.local`;
  const u = must(await admin.auth.admin.createUser({ email, password: 'e2e-password-123', email_confirm: true })).user;
  const g = must(await admin.from('garages').insert({ name: 'E2E other' }).select().single());
  must(await admin.from('garage_members').insert({ garage_id: g.id, user_id: u.id, role: 'admin' }));
  must(await other.auth.signInWithPassword({ email, password: 'e2e-password-123' }));
  check('L another garage sees none of them', (await listed(other)).length === 0);
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
