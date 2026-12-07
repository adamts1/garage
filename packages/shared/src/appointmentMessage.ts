/**
 * This file builds the WhatsApp reminder of an appointment.
 *
 * The text is in the language of the customer, and the two apps send the same
 * words. Thus the text is here and not in the translation file of an app.
 * See the head of waMessage.ts for the full reason.
 *
 * The function does not send. The app opens WhatsApp with the text typed in,
 * and a person presses send. An Edge Function can call the same function later
 * to send reminders automatically.
 */

import type { Appointment } from './appointments';
import { dayLabel, toJerusalem, weekdayOf } from './jerusalemTime';
import { rtlLines } from './rtlText';

/** The names of the days, from Sunday. The index is equal to weekdayOf. */
const WEEKDAY_NAMES: readonly string[] = [
  'יום ראשון', 'יום שני', 'יום שלישי', 'יום רביעי', 'יום חמישי', 'יום שישי', 'שבת',
];

export interface ReminderInput {
  appointment: Pick<Appointment, 'customerName' | 'startsAt' | 'plate'>;
  /** The name of the garage as the customer knows it. */
  garageName: string;
  /** The address from the letterhead of the garage. The line is left out when it is empty. */
  address?: string | null;
}

/**
 * The reminder as one text.
 * Each line starts with a Hebrew label, so a plate or an English name cannot turn the line around.
 */
export function appointmentReminder({ appointment, garageName, address }: ReminderInput): string {
  const { day, time } = toJerusalem(appointment.startsAt);
  const plate: string = (appointment.plate ?? '').trim();
  const place: string = (address ?? '').trim();
  const lines: string[] = [
    `שלום ${appointment.customerName.trim()},`,
    `תזכורת לתור שלך - ${garageName.trim()}`,
    '',
    `מועד: ${WEEKDAY_NAMES[weekdayOf(day)]}, ${dayLabel(day)} בשעה ${time}`,
  ];

  if (plate) {
    lines.push(`רכב: ${plate}`);
  }
  if (place) {
    lines.push(`כתובת: ${place}`);
  }

  lines.push('', 'נשמח לראותך.');
  return rtlLines(lines);
}
