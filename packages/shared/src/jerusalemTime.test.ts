/**
 * The rule in jerusalemTime.ts stands in for Intl.
 * Thus the first test compares the two for each hour of eleven years.
 */

import { describe, expect, it } from 'vitest';
import {
  JERUSALEM_TIME_ZONE, dayLabel, daysRange, fromJerusalem, isDay, isTime, jerusalemOffsetMinutes,
  minutesOfTime, monthWeeks, shiftDay, shortDayLabel, timeOfMinutes, toJerusalem, todayInJerusalem,
  weekDays, weekStart, weekdayOf,
} from './jerusalemTime';

const HOUR_MS = 60 * 60 * 1000;

const intlClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: JERUSALEM_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

function intlOffsetMinutes(instantMs: number): number {
  const parts: Record<string, number> = {};
  for (const part of intlClock.formatToParts(new Date(instantMs))) {
    parts[part.type] = Number(part.value);
  }

  const wallClockMs: number = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return (wallClockMs - instantMs) / 60_000;
}

describe('the clock of Israel', () => {
  it('agrees with Intl for each hour from 2025 to 2035', () => {
    const start: number = Date.UTC(2025, 0, 1);
    const end: number = Date.UTC(2036, 0, 1);
    const wrong: string[] = [];

    for (let instantMs = start; instantMs < end; instantMs += HOUR_MS) {
      if (jerusalemOffsetMinutes(instantMs) !== intlOffsetMinutes(instantMs)) {
        wrong.push(new Date(instantMs).toISOString());
      }
    }

    expect(wrong).toEqual([]);
  });

  it('reads an instant as a day and a time in Israel', () => {
    expect(toJerusalem('2026-12-08T07:30:00Z')).toEqual({ day: '2026-12-08', time: '09:30' });
    expect(toJerusalem('2026-07-01T07:30:00Z')).toEqual({ day: '2026-07-01', time: '10:30' });
  });

  it('puts a late evening in UTC on the next day in Israel', () => {
    expect(toJerusalem('2026-12-08T22:30:00Z')).toEqual({ day: '2026-12-09', time: '00:30' });
  });

  it('turns a day and a time in Israel into an instant', () => {
    expect(fromJerusalem('2026-12-08', '09:30')).toBe('2026-12-08T07:30:00.000Z');
    expect(fromJerusalem('2026-07-01', '10:30')).toBe('2026-07-01T07:30:00.000Z');
  });

  it('gives back the same day and time after a round trip', () => {
    for (const day of ['2026-01-15', '2026-03-27', '2026-03-28', '2026-06-30', '2026-10-25', '2026-10-26']) {
      for (const time of ['00:00', '03:30', '08:15', '12:00', '23:45']) {
        expect(toJerusalem(fromJerusalem(day, time))).toEqual({ day, time });
      }
    }
  });

  it('moves a time in the hour that does not occur one hour ahead', () => {
    /** Summer time of 2026 starts on Friday 27 March at 02:00. */
    expect(toJerusalem(fromJerusalem('2026-03-27', '02:30'))).toEqual({ day: '2026-03-27', time: '03:30' });
  });

  it('gives the first of the two when an hour occurs twice', () => {
    /** Summer time of 2026 ends on Sunday 25 October at 02:00. */
    expect(fromJerusalem('2026-10-25', '01:30')).toBe('2026-10-24T22:30:00.000Z');
  });
});

describe('days and weeks', () => {
  it('starts the week on Sunday', () => {
    expect(weekdayOf('2026-12-06')).toBe(0);
    expect(weekStart('2026-12-08')).toBe('2026-12-06');
    expect(weekStart('2026-12-06')).toBe('2026-12-06');
    expect(weekStart('2026-12-12')).toBe('2026-12-06');
  });

  it('lists the seven days from Sunday to Saturday', () => {
    expect(weekDays('2026-12-31')).toEqual([
      '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02',
    ]);
  });

  it('moves a day across a month and across a clock change', () => {
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDay('2026-03-27', 1)).toBe('2026-03-28');
    expect(shiftDay('2026-10-25', 7)).toBe('2026-11-01');
  });

  it('gives a day of 23 hours in March and of 25 hours in October', () => {
    const hours = (day: string): number => {
      const range = daysRange(day);
      return (new Date(range.to).getTime() - new Date(range.from).getTime()) / HOUR_MS;
    };

    expect(hours('2026-12-08')).toBe(24);
    expect(hours('2026-03-27')).toBe(23);
    expect(hours('2026-10-25')).toBe(25);
  });

  it('gives the range of a week from the first midnight to the last', () => {
    expect(daysRange('2026-12-06', '2026-12-12')).toEqual({
      from: '2026-12-05T22:00:00.000Z',
      to: '2026-12-12T22:00:00.000Z',
    });
  });

  it('takes today from the clock of Israel and not from UTC', () => {
    expect(todayInJerusalem(new Date('2026-12-08T22:30:00Z'))).toBe('2026-12-09');
  });
});

describe('the weeks of a month', () => {
  it('gives the weeks of a month as full rows from Sunday', () => {
    const weeks: string[][] = monthWeeks('2026-12');

    expect(weeks).toHaveLength(5);
    expect(weeks[0]).toEqual([
      '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05',
    ]);
    expect(weeks[4][6]).toBe('2027-01-02');
  });

  it('gives four rows for a February that starts on Sunday, and six for a long month that starts late', () => {
    expect(monthWeeks('2026-02')).toHaveLength(4);
    expect(monthWeeks('2026-08')).toHaveLength(6);
  });

  it('does not add a row when the month ends on Saturday', () => {
    const weeks: string[][] = monthWeeks('2026-10');

    expect(weeks[weeks.length - 1][6]).toBe('2026-10-31');
  });
});

describe('text forms', () => {
  it('accepts only a real day', () => {
    expect(isDay('2026-12-08')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('8.12.2026')).toBe(false);
  });

  it('accepts only a time of the day', () => {
    expect(isTime('09:30')).toBe(true);
    expect(isTime('24:00')).toBe(false);
    expect(isTime('9:30')).toBe(false);
  });

  it('changes a time to minutes and back', () => {
    expect(minutesOfTime('09:30')).toBe(570);
    expect(timeOfMinutes(570)).toBe('09:30');
    expect(timeOfMinutes(24 * 60 + 15)).toBe('00:15');
  });

  it('writes a day as people write it in Israel', () => {
    expect(dayLabel('2026-12-08')).toBe('8.12.2026');
    expect(shortDayLabel('2026-12-08')).toBe('8.12');
  });
});
