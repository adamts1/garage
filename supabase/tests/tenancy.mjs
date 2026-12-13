#!/usr/bin/env node
/* Tenant isolation, proven against a real database.
 *
 *   npx supabase start && node supabase/tests/tenancy.mjs
 *
 * Runs in CI against the clean database the migrations job already builds. It
 * talks to PostgREST over HTTP with real user sessions rather than to Postgres
 * as a superuser, because that is the path the apps take and it is the only one
 * where both the GRANT and the policy are exercised. A psql test with `set role`
 * skips a class of failure entirely: a missing grant looks like a passing
 * isolation test right up until the app makes the same call and gets a 401.
 *
 * Today this asserts what 2b actually guarantees, which is narrow — the
 * membership map is private, and a session resolves to its own garage and no
 * other. It deliberately does NOT assert that garage A cannot read garage B's
 * tickets, because demo_all still permits exactly that and a test claiming
 * otherwise would fail. Phase 2c flips those policies and turns the pending
 * block at the bottom into the real gate.
 */

const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';

/* This file creates users, garages, tickets and photos, and deletes them again,
 * holding a service_role key that bypasses RLS entirely. Against the local
 * database that CI throws away, that is exactly right. Against a real project it
 * is a script that writes junk into a garage's data with the one key that no
 * policy can stop.
 *
 * SUPABASE_URL is read from the environment, and an environment is easy to
 * inherit by accident — one `source .env.production.local` in the same shell is
 * the whole distance between the two. So the target is checked rather than
 * trusted: local by default, anything else only when it is said out loud.
 */
const LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost|host\.docker\.internal)(:|$)/.test(API);
const PRODUCTION_PROJECT_REF = 'farpgkljbmlaeiocrore';

if (API.includes(PRODUCTION_PROJECT_REF)) {
  console.error(
    `\nRefusing to run: SUPABASE_URL points at PRODUCTION (${PRODUCTION_PROJECT_REF}).\n` +
      'This test writes to the database with a service_role key. There is no flag for this.\n',
  );
  process.exit(1);
}

if (!LOCAL && !process.argv.includes('--i-know-this-is-not-local')) {
  console.error(
    `\nRefusing to run: SUPABASE_URL is ${API}, which is not a local database.\n` +
      'This test writes rows and then deletes them. Against staging that is survivable\n' +
      'and still not what anybody meant; pass --i-know-this-is-not-local if it is.\n',
  );
  process.exit(1);
}
const ANON = process.env.SUPABASE_ANON_KEY
  ?? 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
  ?? 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '\x1b[32m  ok\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

const rest = (path, token, init = {}) =>
  fetch(`${API}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: ANON,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

const admin = (path, init = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: {
      apikey: SERVICE,
      Authorization: `Bearer ${SERVICE}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

/** Create a garage, a user, and the membership joining them. */
const makeTenant = async (garageName, email, role = 'admin') => {
  const password = `Test-${Math.abs(hash(email))}-pw`;

  const gRes = await admin('/rest/v1/garages', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ name: garageName }),
  });
  const garage = (await gRes.json())[0];
  if (!garage?.id) throw new Error(`could not create garage: ${JSON.stringify(garage)}`);

  const uRes = await admin('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  const user = await uRes.json();
  if (!user?.id) throw new Error(`could not create user: ${JSON.stringify(user)}`);

  await admin('/rest/v1/garage_members', {
    method: 'POST',
    body: JSON.stringify({ garage_id: garage.id, user_id: user.id, role }),
  });

  const sRes = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const session = await sRes.json();
  if (!session.access_token) throw new Error(`could not sign in: ${JSON.stringify(session)}`);

  return { garage, user, role, token: session.access_token };
};

// Deterministic per-email password; avoids a random that differs between the
// create and the sign-in if this is ever retried.
function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h;
}

/* ---------------------------------------------------------------- */

console.log('\nTenant isolation\n');

const stamp = process.env.GITHUB_RUN_ID ?? String(process.pid);
const a = await makeTenant('Garage A', `iso-a-${stamp}@garage.test`);
const b = await makeTenant('Garage B', `iso-b-${stamp}@garage.test`);

/* ---------- the membership map is not public ---------- */

const anonGarages = await rest('garages?select=id', ANON);
check(
  'anon cannot read garages',
  anonGarages.status === 401,
  `got ${anonGarages.status}`,
);

const anonMembers = await rest('garage_members?select=user_id', ANON);
check(
  'anon cannot read garage_members',
  anonMembers.status === 401,
  `got ${anonMembers.status}`,
);

/* ---------- a session sees its own garage, and only its own ---------- */

const aGarages = await (await rest('rpc/my_garages', a.token, { method: 'POST', body: '{}' })).json();
check(
  'my_garages returns exactly one garage for A',
  Array.isArray(aGarages) && aGarages.length === 1,
  `got ${JSON.stringify(aGarages)}`,
);
check(
  "my_garages returns A's garage, not B's",
  aGarages[0]?.garage_id === a.garage.id,
);

const aSeesGarages = await (await rest('garages?select=id,name', a.token)).json();
check(
  'A can read exactly one row from garages',
  Array.isArray(aSeesGarages) && aSeesGarages.length === 1,
  `got ${aSeesGarages.length ?? '?'} rows`,
);
check(
  "A cannot see B's garage row",
  !aSeesGarages.some?.((g) => g.id === b.garage.id),
);

const aSeesMembers = await (await rest('garage_members?select=user_id,garage_id', a.token)).json();
check(
  'A sees only their own membership row',
  Array.isArray(aSeesMembers) && aSeesMembers.length === 1 && aSeesMembers[0].user_id === a.user.id,
  `got ${JSON.stringify(aSeesMembers)}`,
);

/* ---------- the works catalog is per-garage ----------
 *
 * work_defs and work_def_items were created with tenant policies from the
 * start, so unlike tickets they can be asserted before the flip. These are the
 * first checks in this file that prove data isolation rather than just
 * membership privacy.
 */

const seedWork = async (tenant, code, name, labor) => {
  const res = await rest('work_defs', tenant.token, {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ garage_id: tenant.garage.id, code, name, labor }),
  });
  const body = await res.json();
  return Array.isArray(body) ? body[0] : body;
};

const aWork = await seedWork(a, 'AAA-01', 'A only', 111);
const bWork = await seedWork(b, 'AAA-01', 'B only', 222);

check(
  'two garages can hold the same work code',
  Boolean(aWork?.id && bWork?.id),
  `a=${aWork?.id ?? JSON.stringify(aWork)} b=${bWork?.id ?? JSON.stringify(bWork)}`,
);

const aSeesWorks = await (await rest('work_defs?select=code,name', a.token)).json();
check(
  "A's catalog contains A's work and not B's",
  Array.isArray(aSeesWorks) &&
    aSeesWorks.some((w) => w.name === 'A only') &&
    !aSeesWorks.some((w) => w.name === 'B only'),
  `got ${JSON.stringify(aSeesWorks)}`,
);

const bReadsAWork = await (await rest(`work_defs?id=eq.${aWork?.id}&select=id`, b.token)).json();
check(
  "B cannot read A's work by its id",
  Array.isArray(bReadsAWork) && bReadsAWork.length === 0,
  `got ${JSON.stringify(bReadsAWork)}`,
);

// WITH CHECK, not USING: the row would be invisible to B either way, but
// without WITH CHECK the insert itself would succeed and quietly land in A.
const forge = await rest('work_defs', b.token, {
  method: 'POST',
  body: JSON.stringify({ garage_id: a.garage.id, code: 'FORGED', name: 'forged', labor: 1 }),
});
check(
  "B cannot insert a work into A's garage",
  forge.status === 403 || forge.status === 401,
  `got ${forge.status}`,
);

/* ---------- a user with no membership resolves to nothing ---------- */

const orphanEmail = `iso-orphan-${stamp}@garage.test`;
const orphanPassword = `Test-${Math.abs(hash(orphanEmail))}-pw`;
await admin('/auth/v1/admin/users', {
  method: 'POST',
  body: JSON.stringify({ email: orphanEmail, password: orphanPassword, email_confirm: true }),
});
const orphanSession = await (
  await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: orphanEmail, password: orphanPassword }),
  })
).json();

const orphanGarages = await (
  await rest('rpc/my_garages', orphanSession.access_token, { method: 'POST', body: '{}' })
).json();
check(
  'a user with no membership gets zero garages',
  Array.isArray(orphanGarages) && orphanGarages.length === 0,
  `got ${JSON.stringify(orphanGarages)}`,
);
// This is the state AuthGate must refuse to render a board for. The app-side
// half of this rule is covered in packages/shared/src/auth.test.ts.

/* ---------- the gate ----------
 *
 * docs/PRODUCTION.md §5 requires an automated test proving garage A cannot read
 * garage B, running in CI permanently. This is it. These assertions were
 * written as comments through 2a and 2b and turned on with the flip; they must
 * never be commented out again.
 */

/* Through create_ticket, the only way a signed-in user can open one since
 * 20261101100000: a direct insert must carry the numbers the counter just
 * handed out. The row is read back so the checks below see what was stored. */
const makeTicket = async (tenant, title) => {
  const res = await rest('rpc/create_ticket', tenant.token, {
    method: 'POST',
    body: JSON.stringify({ t: { title, status: 'todo', customer_name: `${title} customer` } }),
  });
  const made = await res.json();
  const rows = made?.id
    ? await (await rest(`tickets?id=eq.${made.id}&select=id,key,garage_id`, tenant.token)).json()
    : [];
  return { status: res.status, row: rows?.[0] };
};

const aTicket = await makeTicket(a, 'A ticket');
check(
  'A can create a ticket without naming a garage',
  aTicket.status === 200 && Boolean(aTicket.row?.id),
  `got ${aTicket.status} ${JSON.stringify(aTicket.row).slice(0, 120)}`,
);
check(
  "the ticket landed in A's garage, from the column default",
  aTicket.row?.garage_id === a.garage.id,
  `got ${aTicket.row?.garage_id}`,
);

await makeTicket(b, 'B ticket');

const aTickets = await (await rest('tickets?select=key,garage_id', a.token)).json();
check(
  "A sees only A's tickets",
  Array.isArray(aTickets) && aTickets.every((t) => t.garage_id === a.garage.id),
  `${Array.isArray(aTickets) ? aTickets.length : '?'} rows, garages ${[...new Set((aTickets ?? []).map((t) => t.garage_id))].length}`,
);
check(
  "A cannot see B's ticket",
  Array.isArray(aTickets) && !aTickets.some((t) => t.garage_id === b.garage.id),
);

const bReadsA = await (await rest(`tickets?id=eq.${aTicket.row?.id}&select=id`, b.token)).json();
check(
  "B cannot read A's ticket by its id",
  Array.isArray(bReadsA) && bReadsA.length === 0,
  `got ${JSON.stringify(bReadsA)}`,
);

// The update reports success with zero rows affected rather than an error —
// PostgREST cannot update a row the policy hides. Asserting on the row's
// contents afterwards is what actually proves it.
await rest(`tickets?id=eq.${aTicket.row?.id}`, b.token, {
  method: 'PATCH',
  body: JSON.stringify({ title: 'B was here' }),
});
const stillMine = await (await rest(`tickets?id=eq.${aTicket.row?.id}&select=title`, a.token)).json();
check(
  "B cannot modify A's ticket",
  stillMine?.[0]?.title === 'A ticket',
  `title is now ${JSON.stringify(stillMine?.[0]?.title)}`,
);

await rest(`tickets?id=eq.${aTicket.row?.id}`, b.token, { method: 'DELETE' });
const stillThere = await (await rest(`tickets?id=eq.${aTicket.row?.id}&select=id`, a.token)).json();
check("B cannot delete A's ticket", stillThere?.length === 1);

/* Tickets are never deleted — not even by their own garage. 20261101090000. */
await rest(`tickets?id=eq.${aTicket.row?.id}`, a.token, { method: 'DELETE' });
const keptForGood = await (await rest(`tickets?id=eq.${aTicket.row?.id}&select=id`, a.token)).json();
check('A cannot delete its own ticket', keptForGood?.length === 1);

