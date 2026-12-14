import {
  CUSTOMER_MATCH_LIMIT, EMPTY_FIELD, EPICS, TYPES, addressLabel, carLabel, customerHoldingIdNumber,
  customersWithPhone, getCustomer, idNumberConflict, intakeFlags, isUsablePhone, matchCustomers,
  matchVehiclesByPlate, nextTicketNumbers, openTicketsFor, ownersOfPlate, ticketsOnCarFor, ticketsBilled, phoneConflict, searchCustomers,
  subtasksFromWorks, titleFromWorks, worksSummary,
  applyRegistryFill, dropRegistryFill, findRegistryFill, isRegistryFillOf,
  type Customer, type CustomerWithVehicles, type PhoneConflict, type Priority, type Ticket, type TicketWork,
  type CarDetails, type PlateOwner, type RegistryFill, type Vehicle,
} from '@garage/shared';
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { isConfigured } from '../../lib/supabase';
import { useServerAnswer } from '../../lib/useServerAnswer';
import { garageModules, onlyOpenableKind, type TicketKind } from '@garage/shared';

/* How many customers one search brings back to pick the shortcut list from.
   More than the list shows, because one page is split three ways: by name or
   phone, by plate, and the rest of a household. */
const SEARCH_FETCH = 20;

const NO_CUSTOMERS: CustomerWithVehicles[] = [];
const NONE: Customer[] = [];
const askSearch = (q: string) =>
  searchCustomers({ query: q, pageSize: SEARCH_FETCH }).then((p) => p.rows);
const askPhone = (phone: string) => customersWithPhone(phone);
const askIdNumber = (id: string) => customerHoldingIdNumber(id).then((c) => (c ? [c] : []));
const askBilled = (keys: string) => ticketsBilled(keys.split(','));

export interface TicketForm {
  customerSearch: string;
  /** Set only by picking a match out of the search box, and cleared the moment
   *  any of the identity fields is typed over — see `set`. It is the difference
   *  between "this customer" and "a customer who looks like this". */
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  /** Optional second number. Not an identity field: typing it does not let go
   *  of a picked customer. */
  customerPhone2: string;
  idNumber: string;
  address: string;
  email: string;
  city: string;
  zip: string;
  licensePlate: string;
  vehicleCode: string;
  manufacturer: string;
  model: string;
  year: string;
  km: string;
  details: string;
  keyReceived: boolean;
  /** A garage_workers.code, or null for unassigned. Was one of four hardcoded
   *  codes; the garage's own workers are only known at runtime. */
  technician: string | null;
  targetDate: string;
  priority: Priority;
  epic: keyof typeof EPICS;
  type: keyof typeof TYPES;
  points: number;
}

export const emptyForm: TicketForm = {
  customerSearch: '', customerId: null,
  customerName: '', customerPhone: '', customerPhone2: '', idNumber: '',
  address: '', email: '', city: '', zip: '',
  licensePlate: '', vehicleCode: '', manufacturer: '', model: '', year: '', km: '',
  details: '',
  keyReceived: false,
  /* Not 'dk'. A blank form must not pre-assign work to a person, least of all
     one this garage may not employ; the picker defaults to nobody. */
  technician: null,
  targetDate: '',
  priority: 'med',
  epic: 'service',
  type: 'job',
  points: 3,
};

/* Model years, newest first. It was a 22-long window ending in 2005, which is
   not how long cars last: a garage sees 1990s Transits and 1980s pickups, and
   an advisor who cannot pick the year types nothing, which is what makes a
   service history unreadable later.

   Counted from the current year rather than from a literal, so the list does
   not need editing every January. */
export const FIRST_MODEL_YEAR = 1985;

export const YEARS = (() => {
  const latest = new Date().getFullYear();
  return Array.from({ length: latest - FIRST_MODEL_YEAR + 1 }, (_, i) => latest - i);
})();

/** Editing one of these means the form no longer describes the customer that
 *  was picked out of the search box, so the picked id is dropped. */
const IDENTITY_FIELDS = new Set<keyof TicketForm>(['customerName', 'customerPhone', 'idNumber']);

/** dd/mm/yyyy from the date input's yyyy-mm-dd. */
export const toDueDate = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '-');

