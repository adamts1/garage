import {
  AppointmentFormProblem, appointmentFormProblems, appointmentToForm, createAppointment, fieldSearchKey,
  formToCandidate, formToDraft, isDay, newAppointmentForm, overlapsOf, ownersOfPlate, searchCars,
  searchCustomers, updateAppointment, withFormValue,
  type Appointment, type AppointmentFormValues, type CarWithOwners, type Customer, type CustomerWithVehicles,
  type OverlapCandidate, type PlateOwner, type Vehicle,
} from '@garage/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppointments } from '../../features/appointments';
import { isConfigured } from '../../lib/supabase';
import { useServerAnswer } from '../../lib/useServerAnswer';
import { showError, showSuccess, useAppDispatch } from '../../store';

/** The number of records that one search brings back. */
const SEARCH_FETCH = 8;
const NO_CUSTOMERS: CustomerWithVehicles[] = [];
const NO_CARS: CarWithOwners[] = [];

function askCustomers(query: string): Promise<CustomerWithVehicles[]> {
  return searchCustomers({ query, pageSize: SEARCH_FETCH }).then((page): CustomerWithVehicles[] => page.rows);
}

function askCars(query: string): Promise<CarWithOwners[]> {
  return searchCars({ query, pageSize: SEARCH_FETCH }).then((page): CarWithOwners[] => page.rows);
}

export interface UseAppointmentFormOptions {
  /** The appointment to edit. Null for a new one. */
  appointment: Appointment | null;
  /** The day and the time of a new appointment. */
  initialDay: string;
  initialTime: string;
}

export interface AppointmentFormState {
  form: AppointmentFormValues;
  setValue: <Key extends keyof AppointmentFormValues>(key: Key, value: AppointmentFormValues[Key]) => void;
  /** The problems to show. Empty until the first press on save. */
  shownProblems: AppointmentFormProblem[];
  /** The customers on file that match the typed name. Empty when the name is linked to a customer. */
  nameMatches: CustomerWithVehicles[];
  pickCustomer: (customer: CustomerWithVehicles) => void;
  /** The cars on file that match the typed plate. Empty when the plate is linked to a car. */
  plateMatches: CarWithOwners[];
  pickCar: (car: CarWithOwners) => void;
  /** The cars of a picked customer who has more than one. */
  vehicleChoices: Vehicle[];
  pickVehicle: (vehicle: Vehicle) => void;
  /** The customers of a typed plate that more than one customer drives. */
  ownerChoices: PlateOwner[];
  pickOwner: (owner: PlateOwner) => void;
  fillKnownPlate: () => void;
  /** The appointments of the same worker that share time with this form. */
  overlaps: Appointment[];
  isSaving: boolean;
  /** Saves the form. Gives null when the form has a problem or the save fails. */
  save: () => Promise<Appointment | null>;
}

/**
 * The state of the appointment form on the web.
 * The values, the problems and the draft come from @garage/shared, so the
 * phone app saves the same thing.
 */
