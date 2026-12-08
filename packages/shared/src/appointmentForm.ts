/**
 * This file holds the form of one appointment, without a screen.
 *
 * The web app and the phone app each draw their own form. Both keep the same
 * values, find the same problems and save the same draft. Thus that part is
 * here.
 */

import {
  DEFAULT_APPOINTMENT_COLOR, DEFAULT_APPOINTMENT_MINUTES, MAX_APPOINTMENT_MINUTES, MIN_APPOINTMENT_MINUTES,
  type Appointment, type AppointmentDraft,
} from './appointments';
import {
  fromJerusalem, isDay, isTime, minutesOfTime, shiftDay, timeOfMinutes, toJerusalem,
} from './jerusalemTime';
import type { CarOwner, CarWithOwners, CustomerWithVehicles, Vehicle } from './db';
import type { OverlapCandidate } from './schedule';

const HALF_HOUR_MINUTES = 30;
const MINUTES_IN_DAY = 24 * 60;

/** The values of the form. A day and a time are on the clock of Israel. */
export interface AppointmentFormValues {
  day: string;
  time: string;
  durationMinutes: number;
  /** The customer record that a person picked. Null for a name that was typed. */
  customerId: string | null;
  /** The car record of the plate. Null for a plate that is not on file. */
  carId: string | null;
  customerName: string;
  customerPhone: string;
  plate: string;
  description: string;
  notes: string;
  /** The id of the worker. Null when nobody is assigned. */
  workerId: string | null;
  /** The colour of the appointment in the diary, as #rrggbb. */
  color: string;
}

/**
 * A reason for which the form cannot be saved.
 * The values are the ends of the translation keys in the two apps.
 */
export enum AppointmentFormProblem {
  Name = 'name',
  Day = 'day',
  Time = 'time',
  Duration = 'duration',
}

/** An empty form for the given day and time. */
export function newAppointmentForm(day: string, time: string): AppointmentFormValues {
  return {
    day,
    time,
    durationMinutes: DEFAULT_APPOINTMENT_MINUTES,
    customerId: null,
    carId: null,
    customerName: '',
    customerPhone: '',
    plate: '',
    description: '',
    notes: '',
    workerId: null,
    color: DEFAULT_APPOINTMENT_COLOR,
  };
}

/** The form of an appointment that is saved already. */
export function appointmentToForm(appointment: Appointment): AppointmentFormValues {
  const { day, time } = toJerusalem(appointment.startsAt);

  return {
    day,
    time,
    durationMinutes: appointment.durationMinutes,
    customerId: appointment.customerId,
    carId: appointment.carId,
    customerName: appointment.customerName,
    customerPhone: appointment.customerPhone ?? '',
    plate: appointment.plate ?? '',
    description: appointment.description ?? '',
    notes: appointment.notes ?? '',
    workerId: appointment.workerId,
    color: appointment.color,
  };
}

/**
 * The form with one value changed.
 *
 * A picked customer record is the person with that name and that phone.
 * When a person types over the name or the phone, the form is about somebody
 * else, so the link goes. The same is true for the plate and the car record.
 */
export function withFormValue<Key extends keyof AppointmentFormValues>(
  form: AppointmentFormValues,
  key: Key,
  value: AppointmentFormValues[Key],
): AppointmentFormValues {
  const next: AppointmentFormValues = { ...form, [key]: value };

  if (key === 'customerName' || key === 'customerPhone') {
    next.customerId = null;
  }
  if (key === 'plate') {
    next.carId = null;
  }

  return next;
}

function isDurationValid(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= MIN_APPOINTMENT_MINUTES && minutes <= MAX_APPOINTMENT_MINUTES;
}

