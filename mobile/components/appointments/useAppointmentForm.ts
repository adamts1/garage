import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppointmentFormProblem, appointmentFormProblems, createAppointment, daysRange, fieldSearchKey, formToCandidate,
  formToDraft, isDay, listAppointments, overlapsOf, ownersOfPlate, searchCars, searchCustomers, updateAppointment,
  withFormValue,
  type Appointment, type AppointmentFormValues, type CarWithOwners, type Customer, type CustomerWithVehicles,
  type OverlapCandidate, type Page, type PlateOwner, type Vehicle,
} from '@garage/shared';

/** The pause after the last key before a search goes to the server. */
const SEARCH_DELAY_MS = 300;
/** The number of records that one search brings back. */
const SEARCH_FETCH = 8;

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
  /** Saves the form. Gives null when the form has a problem. Throws when the save fails. */
  save: () => Promise<Appointment | null>;
}

/** One search of the records on file. */
type SearchRecords<Row> = (query: { query: string; pageSize: number }) => Promise<Page<Row>>;

/**
 * The records on file that match the text, asked after a pause in the typing.
 * An empty text asks nothing and gives an empty list.
 */
function useRecordMatches<Row>(query: string, search: SearchRecords<Row>): Row[] {
  const [matches, setMatches] = useState<Row[]>([]);

  useEffect((): (() => void) => {
    let isCurrent = true;
    const trimmed: string = query.trim();

    if (trimmed === '') {
      setMatches([]);
      return (): void => {
        isCurrent = false;
      };
    }

    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => {
      search({ query: trimmed, pageSize: SEARCH_FETCH })
        .then((page: Page<Row>): void => {
          if (isCurrent) {
            setMatches(page.rows);
          }
        })
        .catch((): void => {});
    }, SEARCH_DELAY_MS);

    return (): void => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [query, search]);

  return matches;
}

/**
 * The appointments of one day, for the overlap check.
 * The day of the form can be outside the days that the diary screen holds.
 */
function useDayAppointments(day: string): Appointment[] {
  const [appointments, setAppointments] = useState<Appointment[]>([]);

  useEffect((): (() => void) => {
    let isCurrent = true;

    if (isDay(day)) {
      const range = daysRange(day);
      listAppointments(range.from, range.to)
        .then((rows: Appointment[]): void => {
          if (isCurrent) {
            setAppointments(rows);
          }
        })
        .catch((): void => {});
    }

    return (): void => {
      isCurrent = false;
    };
  }, [day]);

  return appointments;
}

/**
 * The state of the appointment form on the phone.
 * The values, the problems and the draft come from @garage/shared, so the web saves the same thing.
 */
export function useAppointmentForm(initial: AppointmentFormValues, appointmentId: string | null): AppointmentFormState {
  const [form, setForm] = useState<AppointmentFormValues>(initial);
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

  const nameMatches: CustomerWithVehicles[] = useRecordMatches(
    fieldSearchKey(form.customerName, form.customerId !== null),
    searchCustomers,
  );
  const plateMatches: CarWithOwners[] = useRecordMatches(fieldSearchKey(form.plate, form.carId !== null), searchCars);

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
    if (formRef.current.plate.trim() !== '') {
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

    if (typed.trim() === '') {
      return;
    }

    ownersOfPlate(typed)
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

  const sameDay: Appointment[] = useDayAppointments(form.day);
  const overlaps: Appointment[] = useMemo((): Appointment[] => {
    const candidate: OverlapCandidate | null = formToCandidate(form, appointmentId);
    return candidate ? overlapsOf(candidate, sameDay) : [];
  }, [appointmentId, form, sameDay]);

  const save = useCallback(async (): Promise<Appointment | null> => {
    setHasTriedToSave(true);
    if (appointmentFormProblems(form).length > 0) {
      return null;
    }

    setIsSaving(true);
    try {
      return appointmentId
        ? await updateAppointment(appointmentId, formToDraft(form))
        : await createAppointment(formToDraft(form));
    } finally {
      setIsSaving(false);
    }
  }, [appointmentId, form]);

  return {
    form,
    setValue,
    shownProblems: hasTriedToSave ? appointmentFormProblems(form) : [],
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