/** The fields a ticket may not be saved without, in the order they appear on
 *  the form.
 *
 *  Each earns its place. The phone is what identifies the customer on the next
 *  visit — see create_ticket's resolution — so a ticket without one opens a
 *  brand new customer record every time. The plate is the same story for the
 *  car. The maker and the kilometres are what a service history is worth
 *  anything without: a row of plates with no model and no reading cannot say
 *  when a car was last serviced or at what mileage. And the key is the one
 *  physical thing the garage takes custody of.
 *
 *  Required here rather than at the server, which still accepts a bare ticket
 *  for the tests and the older callers. */
export type RequiredField =
  | 'customerName' | 'customerPhone' | 'licensePlate' | 'manufacturer' | 'km' | 'keyReceived';

export function missingRequired(form: TicketForm): RequiredField[] {
  const missing: RequiredField[] = [];
  if (!form.customerName.trim()) missing.push('customerName');
  if (!isUsablePhone(form.customerPhone)) missing.push('customerPhone');
  if (!form.licensePlate.trim()) missing.push('licensePlate');
  if (!form.manufacturer.trim()) missing.push('manufacturer');
  // The field strips to digits as it is typed, so anything left is a reading.
  if (!form.km.trim()) missing.push('km');
  // Not "answered" — ticked. The car does not come in without its key.
  if (!form.keyReceived) missing.push('keyReceived');
  return missing;
}

/**
 * The form with its empty car details filled from a car that the garage has on file.
 * A typed value stays. The km is the reading of this visit, thus it is never copied.
 */
export function withKnownCar<Form extends CarDetails>(form: Form, known: Vehicle | undefined): Form {
  if (!known) {
    return form;
  }
  return {
    ...form,
    manufacturer: form.manufacturer || known.manufacturer || '',
    model: form.model || known.model || '',
    year: form.year || known.year || '',
    vehicleCode: form.vehicleCode || known.vehicle_code || '',
  };
}

export interface UseNewTicketOptions {
  tickets: Ticket[];
  setTickets: Dispatch<SetStateAction<Ticket[]>>;
  onDone: () => void;
  /** Leaves the form for a ticket already on the board — the way out of the
   *  "this car is already open for this customer" question. */
  onOpenTicket?: (key: string) => void;
  /** Reports whether anything has been entered yet, up to the shell, which asks
   *  before any exit discards it. See app/useLeaveGuard. */
  onDirtyChange?: (started: boolean) => void;
  /**
   * The values that the form starts with, when it is opened from an appointment.
   * The form reads them one time, when it opens.
   */
  initial?: Partial<TicketForm>;
  /** The appointment that the new ticket is linked to after the save. */
  appointmentId?: string;
}

