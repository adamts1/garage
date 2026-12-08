import { describe, expect, it } from 'vitest';
import {
  AppointmentFormProblem, appointmentFormProblems, appointmentToForm, formStartsAt, formToCandidate,
  formToDraft, halfHourTimes, newAppointmentForm, nextHalfHour, withFormValue, type AppointmentFormValues,
  describeCarMatch, describeCustomerMatch, fieldSearchKey,
} from './appointmentForm';
import { AppointmentStatus, DEFAULT_APPOINTMENT_COLOR, type Appointment } from './appointments';
import type { CarWithOwners, CustomerWithVehicles } from './db';

const filled: AppointmentFormValues = {
  ...newAppointmentForm('2026-12-08', '09:30'),
  customerId: 'c1',
  carId: 'car1',
  customerName: ' דנה כהן ',
  customerPhone: '050-1234567',
  plate: '12-345-67',
  description: 'טיפול',
  notes: '  ',
  workerId: 'w1',
};

describe('a new form', () => {
  it('starts with one hour and no customer', () => {
    expect(newAppointmentForm('2026-12-08', '09:30')).toMatchObject({
      day: '2026-12-08', time: '09:30', durationMinutes: 60, customerName: '', workerId: null,
      color: DEFAULT_APPOINTMENT_COLOR,
    });
  });
});

describe('the form of a saved appointment', () => {
  it('shows the day and the time in Israel', () => {
    const saved: Appointment = {
      id: 'a1',
      startsAt: '2026-12-08T07:30:00.000Z',
      durationMinutes: 90,
      customerId: 'c1',
      carId: null,
      customerName: 'דנה כהן',
      customerPhone: null,
      plate: null,
      description: 'טיפול',
      notes: null,
      workerId: 'w1',
      status: AppointmentStatus.Scheduled,
      color: '#6b4f7a',
      ticketId: null,
      ticketKey: null,
      createdAt: '',
      cancelledAt: null,
      cancelReason: null,
    };

    expect(appointmentToForm(saved)).toEqual({
      day: '2026-12-08',
      time: '09:30',
      durationMinutes: 90,
      customerId: 'c1',
      carId: null,
      customerName: 'דנה כהן',
      customerPhone: '',
      plate: '',
      description: 'טיפול',
      notes: '',
      workerId: 'w1',
      color: '#6b4f7a',
    });
  });
});

describe('a change of one value', () => {
  it('drops the picked customer when the name or the phone is typed over', () => {
    expect(withFormValue(filled, 'customerName', 'דני').customerId).toBeNull();
    expect(withFormValue(filled, 'customerPhone', '052').customerId).toBeNull();
  });

  it('drops the car record when the plate is typed over', () => {
    const changed: AppointmentFormValues = withFormValue(filled, 'plate', '99-999-99');
    expect(changed.carId).toBeNull();
    expect(changed.customerId).toBe('c1');
  });

  it('keeps the two links for each other field', () => {
    const changed: AppointmentFormValues = withFormValue(filled, 'description', 'בלמים');
    expect([changed.customerId, changed.carId]).toEqual(['c1', 'car1']);
  });

  it('does not change the form that it gets', () => {
    withFormValue(filled, 'customerName', 'דני');
    expect(filled.customerId).toBe('c1');
  });
});

describe('the problems of a form', () => {
  it('finds none in a full form', () => {
    expect(appointmentFormProblems(filled)).toEqual([]);
  });

  it('needs a name', () => {
    expect(appointmentFormProblems({ ...filled, customerName: '  ' })).toEqual([AppointmentFormProblem.Name]);
  });

  it('does not need a phone, a plate or a worker', () => {
    expect(appointmentFormProblems({ ...filled, customerPhone: '', plate: '', workerId: null })).toEqual([]);
  });

  it('refuses a day or a time that is not real', () => {
    expect(appointmentFormProblems({ ...filled, day: '2026-02-30', time: '25:00' }))
      .toEqual([AppointmentFormProblem.Day, AppointmentFormProblem.Time]);
  });

  it('keeps the duration inside the limits of the database', () => {
    for (const minutes of [0, 4, 1441, 12.5, Number.NaN]) {
      expect(appointmentFormProblems({ ...filled, durationMinutes: minutes })).toEqual([AppointmentFormProblem.Duration]);
    }
    expect(appointmentFormProblems({ ...filled, durationMinutes: 5 })).toEqual([]);
    expect(appointmentFormProblems({ ...filled, durationMinutes: 1440 })).toEqual([]);
  });
});

