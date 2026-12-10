/**
 * This file removes one garage and all that belongs to it: its rows, its
 * files in storage and the logins that belong to no other garage.
 *
 * The removal has no undo in the database. Thus the code first writes a
 * backup file of the garage, in the format of the nightly Drive backup, and
 * copies its storage files to the same folder. `npm run restore-backup` can
 * read this backup file.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { dbExecute } from '../cli.ts';
import type { ServiceConnection } from '../environments.ts';
import { serviceClient } from '../environments.ts';
import { BACKUP_FORMAT, SUPPORTED_BACKUP_VERSION, isBackupRow, parseBackup } from '../restore/backupFile.ts';
import type { DeleteGarageResult, EnvId, GarageContents, GarageLogin, StorageFile } from '../types.ts';
import { buildDeleteGarageSql, isUuid } from './deleteSql.ts';

/**
 * The storage buckets. Each file path in them starts with the garage id.
 */
const BUCKETS: readonly string[] = ['ticket-photos', 'expense-scans', 'bookkeeping-exports'];

/**
 * The tables that the Drive backup leaves out by design. They have a
 * garage_id column, thus the delete statement removes their rows also.
 */
const SECRET_TABLES: readonly string[] = [
  'garage_billing_secrets',
  'garage_payment_secrets',
  'garage_drive_backup_secrets',
];

const STORAGE_PAGE_SIZE = 1000;
const ISSUED_STATUS = 'issued';

function readString(row: unknown, key: string): string | null {
  if (!isBackupRow(row)) {
    return null;
  }

  const value = row[key];
  if (typeof value === 'string') {
    return value;
  }

  return null;
}

async function countRows(db: SupabaseClient, table: string, garageId: string): Promise<number> {
  const keyColumn = table === 'garages' ? 'id' : 'garage_id';
  const { count, error } = await db.from(table).select(keyColumn, { count: 'exact', head: true }).eq(keyColumn, garageId);
  if (error) {
    throw new Error(`Could not count ${table}: ${error.message}`);
  }

  return count ?? 0;
}

async function listBackupTables(db: SupabaseClient): Promise<string[]> {
  const { data, error } = await db.rpc('garage_backup_tables');
  if (error) {
    throw new Error(`Could not read the list of tables: ${error.message}`);
  }

  const tables: unknown = data;
  if (!Array.isArray(tables)) {
    return [];
  }

  return tables.filter((table): table is string => typeof table === 'string');
}