export function useNewTicket({
  tickets, setTickets, onDone, onOpenTicket, onDirtyChange, initial, appointmentId,
}: UseNewTicketOptions) {
  const [form, setForm] = useState<TicketForm>((): TicketForm => ({ ...emptyForm, ...initial }));
  /** The form as last rendered, for answers that arrive after a pause. */
  const formRef = useRef(form);
  useEffect(() => { formRef.current = form; }, [form]);
  const [works, setWorks] = useState<TicketWork[]>([]);
  /**
   * The kind of the new ticket. A business with one module has the kind from
   * the start. A business with both modules has null here until the person
   * selects a kind, and the page asks before it shows the form.
   */
  const [kind, setKind] = useState<TicketKind | null>((): TicketKind | null => onlyOpenableKind(garageModules()));

  /* Started means anything at all differs from a blank form — a search typed,
     a box ticked, a work added. Not "enough to save": a half-filled intake is
     exactly the one worth warning about. */
  const started = works.length > 0 || JSON.stringify(form) !== JSON.stringify(emptyForm);

  useEffect(() => { onDirtyChange?.(started); }, [started, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  /* Closing or reloading the tab is the one exit no in-app dialog can stand in
     front of — same as the ticket page, it goes to the browser's own. */
  useEffect(() => {
    if (!started) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [started]);
  const [showMatches, setShowMatches] = useState(false);
  const [vehicleChoices, setVehicleChoices] = useState<Vehicle[]>([]);
  /** A typed plate whose car several customers share — they choose who came. */
  const [ownerChoices, setOwnerChoices] = useState<PlateOwner[]>([]);
  /** The car details that the public vehicle registry put into the form, and their plate. */
  const [registryFill, setRegistryFill] = useState<RegistryFill | null>(null);

  /* Known customers, asked of the database as the box is typed in. This used
     to load every customer and every car up front and filter them here — which
     PostgREST capped at 1000, so most of a large garage could not be found. */
  const found = useServerAnswer(form.customerSearch.trim(), askSearch, NO_CUSTOMERS);

  /* Typing over any of the three identity fields drops the picked customer:
     the advisor is no longer describing the record they chose. Everything else
     — address, email, the car — is a detail of that same person and keeps it. */
  const set = useCallback(
    <K extends keyof TicketForm>(key: K, value: TicketForm[K]) =>
      setForm((prev) => ({
        ...prev,
        [key]: value,
        ...(IDENTITY_FIELDS.has(key) ? { customerId: null } : null),
      })),
    [],
  );

  /* The same split the box always made, over what the server found: by name or
     phone, and — separately — by the plate of a car. */
  const matches = useMemo(
    () => matchCustomers(found, form.customerSearch).slice(0, CUSTOMER_MATCH_LIMIT),
    [found, form.customerSearch],
  );

  /* The car half of the same box: a known plate, and whose it is. A vehicle
     whose owner is not loaded (yet) is left out rather than offered without a
     customer to fill. */
  const plateMatches = useMemo(() => {
    const byId = new Map(found.map((c) => [c.id, c]));
    return matchVehiclesByPlate(found.flatMap((c) => c.vehicles ?? []), form.customerSearch)
      .flatMap((vehicle) => {
        const owner = byId.get(vehicle.customer_id);
        return owner ? [{ vehicle, customer: owner as Customer }] : [];
      });
  }, [found, form.customerSearch]);

  const fillVehicle = useCallback((v: Vehicle) => {
    setForm((prev) => ({
      ...prev,
      licensePlate: v.plate ?? '',
      manufacturer: v.manufacturer ?? '',
      model: v.model ?? '',
      year: v.year ?? '',
      /* Blank, not the car's last reading: km is this visit's odometer, and a
         stale figure looks filled in and gets saved unread (2026-11-11). */
      km: '',
      vehicleCode: v.vehicle_code ?? '',
    }));
  }, []);

  /** The customer half of the form, from a record — and nothing about the car. */
  const fillCustomer = useCallback((c: Customer) => {
    setForm((prev) => ({
        ...prev,
        customerSearch: '',
        customerId: c.id,
        customerName: c.name,
        customerPhone: c.phone ?? '',
        customerPhone2: c.phone2 ?? '',
        idNumber: c.id_number ?? '',
        email: c.email ?? '',
        address: c.address ?? '',
        city: c.city ?? '',
      }));
    setOwnerChoices([]);
  }, []);

  /** Picking a match fills the customer half, and the vehicle too when it is
   *  unambiguous. Several vehicles means asking; none means nothing to ask. */
  const pickCustomer = useCallback(
    (c: Customer) => {
      fillCustomer(c);
      setShowMatches(false);

      /* Their cars came with the search; a customer reached another way (the
         phone or ת״ז warning) is asked for them. */
      const offer = (owned: Vehicle[]) => {
        if (owned.length === 1) { fillVehicle(owned[0]); setVehicleChoices([]); }
        else setVehicleChoices(owned);
      };
      const known = (c as Partial<CustomerWithVehicles>).vehicles;
      if (known) offer(known);
      else if (isConfigured) getCustomer(c.id).then((full) => offer(full?.vehicles ?? [])).catch(() => {});
    },
    [fillCustomer, fillVehicle],
  );

  const pickVehicle = useCallback((v: Vehicle) => {
    fillVehicle(v);
    setVehicleChoices([]);
  }, [fillVehicle]);

  /**
   * The registry step. It runs after the answer about the garage's own cars,
   * because the garage's own description of a car wins. The registry gives
   * values only for the details that are still empty after that.
   */
  const fillFromRegistry = useCallback(async (typed: string, known: Vehicle | undefined): Promise<void> => {
    const readForm = (): TicketForm => withKnownCar(formRef.current, known);
    const fill: RegistryFill | null = await findRegistryFill(typed, readForm);
    if (fill === null) {
      return;
    }

    setForm((prev: TicketForm): TicketForm => applyRegistryFill(prev, fill));
    setRegistryFill(fill);
  }, []);

  /**
   * If the plate changed, the registry values on the form describe another car.
   * Thus we remove them before we ask about the new plate.
   */
  const dropEarlierRegistryFill = useCallback((typed: string): void => {
    if (registryFill === null || isRegistryFillOf(registryFill, typed)) {
      return;
    }

    /**
     * The steps below read the form before the next render.
     * Thus the copy in the ref gets the change now.
     */
    formRef.current = dropRegistryFill(formRef.current, registryFill);
    setForm((prev: TicketForm): TicketForm => dropRegistryFill(prev, registryFill));
    setRegistryFill(null);
  }, [registryFill]);

  /** A plate typed by hand that is already on file is that car, with that
   *  car's details — one plate, one description (2026-11-04). Fills what is
   *  still blank and leaves alone what was typed; the database does the same
   *  on save (tickets_resolve_car). The km is this visit's, never copied.
   *
   *  And when the customer half is still blank, the car's customer comes with
   *  it (2026-11-18): one owner is filled in, several are offered to choose
   *  from. A customer already typed or picked is left alone — opening a ticket
   *  for somebody new on a known car is how a second driver gets linked. */
  const fillKnownPlate = useCallback(() => {
    setOwnerChoices([]);
    if (!isConfigured || !form.licensePlate.trim()) return;
    const typed = form.licensePlate;
    dropEarlierRegistryFill(typed);
    void ownersOfPlate(typed)
      .then((owners): Vehicle | undefined => {
        const known = owners[0]?.vehicle;
        const now = formRef.current;
        // Typed over while the answer was on its way: it is about another plate.
        if (!known || now.licensePlate !== typed) return known;
        setForm((prev) => withKnownCar(prev, known));
        if (now.customerId || now.customerName.trim() || now.customerPhone.trim()) return known;
        if (owners.length === 1) fillCustomer(owners[0].customer);
        else setOwnerChoices(owners);
        return known;
      })
      .catch((): undefined => undefined)
      .then((known: Vehicle | undefined): Promise<void> => fillFromRegistry(typed, known));
  }, [dropEarlierRegistryFill, fillCustomer, fillFromRegistry, form.licensePlate]);

  const pickOwner = useCallback((o: PlateOwner) => fillCustomer(o.customer), [fillCustomer]);

  /**
   * A form that opens from an appointment has a customer and a plate already.
   * The form then gets the rest by itself, one time: the full customer record
   * and the details of the car. A person does not have to leave the plate
   * field for that.
   */
  const hasFilledFromInitial = useRef<boolean>(false);
  useEffect((): void => {
    if (hasFilledFromInitial.current || !initial) {
      return;
    }
    hasFilledFromInitial.current = true;

    if (initial.customerId && isConfigured) {
      void getCustomer(initial.customerId)
        .then((customer): void => {
          if (customer && formRef.current.customerId === customer.id) {
            fillCustomer(customer);
          }
        })
        .catch((): void => {});
    }

    fillKnownPlate();
  }, [fillCustomer, fillKnownPlate, initial]);

  /** Picking by plate: the owner, and that car — not a question about which of
   *  their cars it was. */
  const pickPlate = useCallback((c: Customer, v: Vehicle) => {
    pickCustomer(c);
    pickVehicle(v);
  }, [pickCustomer, pickVehicle]);

  const totals = useMemo(() => worksSummary(works), [works]);

  /* Was: a name, a plate, or one work — any one of the three. That let a ticket
     through with a customer name and nothing else, and since the customer is
     resolved by ת״ז then phone, every such ticket minted another copy of the
     same person. See missingRequired for what each of them is for. */
  const missing = useMemo(() => missingRequired(form), [form]);

  /* Which fields have earned the right to be shown as wrong.
     A form that turns red before it has been filled in is telling somebody off
     for not having typed yet. A field goes red once they have left it, and
     everything goes red once they have tried to save. */
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [attempted, setAttempted] = useState(false);

  /** Latches on the first accepted save — see submit() below. */
  const submitted = useRef(false);

  const touch = useCallback(
    (field: string) => setTouched((prev) => new Set(prev).add(field)),
    [],
  );

  const invalid = useCallback(
    (field: RequiredField) =>
      missing.includes(field) && (attempted || touched.has(field)),
    [attempted, missing, touched],
  );

  /* A number already on file. Reported, never acted on: one line legitimately
     belongs to a couple, to a company and to a parent paying for a student's
     car, so this is an offer — attach the ticket to the customer who holds the
     number — and not a decision. Declining it and saving creates a second
     customer who shares the number, which is what a household is.

     It used to be neither an offer nor a decision but a silent fact: the phone
     was the identity, create_ticket attached the ticket to the holder, and the
     card showed the newly typed name of a person no record was ever made for. */
  const phoneHolders = useServerAnswer(
    isUsablePhone(form.customerPhone) ? form.customerPhone.replace(/\D/g, '') : '', askPhone, NONE);
  const conflict: PhoneConflict<Customer> | null = useMemo(
    () => phoneConflict(phoneHolders, {
      phone: form.customerPhone,
      name: form.customerName,
      pickedId: form.customerId,
    }),
    [phoneHolders, form.customerPhone, form.customerName, form.customerId],
  );

  /* The ת״ז is the opposite case, and gets the opposite treatment. It is
     optional — most walk-ins never give one — but where it exists the database
     keeps it unique per garage, so a second holder is not something the counter
     may wave through: it is a write that will be refused. create_ticket sooner
     drops the number than lose the whole ticket to a constraint (see
     20260802020000), which means saving anyway does not record what was typed.

     So this one blocks. Two ways out, both the advisor's to choose: attach the
     ticket to the customer who holds the number, or correct the number. */
  const idHolders = useServerAnswer(form.idNumber.trim(), askIdNumber, NONE);
  const idConflict: PhoneConflict<Customer> | null = useMemo(
    () => idNumberConflict(idHolders, {
      idNumber: form.idNumber,
      name: form.customerName,
      ownerId: form.customerId,
    }),
    [idHolders, form.idNumber, form.customerName, form.customerId],
  );

  /** "This is the same customer" — adopt the record that holds the number, the
   *  same way picking it out of the search box would. */
  const adoptConflict = useCallback(() => {
    if (conflict) pickCustomer(conflict.customer);
  }, [conflict, pickCustomer]);

  /** The same move for the ת״ז — and here it is one of only two ways to save. */
  const adoptIdConflict = useCallback(() => {
    if (idConflict) pickCustomer(idConflict.customer);
  }, [idConflict, pickCustomer]);

  /* A missing field and a ת״ז belonging to somebody else are both refusals to
     save, and are deliberately not the same kind: one is a blank to fill, the
     other is a claim about who this person is. Kept apart so the form can say
     which. A phone somebody else holds is on neither list — that is allowed. */
  const canSave = missing.length === 0 && !idConflict;

  /* This customer's car already has a work order open (2026-11-18). Allowed —
     a second job on the same visit is a real thing — but asked about on save,
     because far more often it is the same car being opened twice. Shown in the
     form as soon as it is known, so nobody fills in the works first. */
  const who = useMemo(
    () => ({ plate: form.licensePlate, customerId: form.customerId, phone: form.customerPhone }),
    [form.licensePlate, form.customerId, form.customerPhone],
  );
  const onCar = useMemo(() => ticketsOnCarFor(tickets, who), [tickets, who]);
  /* A paid one is closed only if it was billed, which the board does not
     know — so it is asked. Until the answer is in, paid counts as closed: a
     moment's silence beats a false alarm on every returning customer. */
  const paidKeys = onCar.filter((x) => x.st === 'paid').map((x) => x.k).join(',');
  const billed = useServerAnswer<Set<string> | null>(paidKeys, askBilled, null);
  const openTickets = useMemo(
    () => openTicketsFor(onCar, who, billed ?? new Set(paidKeys.split(','))),
    [onCar, who, billed, paidKeys],
  );
  const [askOpenTicket, setAskOpenTicket] = useState(false);
  /** Answered "open another" — the next save goes through without asking. */
  const openAnyway = useRef(false);

  /* Returns whether it saved, so the page can move focus to the first field it
     objected to rather than leaving somebody to hunt for the red one. */
  const submit = useCallback((): boolean => {
    /* The button is deliberately NOT disabled: a disabled button explains
       nothing, and pressing it is how most people ask what is wrong. So the
       press is what turns the objections on. */
    setAttempted(true);
    if (!canSave) return false;
    if (openTickets.length && !openAnyway.current) {
      setAskOpenTicket(true);
      return true;
    }

    /* One ticket per form, whatever the counter does with the mouse.
       Saving is synchronous here — it hands the ticket to setTickets and
       navigates away — so nothing is disabled while a write is in flight and
       there is a window, however short, where a second press is accepted. It
       produces a second GAR- key for the same car: create_ticket takes its
       number from a counter and has no way to tell the two apart.
       A ref rather than state on purpose: state would not be read back until
       the next render, which is the very gap being closed. */
    if (submitted.current) return true;
    submitted.current = true;

    const { key, job } = nextTicketNumbers(tickets);

    const ticket: Ticket = {
      k: key,
      st: 'todo',
      type: form.type,
      ...(kind !== null && { kind }),
      epic: form.epic,
      prio: form.priority,
      pts: form.points,
      who: form.technician,
      job,
      // The works are what the ticket is about.
      title: titleFromWorks(works),
      plate: form.licensePlate || EMPTY_FIELD,
      car: carLabel(form),
      customer: form.customerName,
      amount: totals.total,
      done: 0,
      // Each chosen work becomes a subtask, so the card's progress bar tracks
      // real work rather than a guess.
      subtasks: subtasksFromWorks(works),
      due: toDueDate(form.targetDate),
      flags: intakeFlags(form.keyReceived),
      works,
      phone: form.customerPhone,
      phone2: form.customerPhone2,
      // Both in transit to the customer record rather than to a ticket column:
      // the id says which record, the ת״ז fills one that has none.
      customerId: form.customerId,
      idNumber: form.idNumber,
      email: form.email,
      address: addressLabel(form),
      km: form.km,
      year: form.year,
      // In transit to the vehicles table, so the next ticket for this customer
      // can auto-fill the car; the ticket keeps the combined `car` above.
      manufacturer: form.manufacturer,
      model: form.model,
      vehicleCode: form.vehicleCode,
      notes: form.details || undefined,
      createdAt: new Date().toLocaleDateString('he-IL'),
      /** In transit: createTicket links the appointment after the ticket has its key. */
      ...(appointmentId ? { appointmentId } : {}),
    };

    setTickets((prev) => [ticket, ...prev]);
    /* Saved, so nothing is lost by leaving. Cleared before navigating, or the
       shell would ask about discarding the ticket that was just opened. */
    onDirtyChange?.(false);
    onDone();
    return true;
  }, [appointmentId, canSave, form, kind, onDirtyChange, onDone, openTickets.length, setTickets, tickets, totals.total, works]);

  /** "Open another one" — the question is answered, save as asked. */
  const confirmOpenAnother = useCallback(() => {
    openAnyway.current = true;
    setAskOpenTicket(false);
    submit();
  }, [submit]);

  /** "Take me to it" — what was typed here is dropped, knowingly. */
  const goToOpenTicket = useCallback((key: string) => {
    setAskOpenTicket(false);
    onDirtyChange?.(false);
    onOpenTicket?.(key);
  }, [onDirtyChange, onOpenTicket]);

  return {
    form, set, works, setWorks,
    matches, plateMatches, showMatches, setShowMatches,
    vehicleChoices, pickCustomer, pickVehicle, pickPlate, fillKnownPlate,
    ownerChoices, pickOwner,
    isFromRegistry: isRegistryFillOf(registryFill, form.licensePlate),
    openTickets, askOpenTicket, setAskOpenTicket, confirmOpenAnother, goToOpenTicket,
    totals, canSave, missing, invalid, touch,
    conflict, idConflict, adoptConflict, adoptIdConflict, submit,
    kind, setKind,
  };
}