/** The reasons for which the form cannot be saved. Empty when it can. */
export function appointmentFormProblems(form: AppointmentFormValues): AppointmentFormProblem[] {
  const problems: AppointmentFormProblem[] = [];

  if (form.customerName.trim() === '') {
    problems.push(AppointmentFormProblem.Name);
  }
  if (!isDay(form.day)) {
    problems.push(AppointmentFormProblem.Day);
  }
  if (!isTime(form.time)) {
    problems.push(AppointmentFormProblem.Time);
  }
  if (!isDurationValid(form.durationMinutes)) {
    problems.push(AppointmentFormProblem.Duration);
  }

  return problems;
}

/**
 * The instant at which the form starts, or null when its day or time is not valid.
 */
export function formStartsAt(form: AppointmentFormValues): string | null {
  if (!isDay(form.day) || !isTime(form.time)) {
    return null;
  }

  return fromJerusalem(form.day, form.time);
}

/**
 * The draft that the data layer saves.
 * Call it only for a form that has no problems.
 */
export function formToDraft(form: AppointmentFormValues): AppointmentDraft {
  return {
    startsAt: fromJerusalem(form.day, form.time),
    durationMinutes: form.durationMinutes,
    customerId: form.customerId,
    carId: form.carId,
    customerName: form.customerName.trim(),
    customerPhone: form.customerPhone.trim() || null,
    plate: form.plate.trim() || null,
    description: form.description.trim() || null,
    notes: form.notes.trim() || null,
    workerId: form.workerId,
    color: form.color,
  };
}

/**
 * The form as a candidate for the overlap check.
 * Null while the day, the time or the duration is not valid.
 */
export function formToCandidate(form: AppointmentFormValues, id: string | null): OverlapCandidate | null {
  const startsAt: string | null = formStartsAt(form);
  if (startsAt === null || !isDurationValid(form.durationMinutes)) {
    return null;
  }

  return { id, startsAt, durationMinutes: form.durationMinutes, workerId: form.workerId };
}

/**
 * A field searches the records on file after this many characters.
 * One character matches too many records to help.
 */
export const MIN_SEARCH_LENGTH = 2;

/**
 * The text that a field sends to the search, or an empty text for no search.
 * A field that is linked to a record already does not search: the person picked that record.
 */
export function fieldSearchKey(typed: string, isLinked: boolean): string {
  const trimmed: string = typed.trim();
  return !isLinked && trimmed.length >= MIN_SEARCH_LENGTH ? trimmed : '';
}

/** The line under a customer in the search of the name: the phone and the plates. */
export function describeCustomerMatch(customer: CustomerWithVehicles): string {
  const plates: string[] = (customer.vehicles ?? []).map((vehicle: Vehicle): string => vehicle.plate);
  return [customer.phone, ...plates].filter(Boolean).join(' · ');
}

/** The line under a car in the search of the plate: the make, the model and the customers of the car. */
export function describeCarMatch(car: CarWithOwners): string {
  const makeAndModel: string = [car.manufacturer, car.model].filter(Boolean).join(' ');
  const owners: string[] = car.owners.map((owner: CarOwner): string => owner.name);
  return [makeAndModel, ...owners].filter(Boolean).join(' · ');
}

/**
 * The next round half hour after this instant, on the clock of Israel.
 * A new appointment starts there until a person picks a time.
 */
export function nextHalfHour(now: Date = new Date()): { day: string; time: string } {
  const { day, time } = toJerusalem(now);
  const nextMinutes: number = (Math.floor(minutesOfTime(time) / HALF_HOUR_MINUTES) + 1) * HALF_HOUR_MINUTES;

  if (nextMinutes >= MINUTES_IN_DAY) {
    return { day: shiftDay(day, 1), time: '00:00' };
  }

  return { day, time: timeOfMinutes(nextMinutes) };
}

/** Each half hour of the day from the first hour to the last, as HH:MM. */
export function halfHourTimes(firstHour: number, lastHour: number): string[] {
  const times: string[] = [];

  for (let minutes = firstHour * 60; minutes <= lastHour * 60; minutes += HALF_HOUR_MINUTES) {
    times.push(timeOfMinutes(minutes));
  }

  return times;
}