async function readLogins(db: SupabaseClient, garageId: string): Promise<GarageLogin[]> {
  const { data, error } = await db.from('garage_members').select('user_id, role').eq('garage_id', garageId);
  if (error) {
    throw new Error(`Could not read the members: ${error.message}`);
  }

  const logins: GarageLogin[] = [];
  for (const row of data ?? []) {
    const userId = readString(row, 'user_id') ?? '';
    const { count } = await db
      .from('garage_members')
      .select('garage_id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .neq('garage_id', garageId);
    const { data: userData } = await db.auth.admin.getUserById(userId);

    logins.push({
      userId,
      email: userData.user?.email ?? null,
      role: readString(row, 'role') ?? '',
      hasOtherGarage: (count ?? 0) > 0,
    });
  }

  return logins;
}

/**
 * Returns each file below a folder of a bucket. A folder has no id in the list.
 */
async function listFiles(db: SupabaseClient, bucket: string, folder: string): Promise<StorageFile[]> {
  const files: StorageFile[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await db.storage.from(bucket).list(folder, { limit: STORAGE_PAGE_SIZE, offset });
    if (error) {
      throw new Error(`Could not list ${bucket}/${folder}: ${error.message}`);
    }

    for (const entry of data) {
      const path = `${folder}/${entry.name}`;
      if (entry.id === null) {
        files.push(...(await listFiles(db, bucket, path)));
      } else {
        files.push({ bucket, path });
      }
    }

    if (data.length < STORAGE_PAGE_SIZE) {
      break;
    }
    offset += STORAGE_PAGE_SIZE;
  }

  return files;
}

async function listGarageFiles(db: SupabaseClient, garageId: string): Promise<StorageFile[]> {
  const files: StorageFile[] = [];
  for (const bucket of BUCKETS) {
    files.push(...(await listFiles(db, bucket, garageId)));
  }

  return files;
}

/**
 * Reads what the garage holds. Reads only: it changes nothing.
 */
export async function readGarageContents(connection: ServiceConnection, garageId: string): Promise<GarageContents> {
  const { db } = connection;
  const { data: garage, error } = await db.from('garages').select('id, name, created_at').eq('id', garageId).maybeSingle();
  if (error) {
    throw new Error(`Could not read the garage: ${error.message}`);
  }
  if (!garage) {
    throw new Error(`Garage ${garageId} is not in this environment.`);
  }

  const rowCounts: Record<string, number> = {};
  const tables = [...(await listBackupTables(db)), ...SECRET_TABLES];
  for (const table of tables) {
    const count = await countRows(db, table, garageId);
    if (count > 0) {
      rowCounts[table] = count;
    }
  }

  const { count: issuedDocuments } = await db
    .from('invoices')
    .select('garage_id', { count: 'exact', head: true })
    .eq('garage_id', garageId)
    .eq('status', ISSUED_STATUS);
  const { data: lastTickets } = await db
    .from('tickets')
    .select('created_at')
    .eq('garage_id', garageId)
    .order('created_at', { ascending: false })
    .limit(1);

  return {
    garageId,
    garageName: readString(garage, 'name') ?? '',
    createdAt: readString(garage, 'created_at') ?? '',
    rowCounts,
    issuedDocuments: issuedDocuments ?? 0,
    lastTicketAt: readString(lastTickets?.[0], 'created_at'),
    logins: await readLogins(db, garageId),
    files: await listGarageFiles(db, garageId),
  };
}

/**
 * Writes a backup file of the garage and returns its path.
 * The file has the format of the nightly Drive backup. The function reads
 * the file back and compares it with the row counts, so that a file that
 * cannot restore the garage stops the removal.
 */
async function writeBackupFile(db: SupabaseClient, contents: GarageContents, folder: string): Promise<string> {
  const tables = await listBackupTables(db);
  const lines: string[] = [
    JSON.stringify({
      format: BACKUP_FORMAT,
      version: SUPPORTED_BACKUP_VERSION,
      garage_id: contents.garageId,
      garage_name: contents.garageName,
      created_at: new Date().toISOString(),
      tables,
    }),
  ];

  for (const table of tables) {
    const { data, error } = await db.rpc('garage_backup_table', { p_garage: contents.garageId, p_table: table });
    if (error) {
      throw new Error(`Could not read ${table} for the backup: ${error.message}`);
    }
    lines.push(JSON.stringify(data));
  }

  const bytes = gzipSync(Buffer.from(`${lines.join('\n')}\n`, 'utf8'));
  const backup = parseBackup(bytes);
  for (const { table, rows } of backup.tables) {
    const expected = table === 'garages' ? 1 : contents.rowCounts[table] ?? 0;
    if (rows.length !== expected) {
      throw new Error(`The backup of ${table} holds ${rows.length} rows but the garage has ${expected}. Nothing was deleted.`);
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const path = join(folder, `garagiox-backup-before-delete-${stamp}.json.gz`);
  writeFileSync(path, bytes, { mode: 0o600 });

  return path;
}

async function downloadFiles(db: SupabaseClient, files: StorageFile[], folder: string): Promise<void> {
  for (const { bucket, path } of files) {
    const { data, error } = await db.storage.from(bucket).download(path);
    if (error) {
      throw new Error(`Could not copy ${bucket}/${path}: ${error.message}. Nothing was deleted.`);
    }

    const target = join(folder, bucket, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(await data.arrayBuffer()), { mode: 0o600 });
  }
}

async function removeFiles(db: SupabaseClient, files: StorageFile[]): Promise<void> {
  for (const bucket of BUCKETS) {
    const paths = files.filter((file) => file.bucket === bucket).map((file) => file.path);
    if (paths.length === 0) {
      continue;
    }

    const { error } = await db.storage.from(bucket).remove(paths);
    if (error) {
      throw new Error(`The rows are deleted, but the files in ${bucket} are not: ${error.message}`);
    }
  }
}

/**
 * Removes the garage. The steps are in this order for a reason:
 *
 *   1. The backup file and the copies of the storage files. A failure here stops all.
 *   2. The rows, in one database statement. A failure here changes nothing.
 *   3. The storage files and the logins. They are of no use without the rows.
 *
 * backupFolder must be outside the repository: the backup holds personal data.
 */
export async function deleteGarage(
  connection: ServiceConnection,
  contents: GarageContents,
  backupFolder: string,
  shouldAllowIssuedDocuments: boolean,
): Promise<DeleteGarageResult> {
  const { db, projectRef } = connection;

  mkdirSync(backupFolder, { recursive: true, mode: 0o700 });
  const backupFile = await writeBackupFile(db, contents, backupFolder);
  const filesFolder = contents.files.length > 0 ? join(backupFolder, 'files') : null;
  if (filesFolder !== null) {
    await downloadFiles(db, contents.files, filesFolder);
  }

  await dbExecute(projectRef, buildDeleteGarageSql(contents.garageId, shouldAllowIssuedDocuments));

  /**
   * The statement returns no rows. Thus the code looks again, through a
   * different door, that no row of the garage stays.
   */
  for (const table of Object.keys(contents.rowCounts)) {
    const left = await countRows(db, table, contents.garageId);
    if (left > 0) {
      throw new Error(`The delete did not work: ${table} still has ${left} rows of the garage.`);
    }
  }

  await removeFiles(db, contents.files);

  const loginsToDelete = contents.logins.filter((login) => !login.hasOtherGarage);
  for (const { userId } of loginsToDelete) {
    const { error } = await db.auth.admin.deleteUser(userId);
    if (error) {
      throw new Error(`The garage is deleted, but the login ${userId} is not: ${error.message}`);
    }
  }

  return {
    backupFile,
    filesFolder,
    deletedRows: Object.values(contents.rowCounts).reduce((sum: number, count: number): number => sum + count, 0),
    deletedFiles: contents.files.length,
    deletedLogins: loginsToDelete.length,
    keptLogins: contents.logins.length - loginsToDelete.length,
  };
}

/**
 * A delete that the code refuses because of what the caller gave: a wrong
 * name, or a garage with issued documents. Nothing was deleted.
 */
export class GarageDeleteRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GarageDeleteRefused';
  }
}

/**
 * Returns the folder for the backup of a garage that is about to go.
 * The folder is outside the repository, because the backup holds personal data.
 */
export function deletedGarageFolder(envId: EnvId, garageId: string): string {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

  return join(homedir(), 'Backups', 'Garagiox', 'deleted', `${envId}-${garageId}-${stamp}`);
}

/**
 * The one door to a delete, for the script and for the console.
 * The caller names the garage two times: by its id and by its exact name.
 * Thus a wrong id, for example from a copy mistake, deletes nothing.
 */
export async function deleteGarageByName(
  envId: EnvId,
  garageId: string,
  garageName: string,
  shouldAllowIssuedDocuments: boolean,
): Promise<DeleteGarageResult> {
  if (!isUuid(garageId)) {
    throw new GarageDeleteRefused('The garage id is not an id.');
  }

  const connection = await serviceClient(envId);
  const contents = await readGarageContents(connection, garageId);

  /** The name is compared without the spaces at its ends: a name typed in a form often has one. */
  if (contents.garageName.trim() !== garageName.trim() || garageName.trim() === '') {
    throw new GarageDeleteRefused(`The name does not agree with the garage "${contents.garageName.trim()}". Nothing was deleted.`);
  }
  if (contents.issuedDocuments > 0 && !shouldAllowIssuedDocuments) {
    throw new GarageDeleteRefused(`The garage has ${contents.issuedDocuments} issued documents. Nothing was deleted.`);
  }

  return await deleteGarage(connection, contents, deletedGarageFolder(envId, garageId), shouldAllowIssuedDocuments);
}