describe('the draft of a form', () => {
  it('turns the day and the time into an instant and trims the text', () => {
    expect(formToDraft(filled)).toEqual({
      startsAt: '2026-12-08T07:30:00.000Z',
      durationMinutes: 60,
      customerId: 'c1',
      carId: 'car1',
      customerName: 'דנה כהן',
      customerPhone: '050-1234567',
      plate: '12-345-67',
      description: 'טיפול',
      notes: null,
      workerId: 'w1',
      color: DEFAULT_APPOINTMENT_COLOR,
    });
  });

  it('has no start while the day or the time is not valid', () => {
    expect(formStartsAt({ ...filled, time: '' })).toBeNull();
    expect(formStartsAt(filled)).toBe('2026-12-08T07:30:00.000Z');
  });
});

describe('the candidate for the overlap check', () => {
  it('carries the id, the time and the worker', () => {
    expect(formToCandidate(filled, 'a1')).toEqual({
      id: 'a1', startsAt: '2026-12-08T07:30:00.000Z', durationMinutes: 60, workerId: 'w1',
    });
  });

  it('is null while the form has no valid time or duration', () => {
    expect(formToCandidate({ ...filled, day: '' }, null)).toBeNull();
    expect(formToCandidate({ ...filled, durationMinutes: 0 }, null)).toBeNull();
  });
});

describe('the time of a new appointment', () => {
  it('is the next round half hour in Israel', () => {
    expect(nextHalfHour(new Date('2026-12-08T07:10:00Z'))).toEqual({ day: '2026-12-08', time: '09:30' });
    expect(nextHalfHour(new Date('2026-12-08T07:30:00Z'))).toEqual({ day: '2026-12-08', time: '10:00' });
  });

  it('moves to the next day late in the evening', () => {
    expect(nextHalfHour(new Date('2026-12-08T21:45:00Z'))).toEqual({ day: '2026-12-09', time: '00:00' });
  });
});

describe('the half hours of a day', () => {
  it('lists each half hour from the first hour to the last', () => {
    expect(halfHourTimes(7, 9)).toEqual(['07:00', '07:30', '08:00', '08:30', '09:00']);
  });
});

describe('the search of a field', () => {
  it('searches after two characters, and not while the field is linked to a record', () => {
    expect(fieldSearchKey(' ד ', false)).toBe('');
    expect(fieldSearchKey(' דנ ', false)).toBe('דנ');
    expect(fieldSearchKey('דנה', true)).toBe('');
  });

  it('describes a customer by the phone and the plates', () => {
    const customer = {
      id: 'c1',
      name: 'דנה',
      phone: '050-1234567',
      vehicles: [{ plate: '12-345-67' }, { plate: '98-765-43' }],
    } as unknown as CustomerWithVehicles;

    expect(describeCustomerMatch(customer)).toBe('050-1234567 · 12-345-67 · 98-765-43');
  });

  it('describes a car by the make, the model and the customers', () => {
    const car: CarWithOwners = {
      id: 'car1',
      plate: '12-345-67',
      manufacturer: 'טויוטה',
      model: 'קורולה',
      year: null,
      km: null,
      vehicle_code: null,
      owners: [{ id: 'c1', name: 'דנה', phone: null }, { id: 'c2', name: 'יוסי', phone: null }],
    };

    expect(describeCarMatch(car)).toBe('טויוטה קורולה · דנה · יוסי');
    expect(describeCarMatch({ ...car, manufacturer: null, model: null, owners: [] })).toBe('');
  });
});