/* The number is the counter's, and only the counter's. 20261101100000. */
const madeUp = await rest('tickets', a.token, {
  method: 'POST',
  body: JSON.stringify({ key: `GAR-9${stamp}`, job: `W-9${stamp}`, title: 'made up', customer_name: 'x', status: 'todo' }),
});
check('a direct insert with a made-up number is refused', madeUp.status === 403, `got ${madeUp.status}`);

const renumber = await rest(`tickets?id=eq.${aTicket.row?.id}`, a.token, {
  method: 'PATCH',
  body: JSON.stringify({ key: `GAR-RENUM-${stamp}` }),
});
check('a ticket cannot be renumbered', renumber.status === 403, `got ${renumber.status}`);

const forgedTicket = await rest('tickets', b.token, {
  method: 'POST',
  body: JSON.stringify({ key: `ISO-FORGE-${stamp}`, title: 'forged', status: 'todo', garage_id: a.garage.id }),
});
check(
  "B cannot create a ticket inside A's garage",
  forgedTicket.status === 403 || forgedTicket.status === 401,
  `got ${forgedTicket.status}`,
);

/* ---------- ticket photos: a private bucket, per garage ----------
 *
 * Photos of customers' cars, number plates included. Before 2c the bucket was
 * public and its policies checked only the bucket name, so any leaked URL was a
 * permanent, unauthenticated grant.
 */

const storage = (path, token, init = {}) =>
  fetch(`${API}/storage/v1/${path}`, {
    ...init,
    headers: { apikey: ANON, Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });

const aPhotoPath = `${a.garage.id}/ISO-A-${stamp}/photo.txt`;
const upA = await storage(`object/ticket-photos/${aPhotoPath}`, a.token, {
  method: 'POST',
  headers: { 'Content-Type': 'text/plain' },
  body: 'pretend this is a car',
});
check('A can upload into its own garage folder', upA.status === 200, `got ${upA.status}`);

const forgedUpload = await storage(`object/ticket-photos/${a.garage.id}/forged/x.txt`, b.token, {
  method: 'POST',
  headers: { 'Content-Type': 'text/plain' },
  body: 'B writing into A',
});
check(
  "B cannot upload into A's garage folder",
  forgedUpload.status === 400 || forgedUpload.status === 403 || forgedUpload.status === 401,
  `got ${forgedUpload.status}`,
);

const signA = await storage(`object/sign/ticket-photos/${aPhotoPath}`, a.token, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ expiresIn: 60 }),
});
check('A can sign a URL for its own photo', signA.status === 200, `got ${signA.status}`);

const signB = await storage(`object/sign/ticket-photos/${aPhotoPath}`, b.token, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ expiresIn: 60 }),
});
check(
  "B cannot sign a URL for A's photo",
  signB.status !== 200,
  `got ${signB.status}`,
);

// The whole point of a private bucket: the unsigned path is not a URL any more.
const unsigned = await fetch(`${API}/storage/v1/object/public/ticket-photos/${aPhotoPath}`);
check(
  'the public URL for a photo no longer resolves',
  unsigned.status !== 200,
  `got ${unsigned.status}`,
);

const anonSign = await storage(`object/sign/ticket-photos/${aPhotoPath}`, ANON, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ expiresIn: 60 }),
});
check('anon cannot sign a URL for any photo', anonSign.status !== 200, `got ${anonSign.status}`);

/* Photos uploaded before 2c have no garage prefix — their paths start with the
 * ticket key. Those objects cannot be renamed from SQL (moving a stored object
 * is a storage API call), so the policy authorises them through the
 * ticket_photos row instead. Staging and production both hold such photos, and
 * if this arm is wrong they become permanently unreadable to their owner while
 * every new upload keeps working — a failure that would look like corruption
 * rather than a policy bug.
 *
 * Placed with service_role, because the INSERT policy rightly refuses to create
 * an unprefixed object now. */
const legacyPath = `GAR-LEGACY-${stamp}/old-photo.txt`;
await fetch(`${API}/storage/v1/object/ticket-photos/${legacyPath}`, {
  method: 'POST',
  headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'text/plain' },
  body: 'uploaded before 2c',
});
// Checked, not fired and forgotten: this insert failed silently once, and the
// assertion below then failed for a reason that had nothing to do with the
// policy it was testing.
const legacyRow = await admin('/rest/v1/ticket_photos', {
  method: 'POST',
  headers: { Prefer: 'return=representation' },
  body: JSON.stringify({ ticket_id: aTicket.row?.id, path: legacyPath }),
});
check(
  'setup: a pre-2c photo row can be created by service_role',
  legacyRow.status === 201,
  `got ${legacyRow.status} ${(await legacyRow.clone().text()).slice(0, 140)}`,
);

const signLegacyA = await storage(`object/sign/ticket-photos/${legacyPath}`, a.token, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ expiresIn: 60 }),
});
check(
  'A can still sign a pre-2c photo of its own (no garage prefix)',
  signLegacyA.status === 200,
  `got ${signLegacyA.status}`,
);

const signLegacyB = await storage(`object/sign/ticket-photos/${legacyPath}`, b.token, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ expiresIn: 60 }),
});
check(
  "B cannot sign A's pre-2c photo",
  signLegacyB.status !== 200,
  `got ${signLegacyB.status}`,
);

/* ---------- and the anon key, which is public ---------- */
for (const table of ['tickets', 'customers', 'items', 'works', 'work_items', 'vehicles', 'ticket_photos', 'suppliers', 'supplier_expenses', 'appointments', 'appraisers', 'appraiser_shares']) {
  const res = await rest(`${table}?select=id&limit=1`, ANON);
  const body = res.status === 200 ? await res.json() : null;
  check(
    `anon reads nothing from ${table}`,
    res.status === 401 || res.status === 403 || (Array.isArray(body) && body.length === 0),
    `got ${res.status}${body ? ` with ${body.length} rows` : ''}`,
  );
}

/* ============================================================
 *  Phase 3 — data integrity. These share the isolation harness because they
 *  need the same thing: real sessions over PostgREST, two tenants, a clean DB.
 * ============================================================ */

const rpc = (name, token, body) =>
  rest(`rpc/${name}`, token, { method: 'POST', body: JSON.stringify(body) });

/* 3.4 — concurrent create_ticket calls get distinct, consecutive keys. Ten at
 * once through the same counter row; a client-side max+1 would have collided. */
const raceResults = await Promise.all(
  Array.from({ length: 10 }, (_, i) =>
    rpc('create_ticket', a.token, { t: { title: `race-${i}`, status: 'todo', customer_name: `race-${i}` } }).then((r) => r.json()),
  ),
);
const raceKeys = raceResults.map((r) => r.key).filter(Boolean);
check(
  '10 concurrent create_ticket calls get 10 unique keys',
  new Set(raceKeys).size === 10,
  `got ${raceKeys.length} keys, ${new Set(raceKeys).size} unique`,
);

/* create_ticket assigns the garage from the session, not the payload: a forged
 * garage_id in the body must be ignored, not honoured. */
const forgedCreate = await (await rpc('create_ticket', b.token, {
  t: { title: 'forge', status: 'todo', garage_id: a.garage.id, customer_name: 'forge' },
})).json();
const forgedId = forgedCreate.id;
const forgedSeenByA = await (await rest(`tickets?id=eq.${forgedId}&select=id`, a.token)).json();
check(
  "create_ticket ignores a forged garage_id — B's ticket is not in A's garage",
  Array.isArray(forgedSeenByA) && forgedSeenByA.length === 0,
  `got ${JSON.stringify(forgedSeenByA)}`,
);

/* 3.5 — a create that fails partway rolls back completely. A work with a
 * non-numeric labor aborts the cast; no ticket may survive. */
const beforeCount = (await (await rest('tickets?select=id', a.token)).json()).length;
await rpc('create_ticket', a.token, {
  t: { title: 'should roll back', status: 'todo', customer_name: 'rollback' },
  works: [{ uid: 'ok', name: 'ok', labor: 1 }, { uid: 'bad', name: 'bad', labor: 'not-a-number' }],
});
const afterCount = (await (await rest('tickets?select=id', a.token)).json()).length;
check('a failed create_ticket leaves no orphan ticket', beforeCount === afterCount, `${beforeCount} → ${afterCount}`);

/* 3.6 — customers are identified by their row, then by ת״ז. Never by name, and
 * (since 20260806000000) never by phone. */
await rpc('create_ticket', a.token, { t: { title: 't1', customer_name: 'שם זהה', id_number: 'IDA-1' } });
await rpc('create_ticket', a.token, { t: { title: 't2', customer_name: 'שם זהה', id_number: 'IDA-2' } });
const sameName = await (await rest(`customers?name=eq.${encodeURIComponent('שם זהה')}&select=id`, a.token)).json();
check(
  'same name, different ת״ז stays two customers (no name merge)',
  Array.isArray(sameName) && sameName.length === 2,
  `got ${Array.isArray(sameName) ? sameName.length : '?'}`,
);

await rpc('create_ticket', a.token, { t: { title: 't3', customer_name: 'שם זהה', id_number: 'IDA-1' } });
const reused = await (await rest('customers?id_number=eq.IDA-1&select=id', a.token)).json();
check('the same ת״ז reuses one customer', Array.isArray(reused) && reused.length === 1, `got ${reused.length}`);

/* A duplicate ת״ז cannot be inserted directly either — the partial unique index,
 * not just the RPC's politeness, is what guarantees it. */
const dupIns = await rest('customers', a.token, {
  method: 'POST',
  body: JSON.stringify({ name: 'dup', id_number: 'IDA-1' }),
});
check('a duplicate ת״ז insert is rejected by the unique index', dupIns.status >= 400, `got ${dupIns.status}`);

/* The phone is NOT an identity, and this is the assertion that says so.
 *
 * It asserted the opposite until 20260806000000: three tickets on one number
 * had to end up as one customer. That is the rule a household breaks. A couple
 * shares a line, a company answers for a fleet, a parent gives their number for
 * a student's car — and while the RPC resolved by phone, the second person's
 * ticket was attached to the first and no record could be opened for them.
 *
 * So three tickets typed with one number under three names are three
 * customers. Merging them is not the database's call to make: the intake forms
 * name the holder and offer to attach the ticket to them, and taking that offer
 * arrives here as customer_id — which is the case asserted below.
 *
 * Name AND phone together are another matter (20261105090000): that is one
 * customer, however either is typed, and is asserted right after. */
const sharers = ['טלפון זהה א', 'טלפון זהה ב', 'טלפון זהה ג'];
for (const [i, phone] of ['050-123-4567', '050 1234567', '0501234567'].entries()) {
  await rpc('create_ticket', a.token, { t: { title: 'phone', customer_name: sharers[i], phone } });
}
const byPhone = await (await rest(
  `customers?name=like.${encodeURIComponent('טלפון זהה *')}&select=id`, a.token,
)).json();
check(
  'one number does not merge three customers — a phone is not an identity',
  Array.isArray(byPhone) && byPhone.length === 3,
  `got ${Array.isArray(byPhone) ? byPhone.length : '?'}`,
);

for (const [name, phone] of [['שם וטלפון', '052-765-4321'], ['  שם   וטלפון ', '0527654321']]) {
  await rpc('create_ticket', a.token, { t: { title: 'name+phone', customer_name: name, phone } });
}
const twins = await (await rest(
  `customers?phone=in.(${encodeURIComponent('052-765-4321')},0527654321)&select=id`, a.token,
)).json();
check(
  'one name on one number is one customer, however either is typed',
  Array.isArray(twins) && twins.length === 1,
  `got ${Array.isArray(twins) ? twins.length : '?'}`,
);

const twinIns = await rest('customers', a.token, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
  body: JSON.stringify({ name: 'שם וטלפון', phone: '0527654321', id_number: 'IDA-TWIN' }),
});
check('a second customer with the same name and phone is refused, even with its own ת״ז', twinIns.status === 409, `got ${twinIns.status}`);

/* And the other half of that: a ticket carrying a ת״ז somebody already holds
 * still resolves to them, however the phone reads. The ת״ז is unique per garage,
 * so a match is the person rather than a coincidence. */
await rpc('create_ticket', a.token, {
  t: { title: 'id-wins', customer_name: 'שם אחר לגמרי', id_number: 'IDA-1', phone: '0509999999' },
});
const idHolder = await (await rest('customers?id_number=eq.IDA-1&select=id', a.token)).json();
check(
  'a ת״ז already on file resolves the ticket to its holder',
  Array.isArray(idHolder) && idHolder.length === 1,
  `got ${Array.isArray(idHolder) ? idHolder.length : '?'}`,
);

