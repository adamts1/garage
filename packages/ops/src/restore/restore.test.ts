import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { NewGarageRandom } from './asNewGarage.ts';
import { prepareAsNewGarage, splitIntoParts } from './asNewGarage.ts';
import type { GarageBackup } from './backupFile.ts';
import { parseBackup } from './backupFile.ts';

const GARAGE = '11111111-1111-4111-8111-111111111111';
const TICKET = '22222222-2222-4222-8222-222222222222';
const PHOTO = '33333333-3333-4333-8333-333333333333';
const USER = '99999999-9999-4999-8999-999999999999';

/**
 * A source of values that are easy to read in a failed test: new-1, new-2 and so on.
 */
function countingRandom(): NewGarageRandom {
  let next = 0;
  const uuid = (): string => {
    next += 1;
    return `00000000-0000-4000-8000-${String(next).padStart(12, '0')}`;
  };

  return {
    uuid,
    token: (): string => 'new-token',
    shareCode: (): string => 'newsharecd',
  };
}

const backup: GarageBackup = {
  garageId: GARAGE,
  garageName: 'מוסך הרצל',
  createdAt: '2026-12-08T21:00:00.000Z',
  tables: [
    { table: 'garages', rows: [{ id: GARAGE, name: 'מוסך הרצל' }] },
    { table: 'garage_members', rows: [{ garage_id: GARAGE, user_id: USER, role: 'admin' }] },
    { table: 'garage_drive_backup', rows: [{ garage_id: GARAGE, folder_id: 'folder' }] },
    { table: 'garage_billing', rows: [{ garage_id: GARAGE, active: true, vat_rate: 0.18 }] },
    { table: 'garage_payments', rows: [{ garage_id: GARAGE, active: true }] },
    { table: 'garage_workers', rows: [{ id: '44444444-4444-4444-8444-444444444444', garage_id: GARAGE, user_id: USER }] },
    { table: 'tickets', rows: [{ id: TICKET, garage_id: GARAGE, created_by: USER, extra: { same_ticket: TICKET } }] },
    {
      table: 'ticket_photos',
      rows: [{ id: PHOTO, garage_id: GARAGE, ticket_id: TICKET, path: `${GARAGE}/GAR-1/photo.jpg`, share_code: 'oldsharecd' }],
    },
    { table: 'bookkeeping_exports', rows: [{ id: '55555555-5555-4555-8555-555555555555', garage_id: GARAGE, callback_token: 'old-token' }] },
    {
      table: 'appraiser_shares',
      rows: [{ id: '66666666-6666-4666-8666-666666666666', garage_id: GARAGE, ticket_id: TICKET, code: 'oldlinkcod' }],
    },
    { table: 'cars', rows: [] },
  ],
};

function rowsOf(tables: { table: string; rows: Record<string, unknown>[] }[], name: string): Record<string, unknown>[] {
  return tables.find(({ table }) => table === name)?.rows ?? [];
}

function firstRowOf(tables: { table: string; rows: Record<string, unknown>[] }[], name: string): Record<string, unknown> {
  const [row] = rowsOf(tables, name);
  if (row === undefined) {
    throw new Error(`table ${name} has no row`);
  }

  return row;
}

