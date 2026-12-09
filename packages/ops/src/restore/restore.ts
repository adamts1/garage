/**
 * This file puts the rows of a new garage into a database.
 * The database function apply_garage_restore() does the copy in one
 * transaction (migration 20261209100000_garage_restore.sql).
 * A restore only makes a new garage. It cannot change a garage that exists.
 */

import { randomUUID } from 'node:crypto';
import type { ServiceConnection } from '../environments.ts';
import { ensureUser, verifyMembership } from '../onboarding/garage.ts';
import type { NewGaragePlan } from './asNewGarage.ts';
import { splitIntoParts } from './asNewGarage.ts';
import { isBackupRow } from './backupFile.ts';

/**
 * The limits of one upload request. They keep a request well below the
 * size that the API accepts, also for a garage with a long history.
 */
const MAX_ROWS_PER_PART = 500;
const MAX_CHARACTERS_PER_PART = 1_000_000;

export interface RestoreLogin {
  email: string;
  password: string;
}

/**
 * A value that pointed at a row that is not in the database after the restore.
 * "cleared" means that the value is now empty. "left" means that the value stays.
 */
export interface RestoreWarning {
  table: string;
  column: string;
  target: string;
  rows: number;
  action: string;
}

export interface RestoreResult {
  garageId: string;
  garageName: string;
  userId: string;
  /** The number of rows that the database wrote, for each table. */
  rowCounts: Record<string, number>;
  warnings: RestoreWarning[];
}

function toRowCounts(value: unknown): Record<string, number> {
  const counts: Record<string, number> = {};
  if (!isBackupRow(value)) {
    return counts;
  }

  for (const [table, count] of Object.entries(value)) {
    if (typeof count === 'number') {
      counts[table] = count;
    }
  }

  return counts;
}

function toWarnings(value: unknown): RestoreWarning[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(isBackupRow).map((warning) => ({
    table: String(warning.table),
    column: String(warning.column),
    target: String(warning.target),
    rows: Number(warning.rows),
    action: String(warning.action),
  }));
}

/**
 * Tells which tables the database wrote with a different number of rows than the plan holds.
 */
function findCountDifferences(plan: NewGaragePlan, rowCounts: Record<string, number>): string[] {
  return plan.tables
    .filter(({ table, rows }) => rows.length > 0 && rowCounts[table] !== rows.length)
    .map(({ table, rows }) => `${table}: ${String(rowCounts[table] ?? 0)} of ${rows.length}`);
}

/**
 * Makes the login, uploads the rows and applies the restore.
 * When a step fails, the function removes what it made and throws.
 */
export async function restoreAsNewGarage(
  connection: ServiceConnection,
  plan: NewGaragePlan,
  login: RestoreLogin,
): Promise<RestoreResult> {
  const { db } = connection;

  /**
   * The login must be new. A person who is already a member of a real garage
   * must not become, without notice, a member of a second garage.
   */
  const { userId, existing: isExistingUser } = await ensureUser(db, login.email, login.password);
  if (isExistingUser) {
    throw new Error(`The email ${login.email} already has an account. Give an email that is not in use.`);
  }

  const restoreId = randomUUID();
  try {
    const parts = splitIntoParts(plan.tables, MAX_ROWS_PER_PART, MAX_CHARACTERS_PER_PART);
    for (const { part, table, rows } of parts) {
      const { error } = await db.from('garage_restore_parts').insert({
        restore_id: restoreId,
        part,
        table_name: table,
        rows,
      });
      if (error) {
        throw new Error(`Could not upload ${table} (part ${part}): ${error.message}`);
      }
    }

    const { data, error } = await db.rpc('apply_garage_restore', {
      p_restore: restoreId,
      p_garage: plan.garageId,
      p_admin: userId,
    });
    if (error) {
      throw new Error(`The database refused the restore: ${error.message}`);
    }

    const result: unknown = data;
    const rowCounts = toRowCounts(isBackupRow(result) ? result.tables : null);
    const differences = findCountDifferences(plan, rowCounts);
    if (differences.length > 0) {
      throw new Error(`The garage ${plan.garageId} was made, but some tables are not complete: ${differences.join('; ')}`);
    }

    await verifyMembership(db, userId, plan.garageId);

    return {
      garageId: plan.garageId,
      garageName: plan.garageName,
      userId,
      rowCounts,
      warnings: toWarnings(isBackupRow(result) ? result.warnings : null),
    };
  } catch (error) {
    /**
     * The pieces and the login are of no use without the garage.
     * When the garage itself was made, the login stays, because it is the way in.
     */
    await db.from('garage_restore_parts').delete().eq('restore_id', restoreId);
    const { data: garage } = await db.from('garages').select('id').eq('id', plan.garageId).maybeSingle();
    if (!garage) {
      await db.auth.admin.deleteUser(userId);
    }

    throw error;
  }
}
