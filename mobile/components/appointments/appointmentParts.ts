/**
 * The parts of the appointment screens of the phone that are not a screen.
 * The values and the rules of the form itself are in @garage/shared.
 */

import { AppointmentFormProblem, AppointmentStatus, type TicketPrefill } from '@garage/shared';
import type { TicketForm } from '../tickets/newTicket';

/**
 * The two views of the diary.
 * The values are the ends of the translation keys.
 */
export enum ScheduleView {
  Day = 'day',
  Week = 'week',
}

/** The translation key of each status. The keys are written in full, so the key test finds them. */
export const STATUS_LABEL_KEYS: Record<AppointmentStatus, string> = {
  [AppointmentStatus.Scheduled]: 'appointments.status.scheduled',
  [AppointmentStatus.Arrived]: 'appointments.status.arrived',
  [AppointmentStatus.NoShow]: 'appointments.status.no_show',
  [AppointmentStatus.Cancelled]: 'appointments.status.cancelled',
};

/** The translation key of each day of the week. The index is equal to weekdayOf. */
export const WEEKDAY_KEYS: readonly string[] = [
  'appointments.weekdays.0',
  'appointments.weekdays.1',
  'appointments.weekdays.2',
  'appointments.weekdays.3',
  'appointments.weekdays.4',
  'appointments.weekdays.5',
  'appointments.weekdays.6',
];

/** The translation key of each problem of the form. */
export const PROBLEM_KEYS: Record<AppointmentFormProblem, string> = {
  [AppointmentFormProblem.Name]: 'appointments.problems.name',
  [AppointmentFormProblem.Day]: 'appointments.problems.day',
  [AppointmentFormProblem.Time]: 'appointments.problems.time',
  [AppointmentFormProblem.Duration]: 'appointments.problems.duration',
};

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * The time that a person typed, as HH:MM. Empty while the text is not a time.
 *
 * The phone has no time picker. Thus the field accepts the short forms that a
 * person types on a number pad: 9 is 09:00, 930 is 09:30, and 9.30 is 09:30.
 */
export function parseTime(typed: string): string {
  const text: string = typed.trim();
  const withSeparator: RegExpMatchArray | null = /^(\d{1,2})[:.](\d{2})$/.exec(text);
  const digitsOnly: RegExpMatchArray | null = /^(\d{1,2})(\d{2})?$/.exec(text);
  const match: RegExpMatchArray | null = withSeparator ?? digitsOnly;
  if (!match) {
    return '';
  }

  const hours: number = Number(match[1]);
  const minutes: number = Number(match[2] ?? '0');
  if (hours > 23 || minutes > 59) {
    return '';
  }

  return `${pad(hours)}:${pad(minutes)}`;
}

/** The values that the new-ticket form of the phone takes from an appointment. */
export function prefillToTicketForm(prefill: TicketPrefill): Partial<TicketForm> {
  return {
    customerId: prefill.customerId,
    customerName: prefill.customerName,
    customerPhone: prefill.customerPhone,
    licensePlate: prefill.plate,
    details: prefill.details,
  };
}