describe('a backup as a new garage', () => {
  const plan = prepareAsNewGarage(backup, countingRandom(), '(שחזור)');

  it('gives the garage a new id and a name that tells it is a copy', () => {
    expect(plan.garageId).not.toBe(GARAGE);
    expect(plan.sourceGarageId).toBe(GARAGE);
    expect(rowsOf(plan.tables, 'garages')).toEqual([{ id: plan.garageId, name: 'מוסך הרצל (שחזור)' }]);
  });

  it('leaves no old row id in any place', () => {
    const text = JSON.stringify(plan.tables);

    expect(text).not.toContain(GARAGE);
    expect(text).not.toContain(TICKET);
    expect(text).not.toContain(PHOTO);
  });

  it('keeps each link between rows, also inside a JSON value and a file path', () => {
    const ticket = firstRowOf(plan.tables, 'tickets');
    const photo = firstRowOf(plan.tables, 'ticket_photos');

    expect(ticket.garage_id).toBe(plan.garageId);
    expect(ticket.extra).toEqual({ same_ticket: ticket.id });
    expect(photo.ticket_id).toBe(ticket.id);
    expect(photo.path).toBe(`${plan.garageId}/GAR-1/photo.jpg`);
  });

  it('keeps a value that is not a row id, for example a user', () => {
    expect(firstRowOf(plan.tables, 'tickets').created_by).toBe(USER);
  });

  it('does not take the members or the Drive connection of the old garage', () => {
    const names = plan.tables.map(({ table }) => table);

    expect(names).not.toContain('garage_members');
    expect(names).not.toContain('garage_drive_backup');
  });

  it('switches off invoicing and card payments, and keeps the other settings', () => {
    expect(rowsOf(plan.tables, 'garage_billing')).toEqual([{ garage_id: plan.garageId, active: false, vat_rate: 0.18 }]);
    expect(rowsOf(plan.tables, 'garage_payments')).toEqual([{ garage_id: plan.garageId, active: false }]);
  });

  it('removes the login link of a worker', () => {
    expect(firstRowOf(plan.tables, 'garage_workers').user_id).toBeNull();
  });

  it('gives new values where the database permits one value in all garages', () => {
    expect(firstRowOf(plan.tables, 'ticket_photos').share_code).toBe('newsharecd');
    expect(firstRowOf(plan.tables, 'bookkeeping_exports').callback_token).toBe('new-token');
    expect(firstRowOf(plan.tables, 'appraiser_shares').code).toBe('newsharecd');
  });

  it('refuses a backup with no row for the garage', () => {
    const noGarage: GarageBackup = { ...backup, tables: backup.tables.filter(({ table }) => table !== 'garages') };

    expect(() => prepareAsNewGarage(noGarage, countingRandom(), '')).toThrow(/exactly one row/);
  });
});

describe('upload pieces', () => {
  const rows = Array.from({ length: 5 }, (_, index) => ({ id: String(index), text: 'x'.repeat(10) }));
  const tables = [
    { table: 'tickets', rows },
    { table: 'cars', rows: [] },
    { table: 'works', rows: rows.slice(0, 1) },
  ];

  it('splits by the number of rows and gives no piece for an empty table', () => {
    const parts = splitIntoParts(tables, 2, 1_000_000);

    expect(parts.map(({ part, table, rows: partRows }) => [part, table, partRows.length])).toEqual([
      [0, 'tickets', 2],
      [1, 'tickets', 2],
      [2, 'tickets', 1],
      [3, 'works', 1],
    ]);
  });

  it('splits by size, and a row that is larger than the limit goes alone', () => {
    const parts = splitIntoParts(tables, 100, 30);

    expect(parts.filter(({ table }) => table === 'tickets').map(({ rows: partRows }) => partRows.length)).toEqual([1, 1, 1, 1, 1]);
  });

  it('loses no row', () => {
    const parts = splitIntoParts(tables, 2, 50);

    expect(parts.flatMap(({ rows: partRows }) => partRows)).toEqual([...rows, rows[0]]);
  });
});

describe('reading a backup file', () => {
  const header = { format: 'garagiox-garage-backup', version: 1, garage_id: GARAGE, garage_name: 'מוסך', created_at: '2026-12-08T21:00:00Z', tables: ['garages', 'tickets'] };
  const garages = { table: 'garages', count: 1, rows: [{ id: GARAGE }] };
  const tickets = { table: 'tickets', count: 1, rows: [{ id: TICKET, garage_id: GARAGE }] };
  const fileOf = (...lines: unknown[]): Uint8Array => Buffer.from(`${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);

  it('reads a compressed file and a plain file to the same result', () => {
    const plain = fileOf(header, garages, tickets);

    expect(parseBackup(gzipSync(plain))).toEqual(parseBackup(plain));
    expect(parseBackup(plain).tables.map(({ table }) => table)).toEqual(['garages', 'tickets']);
  });

  it('refuses a file that stops before its last table', () => {
    expect(() => parseBackup(fileOf(header, garages))).toThrow(/Missing tables: tickets/);
  });

  it('refuses a table whose row count does not agree', () => {
    expect(() => parseBackup(fileOf(header, garages, { ...tickets, count: 2 }))).toThrow(/damaged/);
  });

  it('refuses a file of another kind or of a version it does not know', () => {
    expect(() => parseBackup(fileOf({ ...header, format: 'something' }))).toThrow(/not a Garagiox/);
    expect(() => parseBackup(fileOf({ ...header, version: 2 }, garages, tickets))).toThrow(/not supported/);
  });

  it('refuses a line that is cut in the middle', () => {
    const cut = Buffer.from(`${JSON.stringify(header)}\n${JSON.stringify(garages).slice(0, 20)}\n`);

    expect(() => parseBackup(cut)).toThrow(/Line 2/);
  });
});
