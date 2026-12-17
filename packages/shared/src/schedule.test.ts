import { describe, expect, it } from 'vitest';
import { AppointmentStatus, type Appointment } from './appointments';
import { fromJerusalem } from './jerusalemTime';
import {
  DIARY_END_HOUR, DIARY_START_HOUR, MIN_BLOCK_MINUTES, appointmentEnd, appointmentsOfDay, dayHourRange,
  groupByDay, isLiveAppointment, layoutDay, overlapsOf, sortByStart, ticketPrefill, type DayBlock,
} from './schedule';
import type { Worker } from './types';

const DAY = '2026-12-08';

function appointment(id: string, time: string, over: Partial<Appointment> = {}): Appointment {
  return {
    id,
    startsAt: fromJerusalem(DAY, time),
    durationMinutes: 60,
    customerId: null,
    carId: null,
    customerName: `לקוח ${id}`,
    customerPhone: null,
    plate: null,
    description: null,
    notes: null,
    workerId: 'worker-1',
    status: AppointmentStatus.Scheduled,
    color: '#3e5c76',
    ticketId: null,
    ticketKey: null,
    createdAt: '',
    cancelledAt: null,
    cancelReason: null,
    ...over,
  };
}

function ids(appointments: Appointment[]): string[] {
  return appointments.map((item: Appointment): string => item.id);
}

describe('the end of an appointment', () => {
  it('is the start plus the duration', () => {
    expect(appointmentEnd(appointment('a', '09:30', { durationMinutes: 90 }))).toBe(fromJerusalem(DAY, '11:00'));
  });
});

describe('the order of appointments', () => {
  it('is the order of time, and the id decides between equal starts', () => {
    const list: Appointment[] = [appointment('c', '10:00'), appointment('b', '09:00'), appointment('a', '10:00')];
    expect(ids(sortByStart(list))).toEqual(['b', 'a', 'c']);
  });

  it('does not change the list that it gets', () => {
    const list: Appointment[] = [appointment('b', '10:00'), appointment('a', '09:00')];
    sortByStart(list);
    expect(ids(list)).toEqual(['b', 'a']);
  });
});

describe('live appointments', () => {
  it('counts scheduled and arrived, and not no-show or cancelled', () => {
    expect(isLiveAppointment(AppointmentStatus.Scheduled)).toBe(true);
    expect(isLiveAppointment(AppointmentStatus.Arrived)).toBe(true);
    expect(isLiveAppointment(AppointmentStatus.NoShow)).toBe(false);
    expect(isLiveAppointment(AppointmentStatus.Cancelled)).toBe(false);
  });
});

describe('overlaps of the same worker', () => {
  const candidate = { id: null, startsAt: fromJerusalem(DAY, '10:00'), durationMinutes: 60, workerId: 'worker-1' };

  it('finds an appointment that shares time with the candidate', () => {
    const others: Appointment[] = [appointment('before', '08:00'), appointment('inside', '10:30')];
    expect(ids(overlapsOf(candidate, others))).toEqual(['inside']);
  });

  it('finds an appointment that starts before and ends inside', () => {
    expect(ids(overlapsOf(candidate, [appointment('early', '09:30')]))).toEqual(['early']);
  });

  it('finds an appointment that holds the candidate fully', () => {
    const long: Appointment = appointment('long', '08:00', { durationMinutes: 240 });
    expect(ids(overlapsOf(candidate, [long]))).toEqual(['long']);
  });

  it('does not count an appointment that ends when the candidate starts', () => {
    expect(overlapsOf(candidate, [appointment('touching', '09:00')])).toEqual([]);
  });

  it('does not count an appointment that starts when the candidate ends', () => {
    expect(overlapsOf(candidate, [appointment('touching', '11:00')])).toEqual([]);
  });

  it('does not count another worker', () => {
    expect(overlapsOf(candidate, [appointment('other', '10:00', { workerId: 'worker-2' })])).toEqual([]);
  });

  it('does not count an appointment with no worker', () => {
    expect(overlapsOf(candidate, [appointment('nobody', '10:00', { workerId: null })])).toEqual([]);
  });

  it('finds nothing for a candidate with no worker', () => {
    expect(overlapsOf({ ...candidate, workerId: null }, [appointment('a', '10:00', { workerId: null })])).toEqual([]);
  });

  it('does not count a cancelled appointment or a no-show', () => {
    const others: Appointment[] = [
      appointment('cancelled', '10:00', { status: AppointmentStatus.Cancelled }),
      appointment('missed', '10:00', { status: AppointmentStatus.NoShow }),
      appointment('here', '10:00', { status: AppointmentStatus.Arrived }),
    ];
    expect(ids(overlapsOf(candidate, others))).toEqual(['here']);
  });

  it('does not count the appointment that is being edited', () => {
    const saved: Appointment = appointment('self', '10:00');
    expect(overlapsOf({ ...candidate, id: 'self' }, [saved])).toEqual([]);
  });

  it('can use a different lane', () => {
    const byPlate = (): string => 'one-lift';
    expect(ids(overlapsOf(candidate, [appointment('other', '10:00', { workerId: 'worker-2' })], byPlate)))
      .toEqual(['other']);
  });
});

