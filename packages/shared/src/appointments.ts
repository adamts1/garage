/**
 * This file is the data layer of the appointment diary.
 *
 * The apps read and write the appointments table directly. Row level security
 * keeps each garage in its own rows, and the column default sets the garage.
 * Thus no function here takes or sends a garage id.
 *
 * See supabase/migrations/20261207100000_appointments.sql.
 */

import { getClient } from './client';
import { fetchAll } from './paging';
import { watchChanges } from './realtime';

/**
 * The state of one appointment.
 * The values are equal to the text in appointments.status.
 */
export enum AppointmentStatus {
  Scheduled = 'scheduled',
  Arrived = 'arrived',
  NoShow = 'no_show',
  Cancelled = 'cancelled',
}

/** A new appointment has this duration until a person changes it. */
export const DEFAULT_APPOINTMENT_MINUTES = 60;

/** The durations that the forms offer as one press. */
export const APPOINTMENT_DURATIONS: readonly number[] = [30, 60, 90, 120];

/**
 * The colours that a person can give to an appointment, as #rrggbb.
 * They are the colours of the worker chips, so the diary and the board look like one product.
 * Each colour is dark enough for white text.
 */
export const APPOINTMENT_COLORS: readonly string[] = [
  '#1d2d44', '#3e5c76', '#4f7a5b', '#748cab', '#8d5b4c', '#6b4f7a', '#a5763f', '#41707e',
];

/** A new appointment has this colour until a person picks another one. */
export const DEFAULT_APPOINTMENT_COLOR = '#3e5c76';

/** The text on an appointment colour. */
export const APPOINTMENT_TEXT_COLOR = '#ffffff';

/** The form that the database accepts for a colour. */
const COLOR_FORMAT = /^#[0-9a-f]{6}$/;

/** The limits that the database enforces on a duration. */
export const MIN_APPOINTMENT_MINUTES = 5;
export const MAX_APPOINTMENT_MINUTES = 1440;

export interface Appointment {
  id: string;
  /** The instant at which the appointment starts, as an ISO string. */
  startsAt: string;
  durationMinutes: number;
  /** The customer record, when the appointment is for a known customer. */
  customerId: string | null;
  /** The car record, when the plate is of a known car. */
  carId: string | null;
  customerName: string;
  customerPhone: string | null;
  plate: string | null;
  description: string | null;
  notes: string | null;
  /** The id of the row in garage_workers. Null when nobody is assigned. */
  workerId: string | null;
  status: AppointmentStatus;
  /** The colour of the appointment in the diary, as #rrggbb. */
  color: string;
  /** The ticket that the staff opened from this appointment. */
  ticketId: string | null;
  /** The key of that ticket, for example GAR-12. The apps open a ticket by its key. */
  ticketKey: string | null;
  createdAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
}

/** The fields that a person sets on an appointment. */
export interface AppointmentDraft {
  startsAt: string;
  durationMinutes: number;
  customerId: string | null;
  carId: string | null;
  customerName: string;
  customerPhone: string | null;
  plate: string | null;
  description: string | null;
  notes: string | null;
  workerId: string | null;
  color: string;
}

type Row = Record<string, unknown>;

/** The appointment and the key of its ticket. */
const APPOINTMENT_COLUMNS = '*, tickets(key)';

function readText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null;
}

function toAppointmentStatus(value: unknown): AppointmentStatus {
  const known: AppointmentStatus | undefined = Object.values(AppointmentStatus)
    .find((status: AppointmentStatus): boolean => status === value);

  /** A value that this build does not know is shown as a live appointment, not hidden. */
  return known ?? AppointmentStatus.Scheduled;
}

/** A row with no colour, or with a value that is not a colour, shows the default colour. */
function readColor(value: unknown): string {
  return typeof value === 'string' && COLOR_FORMAT.test(value) ? value : DEFAULT_APPOINTMENT_COLOR;
}

function readTicketKey(value: unknown): string | null {
  return isRow(value) ? readText(value.key) : null;
}

export function rowToAppointment(row: Row): Appointment {
  return {
    id: String(row.id),
    startsAt: new Date(String(row.starts_at)).toISOString(),
    durationMinutes: Number(row.duration_minutes) || DEFAULT_APPOINTMENT_MINUTES,
    customerId: readText(row.customer_id),
    carId: readText(row.car_id),
    customerName: readText(row.customer_name) ?? '',
    customerPhone: readText(row.customer_phone),
    plate: readText(row.plate),
    description: readText(row.description),
    notes: readText(row.notes),
    workerId: readText(row.worker_id),
    status: toAppointmentStatus(row.status),
    color: readColor(row.color),
    ticketId: readText(row.ticket_id),
    ticketKey: readTicketKey(row.tickets),
    createdAt: String(row.created_at ?? ''),
    cancelledAt: readText(row.cancelled_at),
    cancelReason: readText(row.cancel_reason),
  };
}

