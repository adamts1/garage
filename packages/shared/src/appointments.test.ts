/**
 * These tests check what the data layer sends and what it reads.
 * supabase/tests/tenancy.mjs checks the rules of the database itself.
 */

import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_APPOINTMENT_COLOR,
  AppointmentStatus, cancelAppointment, createAppointment, draftToRow, linkAppointmentToTicket,
  listAppointments, rowToAppointment, setAppointmentStatus, updateAppointment, type AppointmentDraft,
} from './appointments';
import { setSupabaseClient } from './client';
import { createTicket } from './db';
import type { Ticket } from './types';

type Row = Record<string, unknown>;

interface Call {
  table: string;
  method: string;
  args: unknown[];
}

const savedRow: Row = {
  id: 'a1',
  starts_at: '2026-12-08T07:30:00+00:00',
  duration_minutes: 90,
  customer_id: 'c1',
  car_id: null,
  customer_name: 'דנה כהן',
  customer_phone: '050-1234567',
  plate: '12-345-67',
  description: 'טיפול',
  notes: null,
  worker_id: 'w1',
  status: 'arrived',
  color: '#4f7a5b',
  ticket_id: 't1',
  tickets: { key: 'GAR-7' },
  created_at: '2026-12-01T10:00:00+00:00',
  cancelled_at: null,
  cancel_reason: null,
};

/**
 * A client that records each call and answers each query with the same rows.
 * A chain is also a promise, because the real builder is one.
 */
function stubClient(rows: Row[] = [savedRow], rpcResult: unknown = null): Call[] {
  const calls: Call[] = [];

  const from = (table: string): unknown => {
    const chain: Record<string, unknown> = {};
    const record = (method: string) => (...args: unknown[]): unknown => {
      calls.push({ table, method, args });
      return chain;
    };

    for (const method of ['select', 'insert', 'update', 'eq', 'gte', 'lt', 'order', 'range']) {
      chain[method] = record(method);
    }
    chain.single = async (): Promise<unknown> => ({ data: rows[0] ?? null, error: null });
    chain.maybeSingle = async (): Promise<unknown> => ({ data: rows[0] ?? null, error: null });
    chain.then = (resolve: (value: unknown) => unknown): unknown =>
      Promise.resolve({ data: rows, error: null }).then(resolve);

    return chain;
  };

  const rpc = async (): Promise<unknown> => ({ data: rpcResult, error: null });
  setSupabaseClient({ from, rpc } as unknown as SupabaseClient);
  return calls;
}

function sent(calls: Call[], method: string): Row {
  const call: Call | undefined = calls.find((item: Call): boolean => item.method === method);
  return (call?.args[0] ?? {}) as Row;
}

const draft: AppointmentDraft = {
  startsAt: '2026-12-08T07:30:00.000Z',
  durationMinutes: 60,
  customerId: null,
  carId: null,
  customerName: '  דנה כהן ',
  customerPhone: ' ',
  plate: '12-345-67',
  description: '',
  notes: null,
  workerId: null,
  color: '#8d5b4c',
};

describe('reading a row', () => {
  it('maps the columns to the fields of an appointment', () => {
    expect(rowToAppointment(savedRow)).toEqual({
      id: 'a1',
      startsAt: '2026-12-08T07:30:00.000Z',
      durationMinutes: 90,
      customerId: 'c1',
      carId: null,
      customerName: 'דנה כהן',
      customerPhone: '050-1234567',
      plate: '12-345-67',
      description: 'טיפול',
      notes: null,
      workerId: 'w1',
      status: AppointmentStatus.Arrived,
      color: '#4f7a5b',
      ticketId: 't1',
      ticketKey: 'GAR-7',
      createdAt: '2026-12-01T10:00:00+00:00',
      cancelledAt: null,
      cancelReason: null,
    });
  });

  it('has no ticket key when no ticket is linked', () => {
    expect(rowToAppointment({ ...savedRow, ticket_id: null, tickets: null }).ticketKey).toBeNull();
  });

  it('shows the default colour for a row with no colour or with a value that is not a colour', () => {
    expect(rowToAppointment({ ...savedRow, color: null }).color).toBe(DEFAULT_APPOINTMENT_COLOR);
    expect(rowToAppointment({ ...savedRow, color: 'white' }).color).toBe(DEFAULT_APPOINTMENT_COLOR);
  });

  it('shows a status that it does not know as scheduled', () => {
    expect(rowToAppointment({ ...savedRow, status: 'rescheduled' }).status).toBe(AppointmentStatus.Scheduled);
  });
});

