/**
 * This file reads a garage backup file that the Edge Function drive-backup made.
 * The file is JSON lines, usually compressed with gzip.
 * The first line describes the file. Each next line holds one table.
 */

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

export const BACKUP_FORMAT = 'garagiox-garage-backup';
export const SUPPORTED_BACKUP_VERSION = 1;

const GZIP_FIRST_BYTE = 0x1f;
const GZIP_SECOND_BYTE = 0x8b;

export type BackupRow = Record<string, unknown>;

export interface BackupTable {
  table: string;
  rows: BackupRow[];
}

export interface GarageBackup {
  garageId: string;
  garageName: string;
  /** The moment the backup started, as ISO text. */
  createdAt: string;
  tables: BackupTable[];
}

export function isBackupRow(value: unknown): value is BackupRow {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseLine(line: string, lineNumber: number): BackupRow {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    throw new Error(`Line ${lineNumber} of the backup file is not JSON. The file is damaged or not complete.`);
  }
  if (!isBackupRow(value)) {
    throw new Error(`Line ${lineNumber} of the backup file is not an object.`);
  }

  return value;
}

function parseTable(line: string, lineNumber: number): BackupTable {
  const value = parseLine(line, lineNumber);
  const { table, rows, count } = value;
  if (typeof table !== 'string' || !Array.isArray(rows) || !rows.every(isBackupRow)) {
    throw new Error(`Line ${lineNumber} of the backup file is not a table.`);
  }

  /**
   * The database wrote the count next to the rows.
   * A difference means that a part of the line is missing.
   */
  if (count !== rows.length) {
    throw new Error(`Table ${table} tells ${String(count)} rows but holds ${rows.length}. The file is damaged.`);
  }

  return { table, rows };
}

/**
 * Reads the bytes of a backup file, compressed or not.
 * Throws when the file is not a complete backup that this code knows.
 */
export function parseBackup(bytes: Uint8Array): GarageBackup {
  const isCompressed = bytes[0] === GZIP_FIRST_BYTE && bytes[1] === GZIP_SECOND_BYTE;
  const text = (isCompressed ? gunzipSync(bytes) : Buffer.from(bytes)).toString('utf8');
  const [firstLine, ...tableLines] = text.split('\n').filter((line) => line.trim() !== '');
  if (firstLine === undefined) {
    throw new Error('The backup file is empty.');
  }

  const header = parseLine(firstLine, 1);
  if (header.format !== BACKUP_FORMAT) {
    throw new Error('This is not a Garagiox garage backup file.');
  }
  if (header.version !== SUPPORTED_BACKUP_VERSION) {
    throw new Error(`Backup version ${String(header.version)} is not supported. This code reads version ${SUPPORTED_BACKUP_VERSION}.`);
  }
  const { garage_id: garageId, garage_name: garageName, created_at: createdAt, tables: tableNames } = header;
  if (typeof garageId !== 'string' || typeof createdAt !== 'string' || !Array.isArray(tableNames)) {
    throw new Error('The first line of the backup file is not complete.');
  }

  const tables = tableLines.map((line, index) => parseTable(line, index + 2));

  /**
   * The first line lists each table of the backup.
   * A missing table means that the file stops before its end.
   */
  const found = new Set(tables.map((table) => table.table));
  const missing = tableNames.filter((name) => typeof name !== 'string' || !found.has(name));
  if (missing.length > 0) {
    throw new Error(`The backup file is not complete. Missing tables: ${missing.join(', ')}.`);
  }

  return {
    garageId,
    garageName: typeof garageName === 'string' ? garageName : '',
    createdAt,
    tables,
  };
}

export function readBackupFile(path: string): GarageBackup {
  return parseBackup(readFileSync(path));
}
