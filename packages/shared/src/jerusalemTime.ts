/**
 * This file is the only place that knows the time zone of the garages.
 *
 * The database keeps an instant. A garage reads and types a day and a time on
 * the clock of Israel. The functions here change one into the other.
 *
 * The file does not use Intl. The JavaScript engine of the phone app does not
 * give all of Intl on all devices, and a wrong hour in a diary is a customer
 * who comes at the wrong time. Thus the file holds the rule itself, and the
 * test compares the rule with Intl for each hour of eleven years.
 *
 * The rule is the law of Israel from 2013:
 * - Summer time starts on the Friday before the last Sunday of March, at 02:00.
 * - Summer time ends on the last Sunday of October, at 02:00.
 */

export const JERUSALEM_TIME_ZONE = 'Asia/Jerusalem';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const WINTER_OFFSET_MINUTES = 120;
const SUMMER_OFFSET_MINUTES = 180;
const MARCH = 2;
const OCTOBER = 9;
const DAYS_IN_WEEK = 7;

/** A day and a time on the clock of Israel. */
export interface JerusalemTime {
  /** The day as YYYY-MM-DD. */
  day: string;
  /** The time as HH:MM, from 00:00 to 23:59. */
  time: string;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function lastSundayOfMonth(year: number, monthIndex: number): number {
  const lastDay: Date = new Date(Date.UTC(year, monthIndex + 1, 0));
  return lastDay.getUTCDate() - lastDay.getUTCDay();
}

/**
 * The start is 02:00 on the winter clock, which is 00:00 UTC.
 */
function summerTimeStart(year: number): number {
  return Date.UTC(year, MARCH, lastSundayOfMonth(year, MARCH) - 2, 0, 0);
}

/**
 * The end is 02:00 on the summer clock, which is 23:00 UTC of the day before.
 */
function summerTimeEnd(year: number): number {
  return Date.UTC(year, OCTOBER, lastSundayOfMonth(year, OCTOBER), -1, 0);
}

/** The minutes that the clock of Israel is ahead of UTC at this instant. */
export function jerusalemOffsetMinutes(instantMs: number): number {
  const year: number = new Date(instantMs).getUTCFullYear();
  const isSummerTime: boolean = instantMs >= summerTimeStart(year) && instantMs < summerTimeEnd(year);
  return isSummerTime ? SUMMER_OFFSET_MINUTES : WINTER_OFFSET_MINUTES;
}

/** The day and the time in Israel at this instant. */
export function toJerusalem(instant: string | number | Date): JerusalemTime {
  const instantMs: number = new Date(instant).getTime();
  const shifted: Date = new Date(instantMs + jerusalemOffsetMinutes(instantMs) * MINUTE_MS);

  return {
    day: `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`,
    time: `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`,
  };
}

/** True for a real day in the form YYYY-MM-DD. */
export function isDay(value: string): boolean {
  const match: RegExpMatchArray | null = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }

  const parsed: Date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return parsed.toISOString().slice(0, 10) === value;
}

/** True for a time in the form HH:MM, from 00:00 to 23:59. */
export function isTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function dayToUtcMs(day: string): number {
  const [year, month, date] = day.split('-').map(Number);
  return Date.UTC(year, month - 1, date);
}

function utcMsToDay(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

/** The minutes from 00:00 to this time. */
export function minutesOfTime(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

/** The time that is this number of minutes after 00:00. */
export function timeOfMinutes(minutes: number): string {
  const inDay: number = ((minutes % (24 * 60)) + 24 * 60) % (24 * 60);
  return `${pad(Math.floor(inDay / 60))}:${pad(inDay % 60)}`;
}

/**
 * The instant of a day and a time in Israel, as an ISO string.
 *
 * Two days in a year are special:
 * - In March one hour does not occur. A time in that hour moves one hour ahead.
 * - In October one hour occurs twice. The function gives the first of the two.
 */
export function fromJerusalem(day: string, time: string): string {
  const wallClockMs: number = dayToUtcMs(day) + minutesOfTime(time) * MINUTE_MS;

  for (const offset of [SUMMER_OFFSET_MINUTES, WINTER_OFFSET_MINUTES]) {
    const candidateMs: number = wallClockMs - offset * MINUTE_MS;
    if (jerusalemOffsetMinutes(candidateMs) === offset) {
      return new Date(candidateMs).toISOString();
    }
  }

  return new Date(wallClockMs - WINTER_OFFSET_MINUTES * MINUTE_MS).toISOString();
}

/** The day that is this number of days after the given day. */
export function shiftDay(day: string, delta: number): string {
  return utcMsToDay(dayToUtcMs(day) + delta * DAY_MS);
}

/** The day of the week: 0 is Sunday and 6 is Saturday. */
export function weekdayOf(day: string): number {
  return new Date(dayToUtcMs(day)).getUTCDay();
}

/** The Sunday that starts the week of this day. */
export function weekStart(day: string): string {
  return shiftDay(day, -weekdayOf(day));
}

/** The seven days of the week of this day, from Sunday to Saturday. */
export function weekDays(day: string): string[] {
  const sunday: string = weekStart(day);
  return Array.from({ length: DAYS_IN_WEEK }, (_unused: unknown, index: number): string => shiftDay(sunday, index));
}

/**
 * The weeks that hold a month (YYYY-MM), each as seven days from Sunday.
 * The first week and the last week can hold days of the months next to it,
 * so a calendar draws full rows.
 */
export function monthWeeks(month: string): string[][] {
  const weeks: string[][] = [];
  let sunday: string = weekStart(`${month}-01`);

  while (weeks.length === 0 || sunday.startsWith(month)) {
    weeks.push(weekDays(sunday));
    sunday = shiftDay(sunday, DAYS_IN_WEEK);
  }

  return weeks;
}

/** The day in Israel now. */
export function todayInJerusalem(now: Date = new Date()): string {
  return toJerusalem(now).day;
}

/** The instants that hold a run of days: from the start of the first day to the end of the last. */
export interface InstantRange {
  from: string;
  /** The first instant after the range. */
  to: string;
}

/** The range of instants of the days from firstDay to lastDay. */
export function daysRange(firstDay: string, lastDay: string = firstDay): InstantRange {
  return {
    from: fromJerusalem(firstDay, '00:00'),
    to: fromJerusalem(shiftDay(lastDay, 1), '00:00'),
  };
}

/** The day as people write it in Israel: 8.12.2026. */
export function dayLabel(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return `${date}.${month}.${year}`;
}

/** The day without its year: 8.12. */
export function shortDayLabel(day: string): string {
  const [, month, date] = day.split('-').map(Number);
  return `${date}.${month}`;
}