/* Every ticket belongs to a customer (20261101090000). A name with neither ת״ז
 * nor phone used to open no record at all; it now opens one, because a ticket
 * that belongs to nobody is what the rule forbids. A ticket with no name at all
 * is refused, and takes no number. */
const NAMELESS = 'בלי מזהה';
const nameOnly = await (await rpc('create_ticket', a.token, {
  t: { title: 'anon', customer_name: NAMELESS },
})).json();
const nameOnlyRow = await (await rest(`tickets?id=eq.${nameOnly?.id}&select=customer_id`, a.token)).json();
check(
  'a ticket with only a customer name is still attached to a customer',
  Boolean(nameOnlyRow?.[0]?.customer_id),
  `got ${JSON.stringify(nameOnlyRow)}`,
);
const noName = await rpc('create_ticket', a.token, { t: { title: 'nobody' } });
check('a ticket with no customer is refused', noName.status >= 400, `got ${noName.status}`);

/* An explicitly picked customer wins over derivation — this is what the intake
 * form's search box now sends. The case that matters is a customer with no
 * phone on file: picking them and typing a number must reuse the record, not
 * open a second copy of the person just selected. */
const phoneless = await (await rest('customers', a.token, {
  method: 'POST',
  headers: { Prefer: 'return=representation' },
  body: JSON.stringify({ name: 'ותיק בלי טלפון' }),
})).json();
const phonelessId = phoneless[0]?.id;

await rpc('create_ticket', a.token, {
  t: { title: 'picked', customer_id: phonelessId, customer_name: 'ותיק בלי טלפון', phone: '0509999999' },
});
const stillOne = await (await rest(
  `customers?name=eq.${encodeURIComponent('ותיק בלי טלפון')}&select=id,phone`, a.token,
)).json();
check(
  'picking a phoneless customer reuses the record instead of duplicating it',
  Array.isArray(stillOne) && stillOne.length === 1 && stillOne[0].id === phonelessId,
  `got ${JSON.stringify(stillOne)}`,
);
check(
  "the picked customer's empty phone is filled from the ticket",
  stillOne[0]?.phone === '0509999999',
  `got ${stillOne[0]?.phone}`,
);

/* The id is checked, not trusted. create_ticket is SECURITY DEFINER, so RLS
 * does not filter that lookup — B naming A's customer must fall through to
 * normal resolution, never hang a ticket on another garage's person. */
const forgedPick = await (await rpc('create_ticket', b.token, {
  t: { title: 'forged pick', customer_id: phonelessId, customer_name: 'גנוב', phone: '0508888888' },
})).json();
const forgedPickTicket = await (await rest(
  `tickets?id=eq.${forgedPick.id}&select=customer_id`, b.token,
)).json();
check(
  "create_ticket ignores a customer_id from another garage",
  Array.isArray(forgedPickTicket) && forgedPickTicket[0]?.customer_id !== phonelessId,
  `got ${JSON.stringify(forgedPickTicket)}`,
);

/* The board is four columns, and the database agrees. A status the UI cannot
 * render is a ticket that vanishes off the board with nowhere to sit — which is
 * what `diag` and `qa` did for as long as they were allowed. COLUMNS in
 * packages/shared/src/types.ts must list exactly these four. */
for (const st of ['todo', 'appr', 'done', 'paid']) {
  const r = await (await rpc('create_ticket', a.token, {
    t: { title: `status-${st}`, status: st, customer_name: `status-${st}` },
  })).json();
  check(`create_ticket accepts the board status "${st}"`, Boolean(r?.key), JSON.stringify(r));
}
for (const st of ['prog', 'parts', 'diag', 'qa']) {
  const res = await rest('tickets', a.token, {
    method: 'POST',
    body: JSON.stringify({ key: `GAR-BAD-${st}`, job: `W-BAD-${st}`, title: 'x', status: st }),
  });
  check(`a retired status "${st}" is rejected by the check constraint`, res.status >= 400, `got ${res.status}`);
}

/* Two people on one line, one of them with a ת״ז. This asserted the reverse
 * until 20260806000000: the phone was the identifier, so a ticket carrying an
 * unknown ת״ז on a number already on file had to resolve to the number's holder
 * — the second person was called an impostor and could not be opened.
 *
 * They are not an impostor. They are the other half of a couple, or the second
 * driver on a company line. A ת״ז nobody holds is somebody new, and a shared
 * number is no reason to refuse them a record of their own. */
const SHARED = '0523334455';
await rpc('create_ticket', a.token, { t: { title: 'p1', customer_name: 'בעל הטלפון', phone: SHARED } });
await rpc('create_ticket', a.token, {
  t: { title: 'p2', customer_name: 'בת הזוג', phone: SHARED, id_number: 'UNKNOWN-ID' },
});
const holders = await (await rest(
  `customers?phone=eq.${SHARED}&select=id,name`, a.token,
)).json();
check(
  'two people who answer one number get one record each',
  Array.isArray(holders) && holders.length === 2,
  `got ${JSON.stringify(holders)}`,
);

/* A mistyped ת״ז must not cost the garage the ticket. The fill collided with
 * the partial unique index on (garage_id, id_number) and raised, and because
 * the RPC is one transaction the ticket, its works and its parts went with it. */
const clash = await (await rpc('create_ticket', a.token, {
  t: { title: 'clashing ת״ז', customer_name: 'בעל הטלפון', phone: SHARED, id_number: 'IDA-1' },
})).json();
check(
  'a ת״ז already held by somebody else does not abort the ticket',
  Boolean(clash?.key),
  `got ${JSON.stringify(clash)}`,
);
const idaOwners = await (await rest('customers?id_number=eq.IDA-1&select=id', a.token)).json();
check(
  'and it is not stolen from the customer who holds it',
  Array.isArray(idaOwners) && idaOwners.length === 1,
  `got ${JSON.stringify(idaOwners)}`,
);

/* ============================================================
 *  Roles — who may change what a customer is charged.
 *
 *  A member does the job: adds works, removes them, edits their parts, writes
 *  down what was done. Only an admin renames or reprices a work already on the
 *  ticket. The check cannot live in a policy, because save_ticket_works wipes
 *  and re-inserts every row — an edit and an insert are the same INSERT — so it
 *  compares against a snapshot taken before the delete, and that is what these
 *  exercise.
 * ============================================================ */

// A second user inside garage A, this one a plain member.
const memberEmail = `iso-m-${stamp}@garage.test`;
const memberPassword = `Test-${Math.abs(hash(memberEmail))}-pw`;
const memberUser = await (await admin('/auth/v1/admin/users', {
  method: 'POST',
  body: JSON.stringify({ email: memberEmail, password: memberPassword, email_confirm: true }),
})).json();
await admin('/rest/v1/garage_members', {
  method: 'POST',
  body: JSON.stringify({ garage_id: a.garage.id, user_id: memberUser.id, role: 'member' }),
});
const memberToken = (await (await fetch(`${API}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { apikey: ANON, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: memberEmail, password: memberPassword }),
})).json()).access_token;

check('a member can sign in to the same garage', Boolean(memberToken), memberToken ? 'ok' : 'no token');

/* my_garages is how both apps learn the role, so it has to carry it. */
const adminGarages = await (await rpc('my_garages', a.token, {})).json();
const memberGarages = await (await rpc('my_garages', memberToken, {})).json();
check(
  'my_garages reports the role — admin',
  Array.isArray(adminGarages) && adminGarages[0]?.role === 'admin',
  JSON.stringify(adminGarages),
);
check(
  'my_garages reports the role — member',
  Array.isArray(memberGarages) && memberGarages[0]?.role === 'member',
  JSON.stringify(memberGarages),
);

const priced = await (await rpc('create_ticket', a.token, {
  t: { title: 'priced', customer_name: 'לקוח', phone: '0521234567', plate: '10-000-01' },
  works: [{ uid: 'w1', code: 'BR1', name: 'החלפת רפידות', labor: 400, items: [] }],
})).json();

const saveWorks = (token, works) =>
  rpc('save_ticket_works', token, { p_ticket_id: priced.id, works });

const worksOf = async (token) =>
  (await (await rest(`works?ticket_id=eq.${priced.id}&select=uid,name,labor,notes`, token)).json());

// The two the rule is actually about.
const memberReprice = await saveWorks(memberToken, [
  { uid: 'w1', code: 'BR1', name: 'החלפת רפידות', labor: 900, items: [] },
]);
check('a member cannot change the price of a work already on a ticket', memberReprice.status >= 400,
  `got ${memberReprice.status}`);

const memberRename = await saveWorks(memberToken, [
  { uid: 'w1', code: 'BR1', name: 'שם אחר לגמרי', labor: 400, items: [] },
]);
check('a member cannot change the name of a work already on a ticket', memberRename.status >= 400,
  `got ${memberRename.status}`);

check(
  'and the rejected save left the work exactly as it was',
  (await worksOf(a.token)).some((w) => w.uid === 'w1' && Number(w.labor) === 400),
  JSON.stringify(await worksOf(a.token)),
);

// Everything a member must still be able to do.
const memberAdds = await saveWorks(memberToken, [
  { uid: 'w1', code: 'BR1', name: 'החלפת רפידות', labor: 400, notes: 'הוחלפו גם הדיסקים', items: [] },
  { uid: 'w2', code: 'OIL', name: 'החלפת שמן', labor: 250, items: [] },
]);
check('a member can add a work and annotate one', memberAdds.status < 400, `got ${memberAdds.status}`);
check(
  'the note is stored against the work on the ticket',
  (await worksOf(a.token)).some((w) => w.uid === 'w1' && w.notes === 'הוחלפו גם הדיסקים'),
  JSON.stringify(await worksOf(a.token)),
);

const memberRemoves = await saveWorks(memberToken, [
  { uid: 'w1', code: 'BR1', name: 'החלפת רפידות', labor: 400, notes: 'הוחלפו גם הדיסקים', items: [] },
]);
check('a member can remove a work', memberRemoves.status < 400, `got ${memberRemoves.status}`);

// And the thing an admin is for.
const adminReprice = await saveWorks(a.token, [
  { uid: 'w1', code: 'BR1', name: 'החלפת רפידות', labor: 900, items: [] },
]);
check('an admin can reprice', adminReprice.status < 400, `got ${adminReprice.status}`);
check(
  'and the new price is what is stored',
  (await worksOf(a.token)).some((w) => w.uid === 'w1' && Number(w.labor) === 900),
  JSON.stringify(await worksOf(a.token)),
);

/* The staff list is an admin's too. A worker's code is what every ticket stores
 * in `assignee`, so deleting one is not a cosmetic act — but reading has to stay
 * open to everybody, because the board draws a mechanic's chip on every card. */
const workerRead = await rest('garage_workers?select=id', memberToken);
check('a member can read the staff list', workerRead.status < 400, `got ${workerRead.status}`);

const memberAddsWorker = await rest('garage_workers', memberToken, {
  method: 'POST',
  body: JSON.stringify({ code: 'zz', name: 'לא אמור להיווצר', initials: 'לא', color: '#000000' }),
});
check('a member cannot add a worker', memberAddsWorker.status >= 400, `got ${memberAddsWorker.status}`);

const adminAddsWorker = await rest('garage_workers', a.token, {
  method: 'POST',
  headers: { Prefer: 'return=representation' },
  body: JSON.stringify({ code: 'mx', name: 'מכונאי', initials: 'מכ', color: '#1d2d44' }),
});
check('an admin can add a worker', adminAddsWorker.status < 400, `got ${adminAddsWorker.status}`);
const workerId = (await adminAddsWorker.json())[0]?.id;

const memberEditsWorker = await rest(`garage_workers?id=eq.${workerId}`, memberToken, {
  method: 'PATCH',
  body: JSON.stringify({ name: 'שם אחר' }),
});
const afterEdit = await (await rest(`garage_workers?id=eq.${workerId}&select=name`, a.token)).json();
check(
  'a member cannot rename a worker',
  afterEdit[0]?.name === 'מכונאי',
  `patch got ${memberEditsWorker.status}, name is ${afterEdit[0]?.name}`,
);

const memberDeletesWorker = await rest(`garage_workers?id=eq.${workerId}`, memberToken, {
  method: 'DELETE',
});
const afterDelete = await (await rest(`garage_workers?id=eq.${workerId}&select=id`, a.token)).json();
check(
  'a member cannot delete a worker out from under the tickets that name it',
  Array.isArray(afterDelete) && afterDelete.length === 1,
  `delete got ${memberDeletesWorker.status}, ${afterDelete.length} rows left`,
);

/* ---------- staff are users ----------
 *
 * garage_staff() joins three places a client cannot reach on its own: the
 * membership role, and the account's email. It is SECURITY DEFINER, so what
 * keeps it honest is that it takes no arguments — the garage comes from
 * current_garage_id() — and returns nothing to a non-admin.
 *
 * The manage-staff function itself is only exercised when the local edge
 * runtime is up (`supabase functions serve`). CI does not start it, so those
 * checks are skipped there rather than failing; what CANNOT be skipped is the
 * database half below, which is where the isolation actually lives. */

const staffAsAdmin = await (await rpc('garage_staff', a.token, {})).json();
check(
  'garage_staff returns the garage to an admin, with the email and the role',
  Array.isArray(staffAsAdmin) && staffAsAdmin.every((s) => 'email' in s && 'role' in s),
  JSON.stringify(staffAsAdmin).slice(0, 160),
);

const staffAsMember = await (await rpc('garage_staff', memberToken, {})).json();
check(
  'garage_staff tells a member nothing — not even their own row',
  Array.isArray(staffAsMember) && staffAsMember.length === 0,
  JSON.stringify(staffAsMember),
);

/* Everyone who can sign in has a row on the staff screen. Without the backfill
 * the screen is empty for exactly the people the onboarding script created,
 * which is every garage. */
const backfilled = staffAsAdmin.find((s) => s.user_id === a.user.id);
check(
  'the migration gave every existing member a worker row',
  Boolean(backfilled?.email),
  JSON.stringify(backfilled),
);

/* Retiring somebody removes the garage, not the account: current_garage_id()
 * requires an active row, so they sign in and land on the no-garage screen.
 * This is the one behaviour that makes "no longer works here" mean something. */
const memberWorker = (await (await admin(
  `/rest/v1/garage_workers?garage_id=eq.${a.garage.id}&user_id=eq.${memberUser.id}&select=id`,
)).json())[0];
await admin(`/rest/v1/garage_workers?id=eq.${memberWorker.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ active: false }),
});

