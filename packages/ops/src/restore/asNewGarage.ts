/**
 * This file changes a garage backup into the rows of a NEW garage.
 * The new garage is a copy. It can live in the same database as the original
 * garage, because each row gets a new id.
 * The functions here are pure. The caller gives the source of random values.
 */

import type { BackupRow, BackupTable, GarageBackup } from './backupFile.ts';
import { isBackupRow } from './backupFile.ts';

/**
 * The source of the new values. A test gives fixed values.
 */
export interface NewGarageRandom {
  /** A new row id. */
  uuid(): string;
  /** A new callback token: 64 hex characters. */
  token(): string;
  /** A new photo share code: 10 characters. */
  shareCode(): string;
}

export interface NewGaragePlan {
  garageId: string;
  garageName: string;
  /** The garage that the backup came from. */
  sourceGarageId: string;
  tables: BackupTable[];
}

/**
 * One piece of the upload: some rows of one table.
 */
export interface RestorePart {
  part: number;
  table: string;
  rows: BackupRow[];
}

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const FULL_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The tables that do not go to the new garage.
 * garage_members: the people of the old garage must not get the copy. The restore links its own admin.
 * garage_drive_backup: the Drive connection belongs to the old garage. Its token is not in the file.
 */
const SKIPPED_TABLES: readonly string[] = ['garage_members', 'garage_drive_backup'];

/**
 * The tables whose "active" switch goes off in the new garage.
 * A copy must not issue tax documents or charge cards on the account of the real garage.
 */
const SWITCHED_OFF_TABLES: readonly string[] = ['garage_billing', 'garage_payments'];

/**
 * The kinds of value that the database keeps unique across all garages.
 * The copy needs its own value, or the insert fails next to the original.
 */
export const UniqueValueKind = {
  Token: 'token',
  ShareCode: 'share_code',
} as const;
export type UniqueValueKind = (typeof UniqueValueKind)[keyof typeof UniqueValueKind];

interface UniqueColumn {
  table: string;
  column: string;
  kind: UniqueValueKind;
}

const UNIQUE_COLUMNS: readonly UniqueColumn[] = [
  { table: 'bookkeeping_exports', column: 'callback_token', kind: UniqueValueKind.Token },
  { table: 'bookkeeping_export_parts', column: 'callback_token', kind: UniqueValueKind.Token },
  { table: 'ticket_photos', column: 'share_code', kind: UniqueValueKind.ShareCode },
  { table: 'appraiser_shares', column: 'code', kind: UniqueValueKind.ShareCode },
];

/**
 * A worker row can point at the login of a person of the old garage.
 * This person is not a member of the copy, thus the link is removed.
 */
const WORKERS_TABLE = 'garage_workers';
const WORKER_USER_COLUMN = 'user_id';

const GARAGES_TABLE = 'garages';

/**
 * Returns a new id for the garage and for each row that has an id.
 * A value that is not a row id, for example the id of a user, is not in the map and stays.
 */
function buildIdMap(backup: GarageBackup, random: NewGarageRandom): Map<string, string> {
  const idMap = new Map<string, string>();
  idMap.set(backup.garageId.toLowerCase(), random.uuid());

  for (const { rows } of backup.tables) {
    for (const row of rows) {
      const { id } = row;
      if (typeof id === 'string' && FULL_UUID_PATTERN.test(id) && !idMap.has(id.toLowerCase())) {
        idMap.set(id.toLowerCase(), random.uuid());
      }
    }
  }

  return idMap;
}

/**
 * Replaces each old id in the rows, in each place it appears.
 * The replacement works on the JSON text. Thus it also changes an id inside
 * a JSON column or inside a file path, and no column needs a rule of its own.
 */
function replaceIds(rows: BackupRow[], idMap: Map<string, string>): BackupRow[] {
  const text = JSON.stringify(rows).replace(UUID_PATTERN, (found) => idMap.get(found.toLowerCase()) ?? found);
  const replaced: unknown = JSON.parse(text);
  if (!Array.isArray(replaced) || !replaced.every(isBackupRow)) {
    throw new Error('The rows changed shape during the id replacement.');
  }

  return replaced;
}

function newUniqueValue(kind: UniqueValueKind, random: NewGarageRandom): string {
  if (kind === UniqueValueKind.ShareCode) {
    return random.shareCode();
  }

  return random.token();
}

function adjustRow(table: string, row: BackupRow, garageName: string, random: NewGarageRandom): BackupRow {
  const adjusted: BackupRow = { ...row };

  if (table === GARAGES_TABLE) {
    adjusted.name = garageName;
  }

  if (SWITCHED_OFF_TABLES.includes(table)) {
    adjusted.active = false;
  }

  if (table === WORKERS_TABLE) {
    adjusted[WORKER_USER_COLUMN] = null;
  }

  for (const unique of UNIQUE_COLUMNS) {
    if (unique.table === table && typeof adjusted[unique.column] === 'string') {
      adjusted[unique.column] = newUniqueValue(unique.kind, random);
    }
  }

  return adjusted;
}

/**
 * Returns the rows of the new garage.
 * nameSuffix goes after the garage name, so that nobody confuses the copy with the original.
 */
export function prepareAsNewGarage(backup: GarageBackup, random: NewGarageRandom, nameSuffix: string): NewGaragePlan {
  const idMap = buildIdMap(backup, random);
  const garageId = idMap.get(backup.garageId.toLowerCase());
  if (garageId === undefined) {
    throw new Error('The backup has no garage id.');
  }

  const garageName = `${backup.garageName} ${nameSuffix}`.trim();
  const tables: BackupTable[] = backup.tables
    .filter(({ table }) => !SKIPPED_TABLES.includes(table))
    .map(({ table, rows }) => ({
      table,
      rows: replaceIds(rows, idMap).map((row) => adjustRow(table, row, garageName, random)),
    }));

  const garageRows = tables.find(({ table }) => table === GARAGES_TABLE)?.rows ?? [];
  const [garageRow] = garageRows;
  if (garageRows.length !== 1 || garageRow?.id !== garageId) {
    throw new Error('The backup must hold exactly one row for the garage itself.');
  }

  return {
    garageId,
    garageName,
    sourceGarageId: backup.garageId,
    tables,
  };
}

/**
 * Splits the tables into pieces that fit into one request each.
 * A table with no rows gives no piece.
 */
export function splitIntoParts(tables: BackupTable[], maxRows: number, maxCharacters: number): RestorePart[] {
  const parts: RestorePart[] = [];

  for (const { table, rows } of tables) {
    let current: BackupRow[] = [];
    let currentCharacters = 0;

    for (const row of rows) {
      const rowCharacters = JSON.stringify(row).length;
      const isFull = current.length >= maxRows || currentCharacters + rowCharacters > maxCharacters;
      if (current.length > 0 && isFull) {
        parts.push({ part: parts.length, table, rows: current });
        current = [];
        currentCharacters = 0;
      }

      current.push(row);
      currentCharacters += rowCharacters;
    }

    if (current.length > 0) {
      parts.push({ part: parts.length, table, rows: current });
    }
  }

  return parts;
}
