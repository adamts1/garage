#!/usr/bin/env node
/* Worker photos end to end: who may write which photo, and who may read it.
 * Local only.
 *
 *   npx supabase start
 *   SUPABASE_ANON_KEY=… SUPABASE_SERVICE_ROLE_KEY=… node supabase/tests/staff/worker-avatars.mjs
 *
 * What it checks:
 *   A1  a member uploads their own photo and sets the path: allowed.
 *   A2  a member uploads the photo of a colleague: refused by the storage and by the RPC.
 *   A3  an admin uploads the photo of each worker: allowed.
 *   A4  every member of the garage reads the photos (signed links).
 *   A5  a member of another garage cannot sign a link for the photo.
 *   A6  the path is fixed: another path for the same worker is refused.
 *   A7  a member cannot touch other columns of their own row (the table policy).
 *   A8  removal clears the object and the path.
 *   A9  a member removes the photo of a colleague: refused. */
import { createClient } from '@supabase/supabase-js';

const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = process.env.SUPABASE_ANON_KEY;
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(API)) {
  console.error(`Refusing to run against ${API}: this test creates accounts. Local only.`);
  process.exit(1);
}
if (!SERVICE || !ANON) {
  console.error('Set SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (npx supabase status).');
  process.exit(1);
}

const admin = createClient(API, SERVICE, { auth: { persistSession: false } });
let failures = 0;
const check = (label, ok, extra = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${extra ? '  — ' + extra : ''}`);
  if (!ok) failures++;
};
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

const stamp = Date.now();
const password = 'e2e-password-123';
const newUser = async (tag) => {
  const email = `e2e-avatar-${tag}-${stamp}@test.local`;
  const user = must(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user;
  return { id: user.id, email };
};
const signIn = async (email) => {
  const client = createClient(API, ANON, { auth: { persistSession: false } });
  must(await client.auth.signInWithPassword({ email, password }));
  return client;
};

/* The smallest WebP there is: a 1x1 lossless image. The bucket checks the MIME type, not the pixels. */
const WEBP_1x1 = Buffer.from('UklGRhoAAABXRUJQVlA4TA4AAAAvAAAAAEX/I/of/w==', 'base64');
const BUCKET = 'worker-avatars';
const pathOf = (garageId, workerId) => `${garageId}/${workerId}.webp`;
const upload = (client, path) => client.storage.from(BUCKET).upload(path, WEBP_1x1, { contentType: 'image/webp', upsert: true });
const setPath = (client, workerId, path) => client.rpc('set_worker_avatar', { p_worker_id: workerId, p_path: path });
const sign = (client, path) => client.storage.from(BUCKET).createSignedUrl(path, 60);

// ---- setup: a garage with an admin and two members, and a second garage ----
const garage = must(await admin.from('garages').insert({ name: `E2E avatars ${stamp}` }).select().single());
const other = must(await admin.from('garages').insert({ name: `E2E avatars other ${stamp}` }).select().single());
const owner = await newUser('owner');
const dani = await newUser('dani');
const noa = await newUser('noa');
const stranger = await newUser('stranger');
for (const [user, role] of [[owner, 'admin'], [dani, 'member'], [noa, 'member']]) {
  must(await admin.from('garage_members').insert({ garage_id: garage.id, user_id: user.id, role }));
}
must(await admin.from('garage_members').insert({ garage_id: other.id, user_id: stranger.id, role: 'admin' }));

const workerOf = async (userId) => must(await admin.from('garage_workers').select('id, name').eq('garage_id', garage.id).eq('user_id', userId).single());
const daniWorker = await workerOf(dani.id);
const noaWorker = await workerOf(noa.id);
const ownerWorker = await workerOf(owner.id);

const ownerClient = await signIn(owner.email);
const daniClient = await signIn(dani.email);
const noaClient = await signIn(noa.email);
const strangerClient = await signIn(stranger.email);

/* The local edge runtime is not in use here, but the storage container's clock
   can lag the host too. */
await new Promise((resolve) => setTimeout(resolve, 2000));

const rowOf = async (workerId) => must(await admin.from('garage_workers').select('avatar_path, avatar_updated_at, name').eq('id', workerId).single());

// A1. A member uploads their own photo.
{
  const path = pathOf(garage.id, daniWorker.id);
  const up = await upload(daniClient, path);
  check('A1 member uploads own photo', !up.error, up.error?.message ?? '');
  const set = await setPath(daniClient, daniWorker.id, path);
  check('A1 member sets own path', !set.error, set.error?.message ?? '');
  const row = await rowOf(daniWorker.id);
  check('A1 row holds the path and a time', row.avatar_path === path && !!row.avatar_updated_at, JSON.stringify(row));
}

// A2. A member uploads the photo of a colleague.
{
  const path = pathOf(garage.id, noaWorker.id);
  const up = await upload(daniClient, path);
  check('A2 member cannot upload a colleague\'s photo', !!up.error, up.error?.message ?? 'uploaded');
  const set = await setPath(daniClient, noaWorker.id, path);
  check('A2 member cannot set a colleague\'s path', !!set.error, set.error?.message ?? 'set');
  const row = await rowOf(noaWorker.id);
  check('A2 the colleague\'s row is untouched', row.avatar_path === null);
}

// A3. An admin uploads the photo of each worker.
{
  for (const worker of [noaWorker, ownerWorker]) {
    const path = pathOf(garage.id, worker.id);
    const up = await upload(ownerClient, path);
    const set = await setPath(ownerClient, worker.id, path);
    check(`A3 admin sets the photo of ${worker.name}`, !up.error && !set.error, up.error?.message ?? set.error?.message ?? '');
  }
}

// A4. Every member reads the photos.
{
  const path = pathOf(garage.id, noaWorker.id);
  const signed = await sign(daniClient, path);
  check('A4 a member signs a link for a colleague\'s photo', !signed.error && !!signed.data?.signedUrl, signed.error?.message ?? '');
  if (signed.data?.signedUrl) {
    const res = await fetch(signed.data.signedUrl);
    check('A4 … and the link serves the image', res.ok && (res.headers.get('content-type') ?? '').startsWith('image/'), `${res.status} ${res.headers.get('content-type')}`);
  }
}

// A5. Another garage cannot sign a link.
{
  const path = pathOf(garage.id, noaWorker.id);
  const signed = await sign(strangerClient, path);
  check('A5 another garage cannot sign a link', !!signed.error || !signed.data?.signedUrl, signed.error?.message ?? 'signed');
  const read = await strangerClient.from('garage_workers').select('avatar_path').eq('id', noaWorker.id);
  check('A5 another garage does not see the row', !read.error && read.data.length === 0);
}

// A6. The path is fixed.
{
  const wrong = `${garage.id}/${daniWorker.id}-2.webp`;
  const up = await upload(daniClient, wrong);
  check('A6 the storage refuses another path', !!up.error, up.error?.message ?? 'uploaded');
  const set = await setPath(daniClient, daniWorker.id, wrong);
  check('A6 the RPC refuses another path', !!set.error, set.error?.message ?? 'set');
}

// A7. A member cannot write other columns of their own row.
{
  const direct = await daniClient.from('garage_workers').update({ name: 'אחר' }).eq('id', daniWorker.id).select('name');
  const row = await rowOf(daniWorker.id);
  check('A7 member cannot rename their own row', (direct.data ?? []).length === 0 && row.name === daniWorker.name, JSON.stringify(direct.data));
}

// A8. Removal clears the object and the path.
{
  const path = pathOf(garage.id, daniWorker.id);
  const removed = await daniClient.storage.from(BUCKET).remove([path]);
  check('A8 member removes own photo object', !removed.error, removed.error?.message ?? '');
  const cleared = await setPath(daniClient, daniWorker.id, null);
  check('A8 member clears own path', !cleared.error, cleared.error?.message ?? '');
  const row = await rowOf(daniWorker.id);
  check('A8 row has no path and no time', row.avatar_path === null && row.avatar_updated_at === null, JSON.stringify(row));
  const listed = must(await admin.storage.from(BUCKET).list(garage.id));
  check('A8 the object is gone', !listed.some((object) => object.name === `${daniWorker.id}.webp`));
}

// A9. A member removes the photo of a colleague.
{
  const path = pathOf(garage.id, noaWorker.id);
  const removed = await daniClient.storage.from(BUCKET).remove([path]);
  const listed = must(await admin.storage.from(BUCKET).list(garage.id));
  const stillThere = listed.some((object) => object.name === `${noaWorker.id}.webp`);
  check('A9 member cannot remove a colleague\'s photo', stillThere, removed.error?.message ?? `removed=${JSON.stringify(removed.data)}`);
  const cleared = await setPath(daniClient, noaWorker.id, null);
  check('A9 member cannot clear a colleague\'s path', !!cleared.error, cleared.error?.message ?? 'cleared');
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