const retiredGarages = await (await rpc('my_garages', memberToken, {})).json();
check(
  'a retired person resolves to no garage at all',
  Array.isArray(retiredGarages) && retiredGarages.length === 0,
  JSON.stringify(retiredGarages),
);
const retiredTickets = await (await rest('tickets?select=key', memberToken)).json();
check(
  'and therefore sees none of the garage\'s data',
  Array.isArray(retiredTickets) && retiredTickets.length === 0,
  `got ${Array.isArray(retiredTickets) ? retiredTickets.length : JSON.stringify(retiredTickets)} tickets`,
);

// Put them back, or every check after this one is testing a retired user.
await admin(`/rest/v1/garage_workers?id=eq.${memberWorker.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ active: true }),
});
const restored = await (await rpc('my_garages', memberToken, {})).json();
check('reactivating gives the garage back', restored.length === 1, JSON.stringify(restored));

/* ---------- manage-staff, when it is being served ---------- */
const fn = (token, body) =>
  fetch(`${API}/functions/v1/manage-staff`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const fnUp = await fn(a.token, { action: 'ping' }).then((r) => r.status !== 503).catch(() => false);
if (!fnUp) {
  console.log('  \x1b[33mskip\x1b[0m  manage-staff checks — no edge runtime (run: supabase functions serve)');
} else {
  const memberCreates = await fn(memberToken, {
    action: 'create', email: `nope-${stamp}@garage.test`, password: 'password123', name: 'לא', role: 'member',
  });
  check('a member cannot create a person', memberCreates.status === 403, `got ${memberCreates.status}`);

  const newEmail = `hired-${stamp}@garage.test`;
  const hired = await fn(a.token, {
    action: 'create', email: newEmail, password: 'password123', name: 'עובד חדש', role: 'member',
    initials: 'עח', color: '#4f7a5b',
  });
  check('an admin can create a person', hired.status < 400, `got ${hired.status} ${await hired.clone().text()}`);

  const hiredBody = await hired.json().catch(() => ({}));
  const hiredUser = (await (await admin('/auth/v1/admin/users')).json()).users
    ?.find((u) => u.email === newEmail);
  const hiredMember = (await (await admin(
    `/rest/v1/garage_members?garage_id=eq.${a.garage.id}&user_id=eq.${hiredUser?.id}&select=role`,
  )).json())[0];
  check(
    'creating a person makes the account, the membership and the worker together',
    Boolean(hiredUser) && hiredMember?.role === 'member' && Boolean(hiredBody.worker?.id),
    `user ${Boolean(hiredUser)}, member ${hiredMember?.role}, worker ${hiredBody.worker?.id}`,
  );

  /* The garage comes from the caller. A garage_id in the body is a claim. */
  const forged = await fn(a.token, {
    action: 'create', email: `forge-${stamp}@garage.test`, password: 'password123',
    name: 'מזויף', role: 'member', garage_id: b.garage.id,
  });
  const forgedUser = (await (await admin('/auth/v1/admin/users')).json()).users
    ?.find((u) => u.email === `forge-${stamp}@garage.test`);
  const inB = await (await admin(
    `/rest/v1/garage_members?garage_id=eq.${b.garage.id}&user_id=eq.${forgedUser?.id}&select=user_id`,
  )).json();
  check(
    'a forged garage_id in the body is ignored',
    forged.status < 400 && Array.isArray(inB) && inB.length === 0,
    `create got ${forged.status}, landed in B: ${JSON.stringify(inB)}`,
  );

  /* Nobody changes their own role — not even out of a garage that has other
     admins to spare. This used to be allowed once a second admin existed, and
     the second admin is not the point: the staff screen is admin-only, so the
     moment the write lands the person who made it has no screen left to undo it
     with. It is somebody else's to do. */
  const stepDown = await fn(a.token, { action: 'set_role', user_id: a.user.id, role: 'member' });
  check('the only admin cannot step down', stepDown.status === 403, `got ${stepDown.status}`);

  const promote = await fn(a.token, { action: 'set_role', user_id: memberUser.id, role: 'admin' });
  check('an admin can promote somebody', promote.status < 400, `got ${promote.status}`);

  const stillNo = await fn(a.token, { action: 'set_role', user_id: a.user.id, role: 'member' });
  check('nor once there is a second admin', stillNo.status === 403, `got ${stillNo.status}`);

  const stillAdmin = (await (await admin(
    `/rest/v1/garage_members?garage_id=eq.${a.garage.id}&user_id=eq.${a.user.id}&select=role`,
  )).json())[0]?.role;
  check('and the refused demotion changed nothing', stillAdmin === 'admin', `role is ${stillAdmin}`);

  /* The other direction still works: demoting is a thing admins do to each
     other. This is the path the last-admin count guards, and it must not
     misfire now that there are two. */
  const demoteOther = await fn(a.token, { action: 'set_role', user_id: memberUser.id, role: 'member' });
  check('an admin can demote another admin', demoteOther.status < 400, `got ${demoteOther.status}`);

  // Back to how the rest of the file expects to find them.
  await admin(`/rest/v1/garage_members?garage_id=eq.${a.garage.id}&user_id=eq.${a.user.id}`, {
    method: 'PATCH', body: JSON.stringify({ role: 'admin' }),
  });
  await admin(`/rest/v1/garage_members?garage_id=eq.${a.garage.id}&user_id=eq.${memberUser.id}`, {
    method: 'PATCH', body: JSON.stringify({ role: 'member' }),
  });
}

/* The role is not a client-side flag: a member cannot promote themselves. */
const selfPromote = await rest(`garage_members?user_id=eq.${memberUser.id}`, memberToken, {
  method: 'PATCH',
  body: JSON.stringify({ role: 'admin' }),
});
const stillMember = (await (await rpc('my_garages', memberToken, {})).json())[0]?.role;
check(
  'a member cannot promote themselves to admin',
  stillMember === 'member',
  `patch got ${selfPromote.status}, role is now ${stillMember}`,
);

/* ============================================================
 *  Phase 4a — invoices are stored, tenant-scoped, and client-unforgeable.
 *  A tax document may be READ by its garage and by nobody else, and may be
 *  WRITTEN by no client at all — only the service_role Edge Function issues one.
 * ============================================================ */

// Seed one invoice for A, as the Edge Function would (service_role, explicit
// garage_id since there is no session default under service_role).
const invSeedRes = await admin('/rest/v1/invoices', {
  method: 'POST',
  headers: { Prefer: 'return=representation' },
  body: JSON.stringify({
    garage_id: a.garage.id,
    doc_type: 'invoice_receipt',
    provider: 'icount',
    provider_docnum: `TST-${stamp}`,
    subtotal: 100, vat_rate: 0.18, vat: 18, total: 118,
    status: 'issued',
  }),
});
const invSeed = (await invSeedRes.json())[0];
check('service_role can store an invoice for a garage', invSeedRes.status === 201 && Boolean(invSeed?.id), `got ${invSeedRes.status}`);

const aSeesInv = await (await rest(`invoices?provider_docnum=eq.TST-${stamp}&select=id`, a.token)).json();
check('A reads its own invoice', Array.isArray(aSeesInv) && aSeesInv.length === 1, `got ${Array.isArray(aSeesInv) ? aSeesInv.length : '?'}`);

const bSeesInv = await (await rest(`invoices?provider_docnum=eq.TST-${stamp}&select=id`, b.token)).json();
check("B cannot read A's invoice", Array.isArray(bSeesInv) && bSeesInv.length === 0, `got ${JSON.stringify(bSeesInv)}`);

// A client must not be able to fabricate a tax document.
const forgeInv = await rest('invoices', a.token, {
  method: 'POST',
  body: JSON.stringify({ garage_id: a.garage.id, doc_type: 'invoice_receipt', provider_docnum: `FORGE-${stamp}`, subtotal: 1, vat_rate: 0.18, vat: 0, total: 1 }),
});
check('authenticated cannot INSERT an invoice (no grant)', forgeInv.status >= 400, `got ${forgeInv.status}`);

// Nor edit or delete an issued one.
const editInv = await rest(`invoices?id=eq.${invSeed?.id}`, a.token, { method: 'PATCH', body: JSON.stringify({ total: 1 }) });
check('authenticated cannot UPDATE an invoice', editInv.status >= 400 || (Array.isArray(await editInv.json().catch(() => [])) === false), `got ${editInv.status}`);

const delInv = await rest(`invoices?id=eq.${invSeed?.id}`, a.token, { method: 'DELETE' });
const stillThereInv = await (await rest(`invoices?id=eq.${invSeed?.id}&select=id`, a.token)).json();
check('authenticated cannot DELETE an invoice', Array.isArray(stillThereInv) && stillThereInv.length === 1, `delete got ${delInv.status}`);

/* Billing attempts (20261109090000): the lock issue-invoice takes before it
 * calls the provider. Readable by the garage, so the app can say why a bill is
 * locked; writable by no client, or one could free a target a person has not
 * checked yet — or lock another's. */
const attemptTarget = crypto.randomUUID();
const attemptSeed = await admin('/rest/v1/billing_attempts', {
  method: 'POST',
  headers: { Prefer: 'return=representation' },
  body: JSON.stringify({ garage_id: a.garage.id, action: 'collect', target_id: attemptTarget, state: 'unknown' }),
});
const attemptRow = (await attemptSeed.json())[0];
check('service_role can record a billing attempt', attemptSeed.status === 201 && Boolean(attemptRow?.id), `got ${attemptSeed.status}`);

const aSeesAttempt = await (await rest(`billing_attempts?target_id=eq.${attemptTarget}&select=id`, a.token)).json();
check('A reads its own billing attempt', Array.isArray(aSeesAttempt) && aSeesAttempt.length === 1, `got ${JSON.stringify(aSeesAttempt)}`);
const bSeesAttempt = await (await rest(`billing_attempts?target_id=eq.${attemptTarget}&select=id`, b.token)).json();
check("B cannot read A's billing attempt", Array.isArray(bSeesAttempt) && bSeesAttempt.length === 0, `got ${JSON.stringify(bSeesAttempt)}`);

const forgeAttempt = await rest('billing_attempts', a.token, {
  method: 'POST',
  body: JSON.stringify({ garage_id: a.garage.id, action: 'collect', target_id: crypto.randomUUID() }),
});
check('authenticated cannot INSERT a billing attempt', forgeAttempt.status >= 400, `got ${forgeAttempt.status}`);
await rest(`billing_attempts?id=eq.${attemptRow?.id}`, a.token, { method: 'PATCH', body: JSON.stringify({ state: 'failed' }) });
const attemptAfter = await (await admin(`/rest/v1/billing_attempts?id=eq.${attemptRow?.id}&select=state`)).json();
check('authenticated cannot free a locked billing attempt', attemptAfter?.[0]?.state === 'unknown', `got ${JSON.stringify(attemptAfter)}`);

const secondOpen = await admin('/rest/v1/billing_attempts', {
  method: 'POST',
  body: JSON.stringify({ garage_id: a.garage.id, action: 'collect', target_id: attemptTarget }),
});
check('a target holds at most one open billing attempt', secondOpen.status === 409, `got ${secondOpen.status}`);

/* One live bill per ticket.
 *
 * issue-invoice checks for an existing bill before it issues, but the check and
 * the insert straddle a call to the provider — so two overlapping calls both
 * find nothing and both bill the customer, and a second tax document is the one
 * duplicate in this system that cannot be undone quietly.
 *
 * Written as two service_role inserts, which is exactly what the second call
 * would reach the database with. */
const billOne = await admin('/rest/v1/invoices', {
  method: 'POST',
  headers: { Prefer: 'return=representation' },
  body: JSON.stringify({
    garage_id: a.garage.id, ticket_id: aTicket.row?.id,
    doc_type: 'invoice_receipt', provider: 'icount', provider_docnum: `BILL1-${stamp}`,
    subtotal: 100, vat_rate: 0.18, vat: 18, total: 118, status: 'issued',
  }),
});
const billOneRow = (await billOne.json())[0];
check('a ticket can be billed', billOne.status === 201, `got ${billOne.status}`);

const billTwice = await admin('/rest/v1/invoices', {
  method: 'POST',
  body: JSON.stringify({
    garage_id: a.garage.id, ticket_id: aTicket.row?.id,
    // A different document number, which is what a duplicate really looks like:
    // the provider issued a second one, so nothing else collides.
    doc_type: 'tax_invoice', provider: 'icount', provider_docnum: `BILL2-${stamp}`,
    subtotal: 100, vat_rate: 0.18, vat: 18, total: 118, status: 'issued',
  }),
});
check('the same ticket cannot be billed twice', billTwice.status >= 400, `got ${billTwice.status}`);

/* And the rule is about LIVE bills, not about ever having been billed: an
 * invoice cancelled by a full credit note leaves the ticket billable again. */
await admin(`/rest/v1/invoices?id=eq.${billOneRow?.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ status: 'cancelled' }),
});
const rebill = await admin('/rest/v1/invoices', {
  method: 'POST',
  body: JSON.stringify({
    garage_id: a.garage.id, ticket_id: aTicket.row?.id,
    doc_type: 'invoice_receipt', provider: 'icount', provider_docnum: `BILL3-${stamp}`,
    subtotal: 100, vat_rate: 0.18, vat: 18, total: 118, status: 'issued',
  }),
});
check('a ticket whose bill was cancelled can be billed again', rebill.status === 201, `got ${rebill.status}`);

