/**
 * This file holds the logic of the appointment diary that is not a screen
 * and is not a query: ends, overlaps, days, and the layout of one day.
 *
 * Each function is pure. The web app and the phone app call the same ones,
 * so the two diaries agree.
 */

import { AppointmentStatus, type Appointment } from './appointments';
import { minutesOfTime, toJerusalem } from './jerusalemTime';
import type { Worker } from './types';

const MINUTE_MS = 60_000;
const MINUTES_IN_HOUR = 60;
const MINUTES_IN_DAY = 24 * MINUTES_IN_HOUR;

/** The start and the duration of an appointment. */
export interface TimeSlot {
  startsAt: string;
  durationMinutes: number;
}

function startMs(slot: TimeSlot): number {
  return new Date(slot.startsAt).getTime();
}

function endMs(slot: TimeSlot): number {
  return startMs(slot) + slot.durationMinutes * MINUTE_MS;
}

/** The instant at which the appointment ends, as an ISO string. */
export function appointmentEnd(slot: TimeSlot): string {
  return new Date(endMs(slot)).toISOString();
}

/**
 * A live appointment still takes its time in the diary.
 * A cancelled appointment and a no-show give their time back.
 */
export function isLiveAppointment(status: AppointmentStatus): boolean {
  return status === AppointmentStatus.Scheduled || status === AppointmentStatus.Arrived;
}

/** The appointments in the order of time. Equal starts keep a stable order by id. */
export function sortByStart(appointments: readonly Appointment[]): Appointment[] {
  return [...appointments].sort((first: Appointment, second: Appointment): number => {
    const difference: number = startMs(first) - startMs(second);
    return difference !== 0 ? difference : first.id.localeCompare(second.id);
  });
}

/** The appointment that a form is about to save. The id is null for a new one. */
export interface OverlapCandidate extends TimeSlot {
  id: string | null;
  workerId: string | null;
}

/**
 * The lane of an appointment is the thing that cannot be in two places at once.
 * Today the lane is the worker. A bay or a lift can become a lane later:
 * the caller then gives a different function.
 */
export type LaneOf = (item: { workerId: string | null }) => string | null;

export function workerLane(item: { workerId: string | null }): string | null {
  return item.workerId;
}

/**
 * The live appointments that share time and a lane with the candidate.
 *
 * An appointment that ends at 10:00 does not overlap one that starts at 10:00.
 * A candidate with no lane overlaps nothing, because nobody is double booked.
 */
export function overlapsOf(
  candidate: OverlapCandidate,
  appointments: readonly Appointment[],
  laneOf: LaneOf = workerLane,
): Appointment[] {
  const lane: string | null = laneOf(candidate);
  if (lane === null) {
    return [];
  }

  return sortByStart(appointments).filter((other: Appointment): boolean => {
    const isSame: boolean = other.id === candidate.id;
    const isInLane: boolean = laneOf(other) === lane;
    const isInTime: boolean = startMs(other) < endMs(candidate) && startMs(candidate) < endMs(other);

    return !isSame && isInLane && isInTime && isLiveAppointment(other.status);
  });
}

/** The appointments that start on this day in Israel, in the order of time. */
export function appointmentsOfDay(appointments: readonly Appointment[], day: string): Appointment[] {
  return sortByStart(appointments).filter(
    (appointment: Appointment): boolean => toJerusalem(appointment.startsAt).day === day,
  );
}

export interface DayGroup {
  day: string;
  appointments: Appointment[];
}

/** One group for each given day, in the given order. A day with no appointment has an empty group. */
export function groupByDay(appointments: readonly Appointment[], days: readonly string[]): DayGroup[] {
  return days.map((day: string): DayGroup => ({ day, appointments: appointmentsOfDay(appointments, day) }));
}

/** The place of one appointment on the hour axis of a day. */
export interface DayBlock {
  appointment: Appointment;
  /** The minutes from 00:00 in Israel to the start. */
  startMinute: number;
  /** The minutes from 00:00 to the end of the block on the screen. */
  endMinute: number;
  /** The column of the block, from 0. */
  column: number;
  /** The number of columns that share the width with this block. */
  columns: number;
}

