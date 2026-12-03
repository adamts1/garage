#!/usr/bin/env node
/* Replace an expired or leaked iCount token in every garage that uses it.
 *
 *   npm run rotate-billing-token -- --old-tail CC3D          (staging, dry run)
 *   npm run rotate-billing-token -- --old-tail CC3D --yes    (staging, writes)
 *   npm run rotate-billing-token:prod -- --old-tail CC3D --yes
 *
 * Only `token` in garage_billing_secrets changes. Each garage keeps its cid,
 * its provider, and whether issuing is on — which connect-billing.mjs would
 * not (it writes `active` on every call).
 *
 * The garages are picked by the last four characters of the token they have
 * now, so a garage on a different iCount account is left alone. The new token
 * is asked for without echo, so it stays out of shell history and the screen;
 * only its last four characters are printed back.
 */

import { createInterface } from 'node:readline';
import { checkedClient, projectRefOf } from '../packages/ops/src/index.ts';

const args = process.argv.slice(2);
const oldTail = args[args.indexOf('--old-tail') + 1];
const write = args.includes('--yes');

const die = (msg) => {
  console.error(`\x1b[31m✗\x1b[0m ${msg}`);
  process.exit(1);
};

const url = (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL)?.trim();
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !serviceKey) die('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
if (!args.includes('--old-tail') || !/^.{4}$/.test(oldTail ?? '')) die('Pass --old-tail with the last 4 characters of the old token.');

let db;
try {
  db = checkedClient({ url, serviceKey });
} catch (e) {
  die(e.message);
}

const tail = (s) => `••••${String(s ?? '').slice(-4)}`;

const { data: secrets, error: sErr } = await db.from('garage_billing_secrets').select('garage_id, credentials');
if (sErr) die(sErr.message);
const { data: billing, error: bErr } = await db.from('garage_billing').select('garage_id, provider, active');
if (bErr) die(bErr.message);
const { data: garages, error: gErr } = await db.from('garages').select('id, name');
if (gErr) die(gErr.message);

const targets = secrets.filter((s) => {
  const b = billing.find((x) => x.garage_id === s.garage_id);
  return b?.provider === 'icount' && String(s.credentials?.token ?? '').slice(-4) === oldTail;
});

console.log(`\nProject   ${projectRefOf(url)}`);
console.log(`Old token ${tail(oldTail)}  ->  ${targets.length} garage(s):`);
for (const s of targets) {
  const b = billing.find((x) => x.garage_id === s.garage_id);
  const name = garages.find((g) => g.id === s.garage_id)?.name ?? '?';
  console.log(`  ${name}  (cid ${s.credentials?.cid ?? '-'}, issuing ${b?.active ? 'on' : 'off'})`);
}
if (targets.length === 0) die('No garage has a token ending in that. Nothing to do.');
if (!write) {
  console.log('\nDry run. Add --yes to replace the token in these garages.\n');
  process.exit(0);
}

/* Asked for without echo: the prompt is written, then output is muted. */
const ask = (q) => new Promise((resolve) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  process.stdout.write(q);
  rl._writeToOutput = () => {};
  rl.question('', (answer) => {
    rl.close();
    process.stdout.write('\n');
    resolve(answer.trim());
  });
});

const token = await ask('\nNew iCount token (not shown): ');
if (token.length < 8) die('That token looks too short. Nothing changed.');
if (token.slice(-4) === oldTail) die('The new token ends like the old one. Nothing changed.');

const now = new Date().toISOString();
for (const s of targets) {
  const name = garages.find((g) => g.id === s.garage_id)?.name ?? s.garage_id;
  const { error } = await db.from('garage_billing_secrets')
    .update({ credentials: { ...s.credentials, token }, updated_at: now })
    .eq('garage_id', s.garage_id);
  if (error) die(`${name}: ${error.message} (garages before it were already updated)`);
  console.log(`\x1b[32m✓\x1b[0m ${name}  token ${tail(token)}`);
}
console.log('\nDone. Issue a test document in one garage to confirm the token works.\n');