/* Partial credits. A credit note is a document of its own with a positive
 * total, and what is still creditable on an invoice is that invoice minus the
 * notes against it — arithmetic the server has to own, because a client that
 * computes it from a list it happens to be holding computes it from a stale
 * one, and the error hands a customer money twice. */
const creditSeed = await rest('invoices', SERVICE, {
  method: 'POST',
  headers: { Prefer: 'return=representation' },
  body: JSON.stringify([
    {
      garage_id: a.garage.id, doc_type: 'credit_note', credits_invoice_id: invSeed?.id,
      provider: 'icount', provider_docnum: `CN1-${stamp}`,
      subtotal: 25.42, vat_rate: 0.18, vat: 4.58, total: 30, status: 'issued',
    },
    {
      garage_id: a.garage.id, doc_type: 'credit_note', credits_invoice_id: invSeed?.id,
      provider: 'icount', provider_docnum: `CN2-${stamp}`,
      subtotal: 16.95, vat_rate: 0.18, vat: 3.05, total: 20, status: 'issued',
    },
  ]),
});
check('service_role can store credit notes against an invoice', creditSeed.status === 201, `got ${creditSeed.status}`);

const creditedA = await (await rpc('invoice_credited_total', a.token, { invoice: invSeed?.id })).json();
check(
  'several partial credits against one invoice add up',
  Number(creditedA) === 50,
  `got ${JSON.stringify(creditedA)} (expected 50 of the 118 invoice)`,
);

/* The sum is SECURITY DEFINER — it reads past RLS by design — so the garage
 * check inside it is the only thing standing between B and A's ledger. */
const creditedB = await (await rpc('invoice_credited_total', b.token, { invoice: invSeed?.id })).json();
check(
  "B cannot read what A credited, even through the sum",
  Number(creditedB) === 0,
  `got ${JSON.stringify(creditedB)}`,
);

/* An invoice-receipt credits nothing. Were the column allowed there, the sum
 * above would count a sale as a refund. */
const receiptCredits = await rest('invoices', SERVICE, {
  method: 'POST',
  body: JSON.stringify({
    garage_id: a.garage.id, doc_type: 'invoice_receipt', credits_invoice_id: invSeed?.id,
    provider: 'icount', provider_docnum: `BAD-${stamp}`,
    subtotal: 1, vat_rate: 0.18, vat: 0, total: 1, status: 'issued',
  }),
});
check(
  'an invoice-receipt cannot claim to credit another document',
  receiptCredits.status >= 400,
  `got ${receiptCredits.status}`,
);

// The provider credentials are invisible to every client — no grant on the secrets table.
const secretPeek = await rest('garage_billing_secrets?select=credentials', a.token);
const secretBody = secretPeek.status === 200 ? await secretPeek.json() : null;
check(
  'authenticated cannot read garage_billing_secrets',
  secretPeek.status >= 400 || (Array.isArray(secretBody) && secretBody.length === 0),
  `got ${secretPeek.status}${secretBody ? ` with ${secretBody.length} rows` : ''}`,
);

/* ============================================================
 *  Phase 4c — suppliers & expenses are tenant-scoped like everything else.
 * ============================================================ */

// A creates a supplier (garage_id fills from the column default) and an expense.
const supRes = await rest('suppliers', a.token, {
  method: 'POST', headers: { Prefer: 'return=representation' },
  body: JSON.stringify({ name: `ספק ${stamp}`, tax_id: `T${stamp}` }),
});
const supplier = (await supRes.json())[0];
check('A can create a supplier without naming a garage', supRes.status === 201 && Boolean(supplier?.id), `got ${supRes.status}`);
check('the supplier landed in A\'s garage from the default', supplier?.garage_id === a.garage.id);

const expRes = await rest('supplier_expenses', a.token, {
  method: 'POST', headers: { Prefer: 'return=representation' },
  body: JSON.stringify({ supplier_id: supplier?.id, subtotal: 100, vat_rate: 0.18, vat: 18, total: 118, reference: `E${stamp}` }),
});
const expense = (await expRes.json())[0];
check('A can record an expense', expRes.status === 201 && Boolean(expense?.id), `got ${expRes.status}`);

const bSeesSup = await (await rest(`suppliers?tax_id=eq.T${stamp}&select=id`, b.token)).json();
check("B cannot see A's supplier", Array.isArray(bSeesSup) && bSeesSup.length === 0, `got ${JSON.stringify(bSeesSup)}`);

const bSeesExp = await (await rest(`supplier_expenses?reference=eq.E${stamp}&select=id`, b.token)).json();
check("B cannot see A's expense", Array.isArray(bSeesExp) && bSeesExp.length === 0, `got ${JSON.stringify(bSeesExp)}`);

// B cannot plant an expense in A's garage: the tenant policy's WITH CHECK rejects
// a forged garage_id.
const forgeExp = await rest('supplier_expenses', b.token, {
  method: 'POST',
  body: JSON.stringify({ garage_id: a.garage.id, supplier_id: supplier?.id, subtotal: 1, vat_rate: 0, vat: 0, total: 1 }),
});
check('B cannot plant an expense in A\'s garage', forgeExp.status >= 400, `got ${forgeExp.status}`);

// ---------------------------------------------------------------- bookkeeping
//
// The export table carries `callback_token`, which is the ENTIRE authorisation
// for a public Edge Function — anybody holding one can post a file into a
// garage's storage. RLS does not help: the row genuinely belongs to the caller,
// so a `select *` would hand them their own key. The defence is a column-level
// grant that omits that one column, and the first check below is the one that
// proves it, because it is the check that would silently pass if the grant were
// ever loosened back to table-level.
const exportRow = await admin('/rest/v1/bookkeeping_exports', {
  method: 'POST', headers: { Prefer: 'return=representation' },
  body: JSON.stringify({
    garage_id: a.garage.id,
    start_date: '2026-07-01',
    end_date: '2026-07-31',
    callback_token: `tok${stamp}`,
  }),
});
const exportId = (await exportRow.json())[0]?.id;
check('an export can be created server-side', exportRow.status === 201 && Boolean(exportId), `got ${exportRow.status}`);

const tokenPeek = await rest(`bookkeeping_exports?id=eq.${exportId}&select=callback_token`, a.token);
check(
  'A cannot read the callback token, even on their own export',
  tokenPeek.status >= 400,
  `got ${tokenPeek.status}`,
);

const starPeek = await rest(`bookkeeping_exports?id=eq.${exportId}&select=*`, a.token);
check('select * on the export table is refused', starPeek.status >= 400, `got ${starPeek.status}`);

const ownPeek = await (await rest(`bookkeeping_exports?id=eq.${exportId}&select=id,status,start_date`, a.token)).json();
check(
  'A can read their own export by naming safe columns',
  Array.isArray(ownPeek) && ownPeek.length === 1,
  `got ${JSON.stringify(ownPeek)}`,
);

const bSeesExport = await (await rest(`bookkeeping_exports?id=eq.${exportId}&select=id`, b.token)).json();
check("B cannot see A's export", Array.isArray(bSeesExport) && bSeesExport.length === 0, `got ${JSON.stringify(bSeesExport)}`);

// No insert policy at all — ordering an export is the Edge Function's job,
// because it is the thing that mints the token.
const forgeExport = await rest('bookkeeping_exports', a.token, {
  method: 'POST',
  body: JSON.stringify({ start_date: '2026-07-01', end_date: '2026-07-31', callback_token: `x${stamp}` }),
});
check('a client cannot order an export directly', forgeExport.status >= 400, `got ${forgeExport.status}`);

// Nor mark one ready: that would point the download at a file of their choosing.
const forgeReady = await rest(`bookkeeping_exports?id=eq.${exportId}`, a.token, {
  method: 'PATCH',
  body: JSON.stringify({ status: 'ready', storage_path: `${a.garage.id}/anything/movein.dat` }),
});
check('a client cannot mark an export ready', forgeReady.status >= 400, `got ${forgeReady.status}`);

// Parts — one per order to the provider — hold the callback tokens and the
// provider's download links now. Both are secrets, so the table is server only:
// no grant to `authenticated` at all, not even for the garage's own rows.
const partRes = await admin('/rest/v1/bookkeeping_export_parts', {
  method: 'POST', headers: { Prefer: 'return=representation' },
  body: JSON.stringify({
    export_id: exportId,
    garage_id: a.garage.id,
    kind: 'all',
    format: 'rivhit',
    files: ['movein.dat'],
    callback_token: `ptok${stamp}`,
  }),
});
const partId = (await partRes.json())[0]?.id;
check('an export part can be created server-side', partRes.status === 201 && Boolean(partId), `got ${partRes.status}`);

