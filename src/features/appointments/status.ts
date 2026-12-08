import { AppointmentStatus } from '@garage/shared';
import type { PillTone } from '../../components/Pill';

/**
 * The translation key of each status.
 * The keys are written in full, so that the key test can find them.
 */
export const STATUS_LABEL_KEYS: Record<AppointmentStatus, string> = {
  [AppointmentStatus.Scheduled]: 'appointments.status.scheduled',
  [AppointmentStatus.Arrived]: 'appointments.status.arrived',
  [AppointmentStatus.NoShow]: 'appointments.status.no_show',
  [AppointmentStatus.Cancelled]: 'appointments.status.cancelled',
};

/** The colour of the pill of each status. */
export const STATUS_TONES: Record<AppointmentStatus, PillTone> = {
  [AppointmentStatus.Scheduled]: 'neutral',
  [AppointmentStatus.Arrived]: 'ok',
  [AppointmentStatus.NoShow]: 'warn',
  [AppointmentStatus.Cancelled]: 'danger',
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

/** The address of the diary on one day, on the hour axis, with one appointment open. */
export function schedulePath(day: string, openId?: string): string {
  const query: URLSearchParams = new URLSearchParams({ day, view: 'day' });
  if (openId) {
    query.set('open', openId);
  }

  return `/schedule?${query.toString()}`;
}