describe('writing a row', () => {
  it('trims the name and saves an empty text as null', () => {
    expect(draftToRow(draft)).toEqual({
      starts_at: '2026-12-08T07:30:00.000Z',
      duration_minutes: 60,
      customer_id: null,
      car_id: null,
      customer_name: 'דנה כהן',
      customer_phone: null,
      plate: '12-345-67',
      description: null,
      notes: null,
      worker_id: null,
      color: '#8d5b4c',
    });
  });

  it('sends only the fields of a patch', () => {
    expect(draftToRow({ durationMinutes: 30 })).toEqual({ duration_minutes: 30 });
  });

  it('never sends a garage, a status or a cancellation', () => {
    const columns: string[] = Object.keys(draftToRow(draft));
    expect(columns).not.toContain('garage_id');
    expect(columns).not.toContain('status');
    expect(columns).not.toContain('cancelled_at');
  });

  it('inserts the draft and gives back the saved appointment', async () => {
    const calls: Call[] = stubClient();
    const saved = await createAppointment(draft);

    expect(sent(calls, 'insert')).toMatchObject({ customer_name: 'דנה כהן' });
    expect(saved.id).toBe('a1');
  });

  it('updates one appointment by its id', async () => {
    const calls: Call[] = stubClient();
    await updateAppointment('a1', { notes: 'להתקשר' });

    expect(sent(calls, 'update')).toEqual({ notes: 'להתקשר' });
    expect(calls.find((call: Call): boolean => call.method === 'eq')?.args).toEqual(['id', 'a1']);
  });

  it('changes only the status', async () => {
    const calls: Call[] = stubClient();
    await setAppointmentStatus('a1', AppointmentStatus.NoShow);

    expect(sent(calls, 'update')).toEqual({ status: 'no_show' });
  });

  it('cancels with a reason, or with none', async () => {
    const withReason: Call[] = stubClient();
    await cancelAppointment('a1', '  הלקוח ביטל ');
    expect(sent(withReason, 'update')).toEqual({ status: 'cancelled', cancel_reason: 'הלקוח ביטל' });

    const noReason: Call[] = stubClient();
    await cancelAppointment('a1');
    expect(sent(noReason, 'update')).toEqual({ status: 'cancelled', cancel_reason: null });
  });
});

describe('the list of a range', () => {
  it('asks for the appointments that start in the range, in the order of time', async () => {
    const calls: Call[] = stubClient();
    const list = await listAppointments('2026-12-07T22:00:00.000Z', '2026-12-08T22:00:00.000Z');

    expect(calls.find((call: Call): boolean => call.method === 'gte')?.args)
      .toEqual(['starts_at', '2026-12-07T22:00:00.000Z']);
    expect(calls.find((call: Call): boolean => call.method === 'lt')?.args)
      .toEqual(['starts_at', '2026-12-08T22:00:00.000Z']);
    expect(calls.filter((call: Call): boolean => call.method === 'order').map((call: Call): unknown => call.args[0]))
      .toEqual(['starts_at', 'id']);
    expect(list.map((item) => item.id)).toEqual(['a1']);
  });
});

describe('the link to a ticket', () => {
  it('finds the ticket by its key and marks the appointment as arrived', async () => {
    const calls: Call[] = stubClient([{ id: 't9' }]);
    await linkAppointmentToTicket('a1', 'GAR-9');

    expect(calls[0]).toMatchObject({ table: 'tickets', method: 'select' });
    expect(sent(calls, 'update')).toEqual({ ticket_id: 't9', status: 'arrived' });
  });

  it('refuses a key that has no ticket', async () => {
    stubClient([]);
    await expect(linkAppointmentToTicket('a1', 'GAR-404')).rejects.toThrow('GAR-404');
  });

  const ticket = {
    k: 'GAR-1', st: 'todo', type: 'job', epic: 'service', prio: 'med', pts: 3, who: null, job: 'W-1',
    title: '', plate: '12-345-67', car: '', customer: 'דנה כהן', amount: 0, done: 0, subtasks: [], due: '-',
    flags: [],
  } as Ticket;

  it('links a new ticket that carries an appointment', async () => {
    const calls: Call[] = stubClient([{ id: 't9' }], { key: 'GAR-9', job: 'W-9' });
    const created = await createTicket({ ...ticket, appointmentId: 'a1' });

    expect(created.key).toBe('GAR-9');
    expect(sent(calls, 'update')).toEqual({ ticket_id: 't9', status: 'arrived' });
  });

  it('does not touch appointments for a ticket that has none', async () => {
    const calls: Call[] = stubClient([{ id: 't9' }], { key: 'GAR-9', job: 'W-9' });
    await createTicket(ticket);

    expect(calls.some((call: Call): boolean => call.table === 'appointments')).toBe(false);
  });

  it('still gives the key of the ticket when the link fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation((): void => {});
    stubClient([], { key: 'GAR-9', job: 'W-9' });

    await expect(createTicket({ ...ticket, appointmentId: 'a1' })).resolves.toMatchObject({ key: 'GAR-9' });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