const partPeek = await rest('bookkeeping_export_parts?select=id', a.token);
check('A cannot read export parts, even their own', partPeek.status >= 400, `got ${partPeek.status}`);

const filesPeek = await rest(`bookkeeping_exports?id=eq.${exportId}&select=files,file_sizes`, a.token);
check('A can read which files their export holds', filesPeek.status === 200, `got ${filesPeek.status}`);

// Marking a part ready is what flips an export to ready. Server only.
const forgePart = await rest('rpc/bookkeeping_part_ready', a.token, {
  method: 'POST',
  body: JSON.stringify({ p_part: partId, p_sizes: { 'movein.dat': 1 } }),
});
check('a client cannot mark an export part ready', forgePart.status >= 400, `got ${forgePart.status}`);

// Which software the bookkeeper uses decides which files are ordered, so who can
// change it matters. Only an admin of THIS garage, only through the function,
// only for their own garage.
await admin('/rest/v1/garage_billing', {
  method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
  body: JSON.stringify({ garage_id: a.garage.id }),
});
const readSoftware = async (token) =>
  (await (await rest('garage_billing?select=bookkeeping_software', token)).json())[0]?.bookkeeping_software;

const memberSets = await rpc('set_bookkeeping_software', memberToken, { p_software: 'rivhit' });
check('a member cannot set the bookkeeping software', memberSets.status >= 400, `got ${memberSets.status}`);

const adminSets = await rpc('set_bookkeeping_software', a.token, { p_software: 'rivhit' });
check('an admin can set the bookkeeping software', adminSets.status === 200, `got ${adminSets.status}`);
check('the member sees what the admin set', (await readSoftware(memberToken)) === 'rivhit');

const badSoftware = await rpc('set_bookkeeping_software', a.token, { p_software: 'excel' });
check('an unknown bookkeeping software is refused', badSoftware.status >= 400, `got ${badSoftware.status}`);

// B is an admin too — of their own garage, which has no billing row. Their call
// must fail there and leave A's setting alone.
const bSets = await rpc('set_bookkeeping_software', b.token, { p_software: 'hashavshevet' });
check("B's admin call does not reach A's garage", bSets.status >= 400 && (await readSoftware(a.token)) === 'rivhit',
  `got ${bSets.status}`);

// Not through the table directly: garage_billing has no client write grant.
await rest(`garage_billing?garage_id=eq.${a.garage.id}`, a.token, {
  method: 'PATCH', body: JSON.stringify({ bookkeeping_software: 'hashavshevet' }),
});
check('the table itself cannot be written by a client', (await readSoftware(a.token)) === 'rivhit');

// The accountant's email decides where a garage's books are sent. Admin of
// THIS garage only, through the function only.
const readEmail = async (token) =>
  (await (await rest('garage_billing?select=accountant_email', token)).json())[0]?.accountant_email;

const memberEmail1 = await rpc('set_accountant_email', memberToken, { p_email: 'evil@example.com' });
check("a member cannot set the accountant's email", memberEmail1.status >= 400, `got ${memberEmail1.status}`);

const adminEmail = await rpc('set_accountant_email', a.token, { p_email: '  Books@Example.co.il ' });
check("an admin can set the accountant's email", adminEmail.status === 200, `got ${adminEmail.status}`);
check('the email is stored trimmed and lower-cased', (await readEmail(a.token)) === 'books@example.co.il');

const badEmail = await rpc('set_accountant_email', a.token, { p_email: 'not an email' });
check('something that is not an email is refused', badEmail.status >= 400, `got ${badEmail.status}`);

const bEmail = await rpc('set_accountant_email', b.token, { p_email: 'b@example.com' });
check("B's call does not change A's accountant email",
  bEmail.status >= 400 && (await readEmail(a.token)) === 'books@example.co.il', `got ${bEmail.status}`);

// The send history: the garage reads its own, nobody writes it but the server.
const sendRow = await admin('/rest/v1/bookkeeping_export_emails', {
  method: 'POST', headers: { Prefer: 'return=representation' },
  body: JSON.stringify({ export_id: exportId, garage_id: a.garage.id, to_email: 'books@example.co.il', status: 'sent' }),
});
check('a send can be recorded server-side', sendRow.status === 201, `got ${sendRow.status}`);

const aSends = await (await rest(`bookkeeping_export_emails?export_id=eq.${exportId}&select=id,status`, a.token)).json();
check('A can read their own send history', Array.isArray(aSends) && aSends.length === 1, JSON.stringify(aSends));

const bSends = await (await rest('bookkeeping_export_emails?select=id', b.token)).json();
check("B cannot see A's send history", Array.isArray(bSends) && bSends.length === 0, JSON.stringify(bSends));

const fakeSent = await rest('bookkeeping_export_emails', a.token, {
  method: 'POST',
  body: JSON.stringify({ export_id: exportId, garage_id: a.garage.id, to_email: 'x@example.com', status: 'sent' }),
});
check('a client cannot record a send it did not make', fakeSent.status >= 400, `got ${fakeSent.status}`);

// Two sends in flight for one export: the second is refused. This is what turns
// a double press into one email.
const inFlight = (n) => admin('/rest/v1/bookkeeping_export_emails', {
  method: 'POST',
  body: JSON.stringify({ export_id: exportId, garage_id: a.garage.id, to_email: `n${n}@example.com` }),
});
const first = await inFlight(1);
const second = await inFlight(2);
check('only one send per export can be in flight', first.status === 201 && second.status === 409,
  `got ${first.status} then ${second.status}`);

/* ============================================================
 *  Appointments - the diary is tenant-scoped, and a row is never deleted.
 * ============================================================ */

const representation = { Prefer: 'return=representation' };
const appointmentStart = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

const appointmentRes = await rest('appointments', a.token, {
  method: 'POST',
  headers: representation,
  body: JSON.stringify({ starts_at: appointmentStart, customer_name: `תור ${stamp}` }),
});
const appointment = (await appointmentRes.json())[0];
check('A can book an appointment without naming a garage',
  appointmentRes.status === 201 && Boolean(appointment?.id), `got ${appointmentRes.status}`);
check("the appointment landed in A's garage from the default", appointment?.garage_id === a.garage.id);
check('a new appointment is scheduled for one hour',
  appointment?.status === 'scheduled' && appointment?.duration_minutes === 60);

const bSeesAppointment = await (await rest(`appointments?id=eq.${appointment?.id}&select=id`, b.token)).json();
check("B cannot see A's appointment",
  Array.isArray(bSeesAppointment) && bSeesAppointment.length === 0, JSON.stringify(bSeesAppointment));

await rest(`appointments?id=eq.${appointment?.id}`, b.token, {
  method: 'PATCH',
  body: JSON.stringify({ customer_name: 'forged' }),
});
const afterForge = await (await rest(`appointments?id=eq.${appointment?.id}&select=customer_name`, a.token)).json();
check("B cannot change A's appointment", afterForge?.[0]?.customer_name === `תור ${stamp}`, JSON.stringify(afterForge));

const forgedAppointment = await rest('appointments', b.token, {
  method: 'POST',
  body: JSON.stringify({ garage_id: a.garage.id, starts_at: appointmentStart, customer_name: 'forge' }),
});
check("B cannot book into A's garage", forgedAppointment.status >= 400, `got ${forgedAppointment.status}`);

const diaryCustomerRes = await rest('customers', a.token, {
  method: 'POST',
  headers: representation,
  body: JSON.stringify({ name: `לקוח יומן ${stamp}`, phone: `055${String(stamp).slice(-7)}` }),
});
const diaryCustomer = (await diaryCustomerRes.json())[0];
const foreignLink = await rest('appointments', b.token, {
  method: 'POST',
  body: JSON.stringify({ starts_at: appointmentStart, customer_name: 'link', customer_id: diaryCustomer?.id }),
});
check("B cannot link an appointment to A's customer",
  Boolean(diaryCustomer?.id) && foreignLink.status >= 400, `got ${foreignLink.status}`);

const bornCancelled = await rest('appointments', a.token, {
  method: 'POST',
  body: JSON.stringify({ starts_at: appointmentStart, customer_name: 'cancelled', status: 'cancelled' }),
});
check('an appointment cannot be created cancelled', bornCancelled.status >= 400, `got ${bornCancelled.status}`);

const memberDelete = await rest(`appointments?id=eq.${appointment?.id}`, a.token, { method: 'DELETE' });
check('a member cannot delete an appointment', memberDelete.status >= 400, `got ${memberDelete.status}`);

const badColor = await rest(`appointments?id=eq.${appointment?.id}`, a.token, {
  method: 'PATCH',
  body: JSON.stringify({ color: 'white' }),
});
check('an appointment refuses a colour that is not #rrggbb', badColor.status >= 400, `got ${badColor.status}`);

const goodColor = await rest(`appointments?id=eq.${appointment?.id}`, a.token, {
  method: 'PATCH',
  headers: representation,
  body: JSON.stringify({ color: '#4f7a5b' }),
});
check('A can give an appointment a colour',
  goodColor.status === 200 && (await goodColor.json())[0]?.color === '#4f7a5b', `got ${goodColor.status}`);

const serviceDelete = await admin(`/rest/v1/appointments?id=eq.${appointment?.id}`, { method: 'DELETE' });
check('the service role cannot delete an appointment either', serviceDelete.status >= 400, `got ${serviceDelete.status}`);

const cancelRes = await rest(`appointments?id=eq.${appointment?.id}`, a.token, {
  method: 'PATCH',
  headers: representation,
  body: JSON.stringify({ status: 'cancelled', cancelled_at: '2000-01-01T00:00:00Z' }),
});
const cancelledAppointment = (await cancelRes.json())[0];
check('A can cancel an appointment without a reason',
  cancelRes.status === 200 && cancelledAppointment?.status === 'cancelled', `got ${cancelRes.status}`);
check('the database stamps the cancellation, not the client',
  Boolean(cancelledAppointment?.cancelled_at)
    && !String(cancelledAppointment.cancelled_at).startsWith('2000')
    && cancelledAppointment?.cancelled_by === a.user.id,
  `stamped ${cancelledAppointment?.cancelled_at}`);

const reopen = await rest(`appointments?id=eq.${appointment?.id}`, a.token, {
  method: 'PATCH',
  body: JSON.stringify({ status: 'scheduled' }),
});
check('a cancelled appointment cannot be changed', reopen.status >= 400, `got ${reopen.status}`);

/* ----------------------------------------------------------------------------
 *  Modules and ticket kind (20261213090000).
 *  A business has the mechanics module, the body-shop module, or both.
 *  The kind of a ticket is set when the ticket is created, and stays.
 * -------------------------------------------------------------------------- */

const modulesOf = async (tenant) => {
  const rows = await (await rest('rpc/my_garages', tenant.token, { method: 'POST', body: '{}' })).json();
  return rows?.[0];
};

/** Opens a ticket the way the app does, and reads back the kind that was stored. */
const makeKindTicket = async (tenant, title, kind) => {
  const res = await rpc('create_ticket', tenant.token, {
    t: { title, status: 'todo', customer_name: `${title} customer`, ...(kind ? { kind } : {}) },
  });
  const made = await res.json();
  const rows = made?.id
    ? await (await rest(`tickets?id=eq.${made.id}&select=id,key,kind`, tenant.token)).json()
    : [];
  return { status: res.status, row: rows?.[0], error: made?.message };
};

const setModules = (tenant, modules) =>
  admin(`/rest/v1/garages?id=eq.${tenant.garage.id}`, { method: 'PATCH', body: JSON.stringify(modules) });

const aModules = await modulesOf(a);
check(
  'a garage is mechanics only until the admin tool says otherwise',
  aModules?.has_mechanics === true && aModules?.has_body_shop === false,
  JSON.stringify(aModules),
);

const oldTicketKind = await (await rest(`tickets?id=eq.${aTicket.row?.id}&select=kind`, a.token)).json();
check('a ticket is a mechanics ticket by default', oldTicketKind?.[0]?.kind === 'mechanics', JSON.stringify(oldTicketKind));

const noModule = await setModules(a, { has_mechanics: false, has_body_shop: false });
check('a garage with no module is refused', noModule.status >= 400, `got ${noModule.status}`);

