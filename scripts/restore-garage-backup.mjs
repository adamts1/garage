#!/usr/bin/env node
/* Restore a garage backup file into a NEW garage, with a new login.
 *
 *   npm run restore-backup -- <file>                       (staging, dry run)
 *   npm run restore-backup -- <file> --yes                 (staging, writes)
 *   npm run restore-backup -- <file> --env local --yes
 *   npm run restore-backup -- <file> --env production --yes
 *
 *   --email <address>   The login of the new garage. Default: restore-test-<time>@garagiox.com
 *
 * The file is one that the nightly Drive backup made
 * (garagiox-backup-<date>-<time>.json.gz, or the same file not compressed).
 *
 * WHAT IT DOES
 *
 * It makes a copy of the garage next to whatever is in the database: each row
 * gets a new id, and the garage gets a new id and "(שחזור <date>)" after its
 * name. It never writes into a garage that exists. Thus it is safe to run on
 * an environment that holds the original garage.
 *
 * WHAT THE COPY DOES NOT HAVE
 *
 *   - The people of the old garage. The copy gets one new admin login.
 *   - The photo files and the scanned documents. The file holds their rows only.
 *   - The provider keys (invoicing, card terminal). Invoicing and card payments
 *     are switched off in the copy, so that it cannot issue a real document.
 *   - The Drive connection.
 *
 * The environment needs migration 20261209100000_garage_restore.sql.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  environment,
  generatePassword,
  isEnvId,
  prepareAsNewGarage,
  readBackupFile,
  restoreAsNewGarage,
  serviceClient,
} from '../packages/ops/src/index.ts';

/* The same alphabet as new_photo_share_code() in the database: no look-alike characters. */
const SHARE_CODE_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
const SHARE_CODE_LENGTH = 10;

const args = process.argv.slice(2);

const die = (message) => {
  console.error(`\x1b[31m✗\x1b[0m ${message}`);
  process.exit(1);
};

/** The value after a flag, or undefined when the flag is not there. */
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  if (index === -1) {
    return undefined;
  }

  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) {
    die(`${flag} needs a value.`);
  }

  return value;
};

const FLAGS_WITH_VALUE = ['--env', '--email'];
const filePath = args.find((arg, index) => !arg.startsWith('--') && !FLAGS_WITH_VALUE.includes(args[index - 1]));
const envId = valueOf('--env') ?? 'staging';
const shouldWrite = args.includes('--yes');

if (!filePath) {
  die('Give the path of the backup file. Example: npm run restore-backup -- ~/Backups/garagiox-backup-2026-12-08-2300.json.gz');
}
if (!existsSync(filePath)) {
  die(`No file at ${filePath}`);
}
if (!isEnvId(envId)) {
  die('--env must be local, staging or production.');
}

const newShareCode = () =>
  Array.from(randomBytes(SHARE_CODE_LENGTH), (byte) => SHARE_CODE_ALPHABET[byte % SHARE_CODE_ALPHABET.length]).join('');

/** "08.12 23:00": the day and the time of the backup, in Israel. */
const backupMoment = (iso) =>
  new Date(iso).toLocaleString('he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).replace(',', '');

let backup;
try {
  backup = readBackupFile(filePath);
} catch (error) {
  die(error.message);
}

const plan = prepareAsNewGarage(
  backup,
  {
    uuid: randomUUID,
    token: () => randomBytes(32).toString('hex'),
    shareCode: newShareCode,
  },
  `(שחזור ${backupMoment(backup.createdAt)})`,
);

const target = environment(envId);
const totalRows = plan.tables.reduce((sum, { rows }) => sum + rows.length, 0);

console.log(`Backup file     ${backup.garageName} · ${backupMoment(backup.createdAt)}`);
console.log(`Target          ${target.id}${target.ref ? ` (${target.ref})` : ''}`);
console.log(`New garage      ${plan.garageName}`);
console.log(`Rows            ${totalRows} in ${plan.tables.filter(({ rows }) => rows.length > 0).length} tables`);
for (const { table, rows } of plan.tables) {
  if (rows.length > 0) {
    console.log(`  ${String(rows.length).padStart(7)}  ${table}`);
  }
}

if (!shouldWrite) {
  console.log('\nDry run: nothing was written. Add --yes to restore.');
  process.exit(0);
}

const email = valueOf('--email') ?? `restore-test-${Date.now()}@garagiox.com`;
const password = generatePassword();

let result;
try {
  const connection = await serviceClient(envId);
  result = await restoreAsNewGarage(connection, plan, { email, password });
} catch (error) {
  die(error.message);
}

console.log(`\n\x1b[32m✓\x1b[0m Restored into a new garage on ${target.id}.`);
console.log(`Garage id       ${result.garageId}`);
for (const warning of result.warnings) {
  console.log(`\x1b[33m!\x1b[0m ${warning.table}.${warning.column}: ${warning.rows} value(s) pointed at a missing row in ${warning.target} (${warning.action})`);
}
console.log('\nLogin of the new garage. The password is shown only here:');
console.log(`  email      ${email}`);
console.log(`  password   ${password}`);