/** An empty text is saved as null, as each other optional column is. */
function textOrNull(value: string | null): string | null {
  const trimmed: string = (value ?? '').trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Only the fields that the caller gives go into the row.
 * Thus an update of one field does not write null into the others.
 */
export function draftToRow(draft: Partial<AppointmentDraft>): Row {
  const row: Row = {};

  if (draft.startsAt !== undefined) {
    row.starts_at = draft.startsAt;
  }
  if (draft.durationMinutes !== undefined) {
    row.duration_minutes = draft.durationMinutes;
  }
  if (draft.customerId !== undefined) {
    row.customer_id = draft.customerId;
  }
  if (draft.carId !== undefined) {
    row.car_id = draft.carId;
  }
  if (draft.customerName !== undefined) {
    row.customer_name = draft.customerName.trim();
  }
  if (draft.customerPhone !== undefined) {
    row.customer_phone = textOrNull(draft.customerPhone);
  }
  if (draft.plate !== undefined) {
    row.plate = textOrNull(draft.plate);
  }
  if (draft.description !== undefined) {
    row.description = textOrNull(draft.description);
  }
  if (draft.notes !== undefined) {
    row.notes = textOrNull(draft.notes);
  }
  if (draft.workerId !== undefined) {
    row.worker_id = draft.workerId;
  }
  if (draft.color !== undefined) {
    row.color = draft.color;
  }

  return row;
}

/**
 * The appointments that start in the range, in the order of time.
 * fromIso is in the range and toIso is the first instant after it.
 */
export async function listAppointments(fromIso: string, toIso: string): Promise<Appointment[]> {
  const rows: Row[] = await fetchAll<Row>((from: number, to: number) =>
    getClient()
      .from('appointments')
      .select(APPOINTMENT_COLUMNS)
      .gte('starts_at', fromIso)
      .lt('starts_at', toIso)
      .order('starts_at')
      .order('id')
      .range(from, to));

  return rows.map(rowToAppointment);
}

export async function getAppointment(id: string): Promise<Appointment | null> {
  const { data, error } = await getClient()
    .from('appointments')
    .select(APPOINTMENT_COLUMNS)
    .eq('id', id)
    .maybeSingle();
  if (error) {
    throw error;
  }

  return isRow(data) ? rowToAppointment(data) : null;
}

export async function createAppointment(draft: AppointmentDraft): Promise<Appointment> {
  const { data, error } = await getClient()
    .from('appointments')
    .insert(draftToRow(draft))
    .select(APPOINTMENT_COLUMNS)
    .single();
  if (error) {
    throw error;
  }

  return rowToAppointment(data as Row);
}

async function writeAppointment(id: string, row: Row): Promise<Appointment> {
  const { data, error } = await getClient()
    .from('appointments')
    .update(row)
    .eq('id', id)
    .select(APPOINTMENT_COLUMNS)
    .single();
  if (error) {
    throw error;
  }

  return rowToAppointment(data as Row);
}

export async function updateAppointment(id: string, patch: Partial<AppointmentDraft>): Promise<Appointment> {
  return writeAppointment(id, draftToRow(patch));
}

/**
 * Moves an appointment between scheduled, arrived and no-show.
 * Use cancelAppointment to cancel, because a cancellation can have a reason.
 */
export async function setAppointmentStatus(id: string, status: AppointmentStatus): Promise<Appointment> {
  return writeAppointment(id, { status });
}

/**
 * An appointment is never deleted. The database refuses a delete.
 * The database stamps the time and the person of the cancellation.
 */
export async function cancelAppointment(id: string, reason?: string): Promise<Appointment> {
  return writeAppointment(id, {
    status: AppointmentStatus.Cancelled,
    cancel_reason: textOrNull(reason ?? null),
  });
}

/**
 * Records that the ticket with this key was opened from the appointment.
 * The customer is in the garage when a ticket is opened. Thus the status
 * becomes arrived.
 */
export async function linkAppointmentToTicket(id: string, ticketKey: string): Promise<void> {
  const client = getClient();
  const { data, error } = await client.from('tickets').select('id').eq('key', ticketKey).maybeSingle();
  if (error) {
    throw error;
  }

  const ticketId: string | null = isRow(data) ? readText(data.id) : null;
  if (!ticketId) {
    throw new Error(`ticket ${ticketKey} was not found`);
  }

  const { error: linkError } = await client
    .from('appointments')
    .update({ ticket_id: ticketId, status: AppointmentStatus.Arrived })
    .eq('id', id);
  if (linkError) {
    throw linkError;
  }
}

/**
 * Calls onChange when an appointment of this garage is added or changed.
 * There is no delete event, because an appointment is never deleted.
 */
export function subscribeToAppointments(onChange: () => void): () => void {
  return watchChanges('appointments', [{ table: 'appointments', events: ['INSERT', 'UPDATE'] }], onChange);
}