const memberSetsModule = await rest(`garages?id=eq.${a.garage.id}`, a.token, {
  method: 'PATCH',
  headers: representation,
  body: JSON.stringify({ has_body_shop: true }),
});
const afterMemberSet = await modulesOf(a);
check(
  'a signed-in user cannot turn on a module',
  afterMemberSet?.has_body_shop === false,
  `patch got ${memberSetsModule.status}`,
);

const bodyInMechanics = await makeKindTicket(a, 'body in a mechanics garage', 'body_shop');
check(
  'a mechanics garage cannot open a body-shop ticket',
  bodyInMechanics.status >= 400 && !bodyInMechanics.row,
  `got ${bodyInMechanics.status} ${bodyInMechanics.error ?? ''}`,
);

const unknownKind = await makeKindTicket(a, 'unknown kind', 'paint');
check('an unknown kind is refused', unknownKind.status >= 400, `got ${unknownKind.status}`);

const bodyShop = await makeTenant('Body shop', `iso-body-${stamp}@garage.test`);
await setModules(bodyShop, { has_mechanics: false, has_body_shop: true });
const both = await makeTenant('Garage and body shop', `iso-both-${stamp}@garage.test`);
await setModules(both, { has_mechanics: true, has_body_shop: true });

const bodyModules = await modulesOf(bodyShop);
check(
  'my_garages returns the modules of a body shop',
  bodyModules?.has_mechanics === false && bodyModules?.has_body_shop === true,
  JSON.stringify(bodyModules),
);

const bodyTicket = await makeKindTicket(bodyShop, 'body ticket', 'body_shop');
check('a body shop can open a body-shop ticket', bodyTicket.row?.kind === 'body_shop', `got ${bodyTicket.status}`);

const mechanicsInBody = await makeKindTicket(bodyShop, 'mechanics in a body shop', 'mechanics');
check('a body shop cannot open a mechanics ticket', mechanicsInBody.status >= 400, `got ${mechanicsInBody.status}`);

/* An app build from before the migration sends no kind. */
const oldBuildInBody = await makeKindTicket(bodyShop, 'old build in a body shop');
check(
  'a ticket with no kind in a body shop is a body-shop ticket',
  oldBuildInBody.row?.kind === 'body_shop',
  `got ${oldBuildInBody.status} ${oldBuildInBody.row?.kind}`,
);

const oldBuildInBoth = await makeKindTicket(both, 'old build with both modules');
check(
  'a ticket with no kind in a business with both modules is a mechanics ticket',
  oldBuildInBoth.row?.kind === 'mechanics',
  `got ${oldBuildInBoth.status} ${oldBuildInBoth.row?.kind}`,
);

const bothBody = await makeKindTicket(both, 'body ticket with both modules', 'body_shop');
const bothMechanics = await makeKindTicket(both, 'mechanics ticket with both modules', 'mechanics');
check(
  'a business with both modules opens tickets of both kinds',
  bothBody.row?.kind === 'body_shop' && bothMechanics.row?.kind === 'mechanics',
  `${bothBody.row?.kind}, ${bothMechanics.row?.kind}`,
);

