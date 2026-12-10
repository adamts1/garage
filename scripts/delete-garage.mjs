#!/usr/bin/env node
/* Delete one garage and all that belongs to it. There is no undo in the database.
 *
 *   npm run delete-garage -- --garage <id> --name "<name>"                     (staging, dry run)
 *   npm run delete-garage -- --garage <id> --name "<name>" --yes               (staging, deletes)
 *   npm run delete-garage -- --garage <id> --name "<name>" --env production --yes
 *
 *   --with-documents   Permit a garage that has issued documents. Without it such a garage is refused.
 *
 * WHAT GOES
 *
 *   - Each row of the garage in each table: work cards, customers, cars,
 *     documents, expenses, settings and provider keys.
 *   - Its files in storage: photos, scanned documents, bookkeeping exports.
 *   - The logins of its people, except a person who belongs to a different garage also.
 *
 * WHAT STAYS
 *
 *   - Before anything is deleted, a backup file of the garage and copies of
 *     its files are written to ~/Backups/Garagiox/deleted/. The backup file
 *     has the format of the nightly Drive backup, and
 *     `npm run restore-backup` restores it as a new garage. The provider keys
 *     and the logins are not in it.
 *   - Documents that the garage issued stay at the invoicing provider.
 *
 * --name must be the exact name of the garage. It is a second check that the
 * id is the id you mean.
 *
 * The delete runs through the Supabase CLI (`npx supabase login`).
 */

import {
  deleteGarageByName,
  environment,
  isEnvId,
  isUuid,
  readGarageContents,
  serviceClient,
} from '../packages/ops/src/index.ts';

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

const garageId = valueOf('--garage');
const givenName = valueOf('--name');
const envId = valueOf('--env') ?? 'staging';
const shouldDelete = args.includes('--yes');
const shouldAllowIssuedDocuments = args.includes('--with-documents');

if (!garageId || !isUuid(garageId)) {
  die('Give the garage id: --garage <id>');
}
if (!givenName) {
  die('Give the exact name of the garage: --name "<name>"');
}
if (!isEnvId(envId)) {
  die('--env must be local, staging or production.');
}

const day = (iso) => (iso ? iso.slice(0, 10) : 'none');

let connection;
let contents;
try {
  connection = await serviceClient(envId);
  contents = await readGarageContents(connection, garageId);
} catch (error) {
  die(error.message);
}

const target = environment(envId);
const totalRows = Object.values(contents.rowCounts).reduce((sum, count) => sum + count, 0);

console.log(`Environment     ${target.id}${target.ref ? ` (${target.ref})` : ''}`);
console.log(`Garage          ${contents.garageName.trim()} · ${contents.garageId}`);
console.log(`Opened          ${day(contents.createdAt)}`);
console.log(`Last work card  ${day(contents.lastTicketAt)}`);
console.log(`Issued documents ${contents.issuedDocuments}`);
console.log(`Rows            ${totalRows} in ${Object.keys(contents.rowCounts).length} tables`);
for (const [table, count] of Object.entries(contents.rowCounts)) {
  console.log(`  ${String(count).padStart(7)}  ${table}`);
}
console.log(`Files           ${contents.files.length}`);
console.log(`Logins          ${contents.logins.length}`);
for (const login of contents.logins) {
  const fate = login.hasOtherGarage ? 'stays: also in a different garage' : 'will be deleted';
  console.log(`  ${login.email ?? login.userId} (${login.role}) - ${fate}`);
}

/* The name is compared without the spaces at its ends: a name typed in a form often has one. */
if (contents.garageName.trim() !== givenName.trim()) {
  die(`The name does not agree. This id is "${contents.garageName.trim()}", and --name is "${givenName.trim()}". Nothing was deleted.`);
}
if (contents.issuedDocuments > 0 && !shouldAllowIssuedDocuments) {
  die('This garage has issued documents. Add --with-documents only if you are sure. Nothing was deleted.');
}

if (!shouldDelete) {
  console.log('\nDry run: nothing was deleted. Add --yes to delete.');
  process.exit(0);
}

let result;
try {
  result = await deleteGarageByName(envId, garageId, givenName, shouldAllowIssuedDocuments);
} catch (error) {
  die(error.message);
}

console.log(`\n\x1b[32m✓\x1b[0m Deleted from ${target.id}: ${result.deletedRows} rows, ${result.deletedFiles} files, ${result.deletedLogins} logins.`);
if (result.keptLogins > 0) {
  console.log(`\x1b[33m!\x1b[0m ${result.keptLogins} login(s) stay, because they belong to a different garage also.`);
}
console.log(`Backup file     ${result.backupFile}`);
if (result.filesFolder) {
  console.log(`File copies     ${result.filesFolder}`);
}