describe('days', () => {
  const late: Appointment = appointment('late', '23:30');
  const nextDay: Appointment = { ...appointment('next', '00:00'), startsAt: fromJerusalem('2026-12-09', '00:30') };
  const morning: Appointment = appointment('morning', '08:00');

  it('puts an appointment on its day in Israel, also late in the evening', () => {
    expect(ids(appointmentsOfDay([late, nextDay, morning], DAY))).toEqual(['morning', 'late']);
    expect(ids(appointmentsOfDay([late, nextDay, morning], '2026-12-09'))).toEqual(['next']);
  });

  it('gives one group for each day, also for an empty day', () => {
    const groups = groupByDay([late, nextDay, morning], ['2026-12-07', DAY, '2026-12-09']);
    expect(groups.map((group) => [group.day, ids(group.appointments)])).toEqual([
      ['2026-12-07', []],
      [DAY, ['morning', 'late']],
      ['2026-12-09', ['next']],
    ]);
  });
});

describe('the layout of a day', () => {
  function place(blocks: DayBlock[]): Record<string, string> {
    const placed: Record<string, string> = {};
    for (const block of blocks) {
      placed[block.appointment.id] = `${block.column + 1}/${block.columns}`;
    }
    return placed;
  }

  it('gives the full width to an appointment that is alone in its time', () => {
    const blocks: DayBlock[] = layoutDay([appointment('a', '08:00'), appointment('b', '09:00')]);
    expect(place(blocks)).toEqual({ a: '1/1', b: '1/1' });
  });

  it('counts the minutes from midnight in Israel', () => {
    const [block] = layoutDay([appointment('a', '08:30', { durationMinutes: 90 })]);
    expect([block.startMinute, block.endMinute]).toEqual([510, 600]);
  });

  it('puts two appointments at the same time side by side', () => {
    const blocks: DayBlock[] = layoutDay([appointment('a', '10:00'), appointment('b', '10:00')]);
    expect(place(blocks)).toEqual({ a: '1/2', b: '2/2' });
  });

  it('uses a free column again inside one group', () => {
    const blocks: DayBlock[] = layoutDay([
      appointment('long', '09:00', { durationMinutes: 180 }),
      appointment('first', '09:00'),
      appointment('second', '10:00'),
    ]);
    expect(place(blocks)).toEqual({ first: '1/2', long: '2/2', second: '1/2' });
  });

  it('starts a new group after a gap', () => {
    const blocks: DayBlock[] = layoutDay([
      appointment('a', '08:00'), appointment('b', '08:30'), appointment('c', '12:00'),
    ]);
    expect(place(blocks)).toEqual({ a: '1/2', b: '2/2', c: '1/1' });
  });

  it('keeps a short appointment tall enough to read', () => {
    const [block] = layoutDay([appointment('a', '08:00', { durationMinutes: 5 })]);
    expect(block.endMinute - block.startMinute).toBe(MIN_BLOCK_MINUTES);
  });

  it('stops a block at midnight', () => {
    const [block] = layoutDay([appointment('a', '23:30', { durationMinutes: 120 })]);
    expect(block.endMinute).toBe(24 * 60);
  });

  it('gives an empty layout for an empty day', () => {
    expect(layoutDay([])).toEqual([]);
  });
});

describe('the hours of a day', () => {
  it('shows the usual hours when all appointments are inside them', () => {
    expect(dayHourRange(layoutDay([appointment('a', '10:00')])))
      .toEqual({ startHour: DIARY_START_HOUR, endHour: DIARY_END_HOUR });
    expect(dayHourRange([])).toEqual({ startHour: DIARY_START_HOUR, endHour: DIARY_END_HOUR });
  });

  it('starts earlier and ends later when an appointment is outside them', () => {
    const blocks: DayBlock[] = layoutDay([
      appointment('early', '05:30'), appointment('late', '19:30', { durationMinutes: 90 }),
    ]);
    expect(dayHourRange(blocks)).toEqual({ startHour: 5, endHour: 21 });
  });
});

describe('a ticket from an appointment', () => {
  const worker = (over: Partial<Worker>): Worker => ({
    id: 'worker-1', code: 'dk', name: 'דני', initials: 'דכ', color: '#000', position: 0, active: true, userId: null,
    avatarPath: null, avatarUpdatedAt: null,
    ...over,
  });

  const booked: Appointment = appointment('a', '09:00', {
    customerId: 'customer-1',
    customerName: 'דנה כהן',
    customerPhone: '050-1234567',
    plate: '12-345-67',
    description: 'טיפול 30,000',
    notes: 'להתקשר לפני',
  });

  it('carries the customer, the plate and the description', () => {
    expect(ticketPrefill(booked, [worker({})])).toEqual({
      appointmentId: 'a',
      customerId: 'customer-1',
      customerName: 'דנה כהן',
      customerPhone: '050-1234567',
      plate: '12-345-67',
      details: 'טיפול 30,000',
      workerCode: 'dk',
    });
  });

  it('gives empty text and not null for a missing phone, plate or description', () => {
    const bare: Appointment = appointment('b', '09:00', { workerId: null });
    expect(ticketPrefill(bare, [])).toMatchObject({ customerPhone: '', plate: '', details: '', workerCode: null });
  });

  it('does not assign a worker who left the garage', () => {
    expect(ticketPrefill(booked, [worker({ active: false })]).workerCode).toBeNull();
  });
});