/**
 * A block is never shorter than this on the screen.
 * A shorter block has no room for the name of the customer.
 */
export const MIN_BLOCK_MINUTES = 30;

function toBlock(appointment: Appointment): DayBlock {
  const startMinute: number = minutesOfTime(toJerusalem(appointment.startsAt).time);
  const shownMinutes: number = Math.max(appointment.durationMinutes, MIN_BLOCK_MINUTES);

  return {
    appointment,
    startMinute,
    endMinute: Math.min(startMinute + shownMinutes, MINUTES_IN_DAY),
    column: 0,
    columns: 1,
  };
}

/**
 * Gives each block of one group a column.
 * A block takes the first column that is free at its start.
 */
function placeGroup(group: DayBlock[]): DayBlock[] {
  const columnEnds: number[] = [];

  const placed: DayBlock[] = group.map((block: DayBlock): DayBlock => {
    const freeColumn: number = columnEnds.findIndex((end: number): boolean => end <= block.startMinute);
    const column: number = freeColumn === -1 ? columnEnds.length : freeColumn;
    columnEnds[column] = block.endMinute;

    return { ...block, column };
  });

  return placed.map((block: DayBlock): DayBlock => ({ ...block, columns: columnEnds.length }));
}

/**
 * The layout of the appointments of one day on an hour axis.
 *
 * Blocks that touch each other in time, directly or through other blocks,
 * are one group. The blocks of a group stand side by side and share the width.
 * A block that is alone in its time gets the full width.
 */
export function layoutDay(appointments: readonly Appointment[]): DayBlock[] {
  const blocks: DayBlock[] = sortByStart(appointments).map(toBlock);
  const laidOut: DayBlock[] = [];
  let group: DayBlock[] = [];
  let groupEnd = 0;

  for (const block of blocks) {
    if (group.length > 0 && block.startMinute >= groupEnd) {
      laidOut.push(...placeGroup(group));
      group = [];
    }

    group.push(block);
    groupEnd = Math.max(groupEnd, block.endMinute);
  }

  laidOut.push(...placeGroup(group));
  return laidOut;
}

/** The hours that the axis of a day shows: from startHour to endHour. */
export interface HourRange {
  startHour: number;
  endHour: number;
}

/**
 * The hours that the diary shows when no appointment is outside them.
 * This is the one place to change when a garage gets its own opening hours.
 */
export const DIARY_START_HOUR = 7;
export const DIARY_END_HOUR = 19;

/** The usual hours, made longer when a block starts before them or ends after them. */
export function dayHourRange(blocks: readonly DayBlock[]): HourRange {
  let startHour: number = DIARY_START_HOUR;
  let endHour: number = DIARY_END_HOUR;

  for (const block of blocks) {
    startHour = Math.min(startHour, Math.floor(block.startMinute / MINUTES_IN_HOUR));
    endHour = Math.max(endHour, Math.ceil(block.endMinute / MINUTES_IN_HOUR));
  }

  return { startHour, endHour };
}

/** The values that a new ticket takes from an appointment. */
export interface TicketPrefill {
  appointmentId: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  plate: string;
  /** The description of the work. It goes into the free text of the ticket. */
  details: string;
  /** The code of the worker, as a ticket keeps it. Null when nobody can be assigned. */
  workerCode: string | null;
}

/**
 * An appointment keeps the id of a worker, and a ticket keeps the code.
 * A worker who left the garage is not put on a new ticket.
 */
export function ticketPrefill(appointment: Appointment, workers: readonly Worker[]): TicketPrefill {
  const worker: Worker | undefined = workers.find(
    (candidate: Worker): boolean => candidate.id === appointment.workerId && candidate.active,
  );

  return {
    appointmentId: appointment.id,
    customerId: appointment.customerId,
    customerName: appointment.customerName,
    customerPhone: appointment.customerPhone ?? '',
    plate: appointment.plate ?? '',
    details: appointment.description ?? '',
    workerCode: worker?.code ?? null,
  };
}