const changeKind = await rest(`tickets?id=eq.${bothBody.row?.id}`, both.token, {
  method: 'PATCH',
  body: JSON.stringify({ kind: 'mechanics' }),
});
const serviceChangeKind = await admin(`/rest/v1/tickets?id=eq.${bothBody.row?.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ kind: 'mechanics' }),
});
const keptKind = await (await rest(`tickets?id=eq.${bothBody.row?.id}&select=kind`, both.token)).json();
check(
  'the kind of a ticket cannot change, also not by the service role',
  changeKind.status >= 400 && serviceChangeKind.status >= 400 && keptKind?.[0]?.kind === 'body_shop',
  `user got ${changeKind.status}, service got ${serviceChangeKind.status}`,
);

/* Turning a module off deletes nothing: the old tickets stay, and no new one opens. */
await setModules(both, { has_mechanics: true, has_body_shop: false });
const afterOff = await (await rest(`tickets?id=eq.${bothBody.row?.id}&select=kind,title`, both.token)).json();
const editAfterOff = await rest(`tickets?id=eq.${bothBody.row?.id}`, both.token, {
  method: 'PATCH',
  body: JSON.stringify({ notes: 'still editable' }),
});
const newAfterOff = await makeKindTicket(both, 'body ticket after the module is off', 'body_shop');
check(
  'a module turned off keeps its old tickets readable and editable',
  afterOff?.[0]?.kind === 'body_shop' && editAfterOff.status < 300,
  `read ${JSON.stringify(afterOff)}, edit got ${editAfterOff.status}`,
);
check('a module turned off opens no new ticket of that kind', newAfterOff.status >= 400, `got ${newAfterOff.status}`);

/* --------------------------------------------------------------------------
 *  Photos by stage (20261213100000).
 *  A mechanics ticket holds 2 photos. A body-shop ticket holds 10 photos in
 *  each stage, and each stage has its own count.
 * -------------------------------------------------------------------------- */

/** Adds one photo row the way the app does, after the file is in the bucket. */
const addPhotoRow = async (tenant, ticketId, name, stage) => {
  const res = await rest('ticket_photos', tenant.token, {
    method: 'POST',
    headers: representation,
    body: JSON.stringify({
      ticket_id: ticketId,
      path: `${tenant.garage.id}/limit-${stamp}/${name}.jpg`,
      ...(stage ? { stage } : {}),
    }),
  });
  const body = await res.json();
  return { status: res.status, row: Array.isArray(body) ? body[0] : undefined, message: body?.message ?? '' };
};

/** Adds `count` photos and returns how many the database accepted. */
const addPhotoRows = async (tenant, ticketId, prefix, stage, count) => {
  let accepted = 0;
  for (let index = 0; index < count; index += 1) {
    const added = await addPhotoRow(tenant, ticketId, `${prefix}-${index}`, stage);
    if (added.status < 300) {
      accepted += 1;
    }
  }
  return accepted;
};

/* An app build from before the stages sends no stage. */
const firstMechanicsPhoto = await addPhotoRow(both, bothMechanics.row?.id, 'mechanics-0');
check(
  'a photo with no stage is a damage photo',
  firstMechanicsPhoto.row?.stage === 'damage',
  `got ${firstMechanicsPhoto.status} ${firstMechanicsPhoto.row?.stage}`,
);

const unknownStage = await addPhotoRow(both, bothMechanics.row?.id, 'mechanics-unknown', 'paint');
check('an unknown photo stage is refused', unknownStage.status >= 400, `got ${unknownStage.status}`);

const secondMechanicsPhoto = await addPhotoRow(both, bothMechanics.row?.id, 'mechanics-1', 'repair');
const thirdMechanicsPhoto = await addPhotoRow(both, bothMechanics.row?.id, 'mechanics-2');
check(
  'a mechanics ticket holds 2 photos, of any stage',
  secondMechanicsPhoto.status < 300 && thirdMechanicsPhoto.status >= 400,
  `second got ${secondMechanicsPhoto.status}, third got ${thirdMechanicsPhoto.status}`,
);
/* The store builds in use find the refusal by these exact words. */
check(
  'the refusal of a mechanics ticket keeps its text',
  thirdMechanicsPhoto.message === 'a ticket may hold at most 2 photos',
  thirdMechanicsPhoto.message,
);

/* bothBody is a body-shop ticket. Its module is off now, and the ticket still takes photos. */
const damageAccepted = await addPhotoRows(both, bothBody.row?.id, 'damage', 'damage', 10);
const eleventhDamage = await addPhotoRow(both, bothBody.row?.id, 'damage-10', 'damage');
check(
  'a body-shop ticket holds 10 damage photos and refuses the 11th',
  damageAccepted === 10 && eleventhDamage.status >= 400,
  `accepted ${damageAccepted}, the 11th got ${eleventhDamage.status}`,
);
check(
  'the refusal of a body-shop ticket starts with the same words',
  eleventhDamage.message.startsWith('a ticket may hold at most') && eleventhDamage.message.includes('10 damage'),
  eleventhDamage.message,
);

const repairAccepted = await addPhotoRows(both, bothBody.row?.id, 'repair', 'repair', 10);
const eleventhRepair = await addPhotoRow(both, bothBody.row?.id, 'repair-10', 'repair');
check(
  'a body-shop ticket still holds 10 repair photos after the damage stage is full',
  repairAccepted === 10 && eleventhRepair.status >= 400,
  `accepted ${repairAccepted}, the 11th got ${eleventhRepair.status}`,
);

/* A photo cannot move into a full group, and a row that keeps its stage is not refused. */
const bodyPhotos = await (await rest(
  `ticket_photos?ticket_id=eq.${bothBody.row?.id}&stage=eq.repair&select=id&limit=1`,
  both.token,
)).json();
const moveToFull = await rest(`ticket_photos?id=eq.${bodyPhotos?.[0]?.id}`, both.token, {
  method: 'PATCH',
  body: JSON.stringify({ stage: 'damage' }),
});
const captionOnFull = await rest(`ticket_photos?id=eq.${bodyPhotos?.[0]?.id}`, both.token, {
  method: 'PATCH',
  body: JSON.stringify({ caption: 'after the paint', stage: 'repair' }),
});
check(
  'a photo cannot move into a full group, and it can change in its own full group',
  moveToFull.status >= 400 && captionOnFull.status < 300,
  `move got ${moveToFull.status}, caption got ${captionOnFull.status}`,
);

/* --------------------------------------------------------------------------
 *  Appraisers and the appraiser link (20261213110000).
 *  A body shop keeps a list of appraisers. A link to an appraiser is made by
 *  one database function, and the public page reads it by its code only.
 * -------------------------------------------------------------------------- */

const SHARE_CODE = /^[a-km-np-z2-9]{10}$/;

const addAppraiser = async (tenant, fields) => {
  const res = await rest('appraisers', tenant.token, {
    method: 'POST',
    headers: representation,
    body: JSON.stringify(fields),
  });
  const body = await res.json();
  return { status: res.status, row: Array.isArray(body) ? body[0] : undefined, message: body?.message ?? '' };
};

const makeShare = async (tenant, ticketKey, appraiserId, channel) => {
  const res = await rpc('create_appraiser_share', tenant.token, {
    p_ticket_key: ticketKey,
    p_appraiser: appraiserId,
    p_channel: channel,
  });
  const body = await res.json();
  return { status: res.status, share: res.status < 300 ? body : undefined, message: body?.message ?? '' };
};

/** The answer of the function that the public page reads. Only the service role can call it. */
const shareView = async (code) =>
  (await admin('/rest/v1/rpc/appraiser_share_view', { method: 'POST', body: JSON.stringify({ p_code: code }) })).json();

/** The file must exist, because the public page signs an address for it. */
const addRealPhoto = async (tenant, ticketId, name, stage) => {
  await storage(`object/ticket-photos/${tenant.garage.id}/limit-${stamp}/${name}.jpg`, tenant.token, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg' },
    body: `pretend this is ${name}`,
  });
  return addPhotoRow(tenant, ticketId, name, stage);
};

const avi = await addAppraiser(bodyShop, { name: 'אבי לוי', phone: '050-1112233', email: 'avi@appraiser.test' });
check('a member adds an appraiser to the list of the business', avi.status < 300 && avi.row?.is_active === true, `got ${avi.status} ${avi.message}`);

const bothSeesAvi = await (await rest(`appraisers?id=eq.${avi.row?.id}&select=id`, both.token)).json();
check('another business does not see the appraiser', Array.isArray(bothSeesAvi) && bothSeesAvi.length === 0, JSON.stringify(bothSeesAvi));

const samePhone = await addAppraiser(bodyShop, { name: 'אבי שני', phone: '0501112233' });
check(
  'the same phone twice is refused, however it is written',
  samePhone.status === 409 && samePhone.message.includes('appraisers_garage_phone_key'),
  `got ${samePhone.status} ${samePhone.message}`,
);

const samePhoneElsewhere = await addAppraiser(both, { name: 'אבי אצל אחר', phone: '050-1112233' });
check('the same phone in another business is a different appraiser', samePhoneElsewhere.status < 300, `got ${samePhoneElsewhere.status}`);

const appraiserNoName = await addAppraiser(bodyShop, { name: '  ', phone: '050-0000001' });
const noPhone = await addAppraiser(bodyShop, { name: 'בלי טלפון', phone: '---' });
const appraiserBadEmail = await addAppraiser(bodyShop, { name: 'מייל שגוי', phone: '050-0000002', email: 'not an address' });
check(
  'an appraiser needs a name, a phone with digits and a real email address',
  appraiserNoName.status >= 400 && noPhone.status >= 400 && appraiserBadEmail.status >= 400,
  `no name ${appraiserNoName.status}, no phone ${noPhone.status}, bad email ${appraiserBadEmail.status}`,
);

const benny = await addAppraiser(bodyShop, { name: 'בני כהן', phone: '052-2223344' });
const deleteAppraiser = await rest(`appraisers?id=eq.${benny.row?.id}`, bodyShop.token, { method: 'DELETE' });
const appraiserStillThere = await (await rest(`appraisers?id=eq.${benny.row?.id}&select=id`, bodyShop.token)).json();
check('a member cannot delete an appraiser', deleteAppraiser.status >= 400 && appraiserStillThere.length === 1, `got ${deleteAppraiser.status}`);

/* The appraiser on a ticket. */
const claim = await makeKindTicket(bodyShop, 'door after a crash', 'body_shop');
const setAppraiser = (tenant, ticketId, appraiserId) =>
  rest(`tickets?id=eq.${ticketId}`, tenant.token, { method: 'PATCH', body: JSON.stringify({ appraiser_id: appraiserId }) });

const choose = await setAppraiser(bodyShop, claim.row?.id, avi.row?.id);
const chosen = await (await rest(`tickets?id=eq.${claim.row?.id}&select=appraiser_id`, bodyShop.token)).json();
check('a body-shop ticket takes an appraiser of its business', choose.status < 300 && chosen?.[0]?.appraiser_id === avi.row?.id, `got ${choose.status}`);

const foreignAppraiser = await setAppraiser(bodyShop, claim.row?.id, samePhoneElsewhere.row?.id);
check('a ticket refuses an appraiser of another business', foreignAppraiser.status >= 400, `got ${foreignAppraiser.status}`);

const onMechanics = await setAppraiser(both, bothMechanics.row?.id, samePhoneElsewhere.row?.id);
check('a mechanics ticket refuses an appraiser', onMechanics.status >= 400, `got ${onMechanics.status}`);

/* The link. */
const noPhotosYet = await makeShare(bodyShop, claim.row?.key, avi.row?.id, 'whatsapp');
check(
  'a ticket with no damage photos gets no link',
  noPhotosYet.status >= 400 && noPhotosYet.message.includes('no damage photos'),
  `got ${noPhotosYet.status} ${noPhotosYet.message}`,
);

await addRealPhoto(bodyShop, claim.row?.id, 'claim-repair', 'repair');
const repairOnly = await makeShare(bodyShop, claim.row?.id ? claim.row.key : '', avi.row?.id, 'whatsapp');
check('a photo of the repair is not a damage photo', repairOnly.status >= 400, `got ${repairOnly.status}`);

const damageOne = await addRealPhoto(bodyShop, claim.row?.id, 'claim-damage-1', 'damage');
const damageTwo = await addRealPhoto(bodyShop, claim.row?.id, 'claim-damage-2', 'damage');

const mechanicsShare = await makeShare(both, bothMechanics.row?.key, samePhoneElsewhere.row?.id, 'whatsapp');
check(
  'a mechanics ticket gets no link',
  mechanicsShare.status >= 400 && mechanicsShare.message.includes('body-shop'),
  `got ${mechanicsShare.status} ${mechanicsShare.message}`,
);

const foreignShare = await makeShare(bodyShop, claim.row?.key, samePhoneElsewhere.row?.id, 'whatsapp');
check('a link refuses an appraiser of another business', foreignShare.status >= 400, `got ${foreignShare.status} ${foreignShare.message}`);

/* A ticket key is a number inside one business. Thus a business cannot name the ticket of another business at all. */
const unknownTicket = await makeShare(bodyShop, 'GAR-999999', avi.row?.id, 'whatsapp');
check(
  'a link refuses a ticket that the business does not have',
  unknownTicket.status >= 400 && unknownTicket.message.includes('not in this garage'),
  `got ${unknownTicket.status} ${unknownTicket.message}`,
);

await rest(`appraisers?id=eq.${benny.row?.id}`, bodyShop.token, { method: 'PATCH', body: JSON.stringify({ is_active: false }) });
const inactiveShare = await makeShare(bodyShop, claim.row?.key, benny.row?.id, 'whatsapp');
check(
  'a link refuses an appraiser that is not active',
  inactiveShare.status >= 400 && inactiveShare.message.includes('not active'),
  `got ${inactiveShare.status} ${inactiveShare.message}`,
);
await rest(`appraisers?id=eq.${benny.row?.id}`, bodyShop.token, { method: 'PATCH', body: JSON.stringify({ is_active: true }) });

const emailWithNoAddress = await makeShare(bodyShop, claim.row?.key, benny.row?.id, 'email');
check(
  'an email link refuses an appraiser with no email',
  emailWithNoAddress.status >= 400 && emailWithNoAddress.message.includes('no email'),
  `got ${emailWithNoAddress.status} ${emailWithNoAddress.message}`,
);

const unknownChannel = await makeShare(bodyShop, claim.row?.key, avi.row?.id, 'fax');
check('an unknown channel is refused', unknownChannel.status >= 400, `got ${unknownChannel.status}`);

const sent = await makeShare(bodyShop, claim.row?.key, avi.row?.id, 'whatsapp');
const lifeDays = (new Date(sent.share?.expires_at) - new Date(sent.share?.created_at)) / 86_400_000;
check(
  'a link is made for a body-shop ticket with a damage photo',
  sent.status < 300 && SHARE_CODE.test(sent.share?.code ?? '') && sent.share?.sent_to === '050-1112233',
  `got ${sent.status} ${sent.message} ${JSON.stringify(sent.share)}`,
);
check('a link lives 14 days', Math.abs(lifeDays - 14) < 0.01, `${lifeDays} days`);
check(
  'the answer holds what the message needs: the business, the car and the number of damage photos',
  sent.share?.garage_name === 'Body shop' && sent.share?.damage_photos === 2 && typeof sent.share?.car === 'object',
  JSON.stringify(sent.share),
);

const emailShare = await makeShare(bodyShop, claim.row?.key, avi.row?.id, 'email');
check(
  'an email link goes to the email of the appraiser, and a second send makes a second link',
  emailShare.status < 300 && emailShare.share?.sent_to === 'avi@appraiser.test' && emailShare.share?.code !== sent.share?.code,
  `got ${emailShare.status} ${JSON.stringify(emailShare.share)}`,
);

const forgedShare = await rest('appraiser_shares', bodyShop.token, {
  method: 'POST',
  body: JSON.stringify({
    garage_id: bodyShop.garage.id,
    ticket_id: claim.row?.id,
    appraiser_id: avi.row?.id,
    channel: 'whatsapp',
    sent_to: '050-1112233',
    expires_at: '2099-01-01T00:00:00Z',
  }),
});
const longerLife = await rest(`appraiser_shares?id=eq.${sent.share?.id}`, bodyShop.token, {
  method: 'PATCH',
  headers: representation,
  body: JSON.stringify({ expires_at: '2099-01-01T00:00:00Z' }),
});
const longerLifeRows = longerLife.status < 300 ? await longerLife.json() : [];
check(
  'a member cannot write a link row directly',
  forgedShare.status >= 400 && (longerLife.status >= 400 || longerLifeRows.length === 0),
  `insert got ${forgedShare.status}, update got ${longerLife.status}`,
);

const ownShares = await (await rest(`appraiser_shares?ticket_id=eq.${claim.row?.id}&select=id`, bodyShop.token)).json();
const foreignShares = await (await rest(`appraiser_shares?ticket_id=eq.${claim.row?.id}&select=id`, both.token)).json();
check(
  'the business reads its links, and another business reads none of them',
  ownShares.length === 2 && Array.isArray(foreignShares) && foreignShares.length === 0,
  `own ${ownShares.length}, foreign ${JSON.stringify(foreignShares)}`,
);

/* What the public page shows. */
const view = await shareView(sent.share?.code);
const viewText = JSON.stringify(view);
check(
  'a valid link shows the business, the ticket number and the car',
  view?.state === 'valid' && view?.garage?.name === 'Body shop' && view?.ticket_key === claim.row?.key && typeof view?.car === 'object',
  viewText,
);
check(
  'a valid link shows the damage photos only, in the order they were taken',
  view?.photos?.length === 2 && view.photos[0].path === damageOne.row?.path && view.photos[1].path === damageTwo.row?.path
    && !viewText.includes('claim-repair'),
  JSON.stringify(view?.photos),
);
check(
  'a valid link never shows the customer',
  !viewText.includes('door after a crash customer') && !('customer_name' in (view ?? {})) && !('phone' in (view ?? {})),
  viewText,
);

const laterPhoto = await addRealPhoto(bodyShop, claim.row?.id, 'claim-damage-3', 'damage');
const liveView = await shareView(sent.share?.code);
check('the link is live: a damage photo added after the send appears', liveView?.photos?.length === 3, `${liveView?.photos?.length} photos`);
await rest(`ticket_photos?id=eq.${laterPhoto.row?.id}`, bodyShop.token, { method: 'DELETE' });

const memberView = await rpc('appraiser_share_view', bodyShop.token, { p_code: sent.share?.code });
const anonView = await rpc('appraiser_share_view', ANON, { p_code: sent.share?.code });
check(
  'only the service role reads the public view',
  memberView.status >= 400 && anonView.status >= 400,
  `member got ${memberView.status}, anon got ${anonView.status}`,
);

check('an unknown code shows nothing', (await shareView('aaaaaaaaaa')) === null);

await admin(`/rest/v1/appraiser_shares?id=eq.${emailShare.share?.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ expires_at: '2026-01-01T00:00:00Z' }),
});
const expiredView = await shareView(emailShare.share?.code);
check(
  'an expired link shows its state and the business, and no car and no photos',
  expiredView?.state === 'expired' && expiredView?.garage?.name === 'Body shop' && !('car' in expiredView) && !('photos' in expiredView),
  JSON.stringify(expiredView),
);

const foreignRevoke = await rpc('revoke_appraiser_share', both.token, { p_share: sent.share?.id });
const stillValid = await shareView(sent.share?.code);
check('another business cannot revoke the link', foreignRevoke.status >= 400 && stillValid?.state === 'valid', `got ${foreignRevoke.status}`);

const revoke = await rpc('revoke_appraiser_share', bodyShop.token, { p_share: sent.share?.id });
const firstRevokedAt = await revoke.json();
const revokedView = await shareView(sent.share?.code);
check(
  'a member revokes a link, and the link then shows no car and no photos',
  revoke.status < 300 && revokedView?.state === 'revoked' && !('car' in revokedView) && !('photos' in revokedView),
  `got ${revoke.status} ${JSON.stringify(revokedView)}`,
);

const revokeAgain = await (await rpc('revoke_appraiser_share', bodyShop.token, { p_share: sent.share?.id })).json();
check('a second revoke keeps the time of the first', revokeAgain === firstRevokedAt, `${firstRevokedAt} then ${revokeAgain}`);

/* An appraiser that is switched off stays on the old ticket. */
await rest(`appraisers?id=eq.${avi.row?.id}`, bodyShop.token, { method: 'PATCH', body: JSON.stringify({ is_active: false }) });
const oldTicket = await (await rest(`tickets?id=eq.${claim.row?.id}&select=appraiser_id`, bodyShop.token)).json();
const editOldTicket = await rest(`tickets?id=eq.${claim.row?.id}`, bodyShop.token, {
  method: 'PATCH',
  body: JSON.stringify({ notes: 'the appraiser came on Sunday' }),
});
check(
  'an appraiser that is not active stays on the old ticket, and the ticket still saves',
  oldTicket?.[0]?.appraiser_id === avi.row?.id && editOldTicket.status < 300,
  `appraiser ${oldTicket?.[0]?.appraiser_id}, edit got ${editOldTicket.status}`,
);

if (failures) {
  console.error(`\x1b[31m${failures} check(s) failed.\x1b[0m\n`);
  process.exit(1);
}
console.log('\x1b[32mAll tenant isolation checks passed.\x1b[0m\n');