export function useAppointmentForm({
  appointment, initialDay, initialTime,
}: UseAppointmentFormOptions): AppointmentFormState {
  const dispatch = useAppDispatch();
  const [form, setForm] = useState<AppointmentFormValues>((): AppointmentFormValues =>
    (appointment ? appointmentToForm(appointment) : newAppointmentForm(initialDay, initialTime)));
  const [vehicleChoices, setVehicleChoices] = useState<Vehicle[]>([]);
  const [ownerChoices, setOwnerChoices] = useState<PlateOwner[]>([]);
  const [hasTriedToSave, setHasTriedToSave] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  /** The form as it is now, for an answer that arrives after a pause. */
  const formRef = useRef<AppointmentFormValues>(form);
  useEffect((): void => {
    formRef.current = form;
  }, [form]);

  const setValue = useCallback(
    <Key extends keyof AppointmentFormValues>(key: Key, value: AppointmentFormValues[Key]): void => {
      setForm((previous: AppointmentFormValues): AppointmentFormValues => withFormValue(previous, key, value));
    },
    [],
  );

  const nameMatches: CustomerWithVehicles[] = useServerAnswer(
    fieldSearchKey(form.customerName, form.customerId !== null),
    askCustomers,
    NO_CUSTOMERS,
  );
  const plateMatches: CarWithOwners[] = useServerAnswer(
    fieldSearchKey(form.plate, form.carId !== null),
    askCars,
    NO_CARS,
  );

  const fillCustomer = useCallback((customer: Customer): void => {
    setForm((previous: AppointmentFormValues): AppointmentFormValues => ({
      ...previous,
      customerId: customer.id,
      customerName: customer.name,
      customerPhone: customer.phone ?? '',
    }));
    setOwnerChoices([]);
  }, []);

  const pickVehicle = useCallback((vehicle: Vehicle): void => {
    setForm((previous: AppointmentFormValues): AppointmentFormValues => ({
      ...previous,
      plate: vehicle.plate,
      carId: vehicle.car_id ?? null,
    }));
    setVehicleChoices([]);
  }, []);

  /**
   * A customer with one car comes with that car.
   * A customer with more cars is asked which one, and a plate that is typed already stays.
   */
  const pickCustomer = useCallback((customer: CustomerWithVehicles): void => {
    fillCustomer(customer);

    const vehicles: Vehicle[] = customer.vehicles ?? [];
    const hasPlate: boolean = formRef.current.plate.trim() !== '';
    if (hasPlate) {
      setVehicleChoices([]);
      return;
    }

    if (vehicles.length === 1) {
      pickVehicle(vehicles[0]);
      return;
    }

    setVehicleChoices(vehicles);
  }, [fillCustomer, pickVehicle]);

  /**
   * A plate that is on file is that car, so the form links to its record.
   * When the customer part is empty, the customer of the car comes with it:
   * one customer is filled in, and more than one are offered.
   */
  const fillFromPlate = useCallback((typed: string): void => {
    setOwnerChoices([]);

    if (!isConfigured || typed.trim() === '') {
      return;
    }

    void ownersOfPlate(typed)
      .then((owners: PlateOwner[]): void => {
        const current: AppointmentFormValues = formRef.current;
        const known: Vehicle | undefined = owners[0]?.vehicle;

        /** The plate changed while the answer was on its way. The answer is about another plate. */
        if (!known || current.plate !== typed) {
          return;
        }

        setForm((previous: AppointmentFormValues): AppointmentFormValues => ({
          ...previous,
          carId: known.car_id ?? null,
        }));

        const hasCustomer: boolean = current.customerId !== null
          || current.customerName.trim() !== ''
          || current.customerPhone.trim() !== '';
        if (hasCustomer) {
          return;
        }

        if (owners.length === 1) {
          fillCustomer(owners[0].customer);
        } else {
          setOwnerChoices(owners);
        }
      })
      .catch((): void => {});
  }, [fillCustomer]);

  const fillKnownPlate = useCallback((): void => {
    fillFromPlate(formRef.current.plate);
  }, [fillFromPlate]);

  /**
   * A car that a person picks from the search of the plate is that car.
   * Its customer comes with it by the same rule as a typed plate.
   */
  const pickCar = useCallback((car: CarWithOwners): void => {
    setForm((previous: AppointmentFormValues): AppointmentFormValues => ({
      ...previous,
      plate: car.plate,
      carId: car.id,
    }));
    setVehicleChoices([]);
    fillFromPlate(car.plate);
  }, [fillFromPlate]);

  const pickOwner = useCallback((owner: PlateOwner): void => {
    fillCustomer(owner.customer);
  }, [fillCustomer]);

  /**
   * The overlap check needs the appointments of the day of the form.
   * That day can be outside the days that the page shows.
   */
  const overlapDay: string = isDay(form.day) ? form.day : initialDay;
  const { appointments: sameDay } = useAppointments(overlapDay, overlapDay);
  const appointmentId: string | null = appointment?.id ?? null;

  const overlaps: Appointment[] = useMemo((): Appointment[] => {
    const candidate: OverlapCandidate | null = formToCandidate(form, appointmentId);
    return candidate ? overlapsOf(candidate, sameDay) : [];
  }, [appointmentId, form, sameDay]);

  const problems: AppointmentFormProblem[] = appointmentFormProblems(form);

  const save = useCallback(async (): Promise<Appointment | null> => {
    setHasTriedToSave(true);
    if (appointmentFormProblems(form).length > 0) {
      return null;
    }

    setIsSaving(true);
    try {
      const saved: Appointment = appointmentId
        ? await updateAppointment(appointmentId, formToDraft(form))
        : await createAppointment(formToDraft(form));
      dispatch(showSuccess(appointmentId ? 'appointments.toast.updated' : 'appointments.toast.created'));
      return saved;
    } catch (error) {
      dispatch(showError(error));
      return null;
    } finally {
      setIsSaving(false);
    }
  }, [appointmentId, dispatch, form]);

  return {
    form,
    setValue,
    shownProblems: hasTriedToSave ? problems : [],
    nameMatches,
    pickCustomer,
    plateMatches,
    pickCar,
    vehicleChoices,
    pickVehicle,
    ownerChoices,
    pickOwner,
    fillKnownPlate,
    overlaps,
    isSaving,
    save,
  };
}
