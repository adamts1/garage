#!/usr/bin/env node
/**
 * The appraiser link, through the two Edge Functions as they really run.
 * Local only, set up as the billing tests are:
 *
 *   npx supabase start
 *   node supabase/tests/appraiser/fake-resend.mjs &
 *   printf 'RESEND_API_KEY=fake\nRESEND_API_URL=http://host.docker.internal:8788\nPUBLIC_APP_URL=https://app.test\n' > /tmp/appraiser.env
 *   npx supabase functions serve --env-file /tmp/appraiser.env &
 *   SUPABASE_ANON_KEY=… SUPABASE_SERVICE_ROLE_KEY=… node supabase/tests/appraiser/appraiser-link.mjs
 *
 * send-appraiser makes the link and sends the mail. appraiser gives the data of
 * the public page to a caller that has no session. tenancy.mjs proves the rules
 * of the database. This file proves what the functions add: the mail, the
 * signed addresses, the limit, and what stays when a mail does not go out.
 */
import { createClient } from '@supabase/supabase-js';

const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = process.env.SUPABASE_ANON_KEY;
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(API)) {
  console.error(`Refusing to run against ${API}: this test creates garages, tickets and links. Local only.`);
  process.exit(1);
}
if (!SERVICE || !ANON) {
  console.error('Set SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (npx supabase status).');
  process.exit(1);
}

const FAKE = 'http://127.0.0.1:8788';
/** The value of PUBLIC_APP_URL in the env file of the served functions. */
const PUBLIC_APP_URL = process.env.PUBLIC_APP_URL ?? 'https://app.test';
/** Equal to APPRAISER_EMAIL_DAILY_LIMIT in supabase/functions/_shared/appraiserEmail.ts. */
const DAILY_LIMIT = 50;

const admin = createClient(API, SERVICE, { auth: { persistSession: false } });

let failures = 0;
const check = (label, isOk, extra = '') => {
  console.log(`${isOk ? '✓' : '✗'} ${label}${extra ? '  — ' + extra : ''}`);
  if (!isOk) {
    failures++;
  }
};
const must = ({ data, error }) => {
  if (error) {
    throw new Error(error.message);
  }
  return data;
};

const setMode = (mode) => fetch(`${FAKE}/__mode`, { method: 'POST', body: JSON.stringify({ mode }) });
const sentEmails = async () => (await fetch(`${FAKE}/__emails`)).json();

/** A business with one admin that is signed in. */
const stamp = Date.now();
const makeBusiness = async (name, modules) => {
  const garage = must(await admin.from('garages').insert({ name, ...modules }).select().single());
  const email = `appraiser-link-${name.replace(/\W+/g, '-')}-${stamp}@test.local`.toLowerCase();
  const password = 'e2e-password-123';
  const user = must(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user;
  must(await admin.from('garage_members').insert({ garage_id: garage.id, user_id: user.id, role: 'admin' }));

  const client = createClient(API, ANON, { auth: { persistSession: false } });
  must(await client.auth.signInWithPassword({ email, password }));

  return { garage, email, client };
};

const bodyShop = await makeBusiness('E2E body shop', { has_mechanics: false, has_body_shop: true });
const stranger = await makeBusiness('E2E other shop', { has_mechanics: false, has_body_shop: true });

const makeTicket = async (business, title) => {
  const made = must(await business.client.rpc('create_ticket', {
    t: { title, status: 'todo', customer_name: 'ישראל ישראלי', customer_phone: '050-7654321', kind: 'body_shop' },
  }));
  return must(await business.client.from('tickets').select('id, key').eq('id', made.id).single());
};

const addAppraiser = async (business, fields) =>
  must(await business.client.from('appraisers').insert(fields).select().single());

/** The file is real, because the public function signs an address for it and the test reads it back. */
const addPhoto = async (business, ticket, name, stage) => {
  const path = `${business.garage.id}/${ticket.key}/${name}.jpg`;
  must(await business.client.storage.from('ticket-photos').upload(path, new Blob([`the bytes of ${name}`], { type: 'image/jpeg' })));
  return must(await business.client.from('ticket_photos').insert({ ticket_id: ticket.id, path, stage }).select().single());
};

/** Calls send-appraiser and gives the status with the body, also for a refusal. */
const sendByEmail = async (business, ticketKey, appraiserId) => {
  const { data, error } = await business.client.functions.invoke('send-appraiser', {
    body: { ticket_key: ticketKey, appraiser_id: appraiserId },
  });
  if (!error) {
    return { status: 200, body: data };
  }

  let body = null;
  try {
    body = await error.context.json();
  } catch {
    body = null;
  }
  return { status: error.context?.status ?? 0, body };
};

/** The public function, called as an appraiser calls it: no session and no key. */
const publicGet = (path, init = {}) => fetch(`${API}/functions/v1/appraiser/${path}`, { redirect: 'manual', ...init });

/**
 * Inside the local stack the functions reach storage as http://kong:8000, so a
 * signed address has this origin and only a container can open it. A hosted
 * project signs with its public address. Thus this step is for the local stack only.
 */
const reachable = (url) => String(url).replace(/^http:\/\/kong:8000/, API);

const sharesOf = async (ticket) =>
  must(await admin.from('appraiser_shares').select('id, code, channel, revoked_at').eq('ticket_id', ticket.id).order('created_at'));

const ticket = await makeTicket(bodyShop, 'דלת אחרי תאונה');
const withEmail = await addAppraiser(bodyShop, { name: 'אבי לוי', phone: '050-1112233', email: 'avi@appraiser.test' });
const noEmail = await addAppraiser(bodyShop, { name: 'בני כהן', phone: '052-2223344' });

try {
  await setMode('ok');

  /** The database refuses, and the function passes the reason on. No mail goes out. */
  const noPhotos = await sendByEmail(bodyShop, ticket.key, withEmail.id);
  check(
    'no damage photo: refused with the reason, and no mail',
    noPhotos.status === 400 && String(noPhotos.body?.error).includes('no damage photos') && (await sentEmails()).length === 0,
    JSON.stringify(noPhotos),
  );

  await addPhoto(bodyShop, ticket, 'damage-1', 'damage');
  await addPhoto(bodyShop, ticket, 'damage-2', 'damage');
  await addPhoto(bodyShop, ticket, 'repair-1', 'repair');

  const withoutEmail = await sendByEmail(bodyShop, ticket.key, noEmail.id);
  check(
    'an appraiser with no email: refused with the reason',
    withoutEmail.status === 400 && String(withoutEmail.body?.error).includes('the appraiser has no email'),
    JSON.stringify(withoutEmail),
  );

  const foreign = await sendByEmail(stranger, ticket.key, withEmail.id);
  check('another business cannot send for this ticket', foreign.status === 400, JSON.stringify(foreign));
  check('the refusals made no link', (await sharesOf(ticket)).length === 0);

  /** The send that works. */
  const sent = await sendByEmail(bodyShop, ticket.key, withEmail.id);
  const share = sent.body?.share;
  check('the mail is sent and the link comes back', sent.status === 200 && sent.body?.sent === true && typeof share?.code === 'string', JSON.stringify(sent));

  const [mail, ...moreMails] = await sentEmails();
  check('one mail went out', mail !== undefined && moreMails.length === 0);
  check('the mail goes to the email of the appraiser', JSON.stringify(mail?.to) === JSON.stringify(['avi@appraiser.test']), JSON.stringify(mail?.to));
  check('an answer to the mail goes to the person that sent it', mail?.reply_to === bodyShop.email, String(mail?.reply_to));
  check('the id of the link is the idempotency key', mail?.idempotencyKey === share?.id, String(mail?.idempotencyKey));
  check(
    'the mail holds the link and the cover picture, on the public address',
    String(mail?.html).includes(`${PUBLIC_APP_URL}/a/${share?.code}`) && String(mail?.html).includes(`${PUBLIC_APP_URL}/a/${share?.code}/cover`),
  );
  check('the subject names the business', String(mail?.subject).includes('E2E body shop'), String(mail?.subject));
  check(
    'the mail never holds the customer',
    !String(mail?.html).includes('ישראל ישראלי') && !String(mail?.html).includes('7654321'),
  );

  /** The public page data, with no session. */
  const page = await publicGet(share.code);
  const view = await page.json();
  check('the public function answers with no session', page.status === 200 && view.state === 'valid', `${page.status} ${JSON.stringify(view).slice(0, 200)}`);
  check('the answer is never kept by a cache', page.headers.get('cache-control') === 'no-store');
  check('the answer shows the damage photos only', view.photos?.length === 2, `${view.photos?.length} photos`);
  check(
    'the answer holds the fields of the page and nothing more',
    JSON.stringify(Object.keys(view).sort()) === JSON.stringify(['car', 'expiresAt', 'garage', 'photoDate', 'photos', 'state', 'ticketKey']),
    JSON.stringify(Object.keys(view).sort()),
  );
  check(
    'the answer never holds the customer or a storage path',
    !JSON.stringify(view).includes('ישראל') && !JSON.stringify(view).includes('7654321') && view.photos.every((photo) => Object.keys(photo).join() === 'url'),
  );

  const photoFile = await fetch(reachable(view.photos[0].url));
  check('a signed address opens the photo itself', photoFile.status === 200 && (await photoFile.text()) === 'the bytes of damage-1', `got ${photoFile.status}`);

  const cover = await publicGet(`${share.code}/cover`);
  const coverFile = cover.status === 302 ? await fetch(reachable(cover.headers.get('location'))) : null;
  check(
    'the cover address redirects to the first damage photo',
    cover.status === 302 && coverFile?.status === 200 && (await coverFile.text()) === 'the bytes of damage-1',
    `got ${cover.status}`,
  );

  const head = await publicGet(share.code, { method: 'HEAD' });
  check('a HEAD request gets the same status as a GET', head.status === 200, `got ${head.status}`);

  const unknown = await publicGet('aaaaaaaaaa');
  const wrongShape = await publicGet('not-a-code');
  const deeper = await publicGet(`${share.code}/cover/more`);
  check(
    'an unknown code and a wrong address get 404',
    unknown.status === 404 && wrongShape.status === 404 && deeper.status === 404,
    `${unknown.status} ${wrongShape.status} ${deeper.status}`,
  );

  const post = await publicGet(share.code, { method: 'POST' });
  check('the public function takes no write', post.status === 405, `got ${post.status}`);

  /** Resend refuses: nothing went out, so no link stays. */
  await setMode('refuse');
  const refused = await sendByEmail(bodyShop, ticket.key, withEmail.id);
  const afterRefusal = await sharesOf(ticket);
  check('a refused mail: the app gets the "not sent" code', refused.status === 502 && refused.body?.code === 'not_sent', JSON.stringify(refused));
  check('a refused mail leaves no link', afterRefusal.length === 1, `${afterRefusal.length} links`);

  /** No answer: the mail went out or it did not. The link stays, closed. */
  await setMode('drop');
  const dropped = await sendByEmail(bodyShop, ticket.key, withEmail.id);
  const afterDrop = await sharesOf(ticket);
  const closed = afterDrop.find((row) => row.id !== share.id);
  check('no answer from the mail service: the app gets the "not sent" code', dropped.status === 502 && dropped.body?.code === 'not_sent', JSON.stringify(dropped));
  check('no answer from the mail service: the link stays and is revoked', afterDrop.length === 2 && closed?.revoked_at !== null, JSON.stringify(afterDrop));

  const closedView = closed ? await (await publicGet(closed.code)).json() : null;
  check(
    'a link of a mail with no answer shows "revoked" and the business, and no car and no photos',
    JSON.stringify(Object.keys(closedView ?? {}).sort()) === JSON.stringify(['garage', 'state'])
      && closedView.state === 'revoked' && closedView.garage?.name === 'E2E body shop',
    JSON.stringify(closedView),
  );
  await setMode('ok');

  /** The business revokes the link that works. */
  must(await bodyShop.client.rpc('revoke_appraiser_share', { p_share: share.id }));
  const revokedView = await (await publicGet(share.code)).json();
  const revokedCover = await publicGet(`${share.code}/cover`);
  check(
    'a revoked link shows no car and no photos, and has no cover',
    JSON.stringify(Object.keys(revokedView).sort()) === JSON.stringify(['garage', 'state'])
      && revokedView.state === 'revoked' && revokedCover.status === 404,
    `${revokedView.state} ${revokedCover.status}`,
  );

  /** The daily limit counts the email links of the business, also the ones that are revoked. */
  const already = (await sharesOf(ticket)).filter((row) => row.channel === 'email').length;
  const filler = Array.from({ length: DAILY_LIMIT - already }, () => ({
    garage_id: bodyShop.garage.id,
    ticket_id: ticket.id,
    appraiser_id: withEmail.id,
    channel: 'email',
    sent_to: 'avi@appraiser.test',
    expires_at: new Date(stamp + 14 * 86_400_000).toISOString(),
  }));
  must(await admin.from('appraiser_shares').insert(filler));

  const overLimit = await sendByEmail(bodyShop, ticket.key, withEmail.id);
  check(
    'the daily limit: refused with its code, and no mail',
    overLimit.status === 429 && overLimit.body?.code === 'daily_limit' && (await sentEmails()).length === 0,
    JSON.stringify(overLimit),
  );

  const otherBusiness = await sendByEmail(stranger, ticket.key, withEmail.id);
  check('the limit of one business does not close another business', otherBusiness.status === 400, JSON.stringify(otherBusiness));
} finally {
  await setMode('ok');
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
