/* The new-ticket intake form — the native counterpart to the web app's two-step
   create form. Same three moves: find or type the customer, fill the car, add the
   works. Used both as a phone route (app/new.tsx) and, on a tablet, embedded in
   the master–detail right pane.

   It does NOT paint an optimistic row: the server assigns the real GAR-/W-
   numbers (see useTickets.addTicket), so on save we hand the returned key to
   onCreated and let the caller open the freshly-created ticket.

   The shape of what gets saved lives in newTicket.ts, the two halves of the form
   in CustomerSection / VehicleSection. What is left here is the wiring. */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import {
  applyRegistryFill,
  customerHoldingIdNumber,
  customersWithPhone,
  dropRegistryFill,
  findRegistryFill,
  garageModules,
  getCustomer,
  hasKindChoice,
  idNumberConflict,
  isRegistryFillOf,
  isUsablePhone,
  missingRequiredFields,
  money,
  onlyOpenableKind,
  openableKinds,
  openTicketsFor,
  ownersOfPlate,
  phoneConflict,
  searchCustomers,
  subscribeToTable,
  TicketKind,
  ticketsOnCarFor,
  ticketsBilled,
  worksSummary,
} from '@garage/shared';
import type {
  Customer,
  CustomerWithVehicles,
  GarageModules,
  PlateOwner,
  RegistryFill,
  RequiredField,
  Ticket,
  TicketWork,
  Vehicle,
} from '@garage/shared';
import { KEYBOARD_BEHAVIOR } from '../../lib/keyboard';
import { useTicketsStore } from '../../lib/TicketsProvider';
import { C, s } from '../../lib/theme';
import { Button, Field } from '../ui';
import { CustomerSection } from './CustomerSection';
import { ChosenKind, KindChoice } from './kind';
import { useLeaveGuard, type RegisterLeaveGuard } from './leaveGuard';
import { VehicleSection } from './VehicleSection';
import { WorksSection } from './WorksSection';
import {
  buildNewTicket,
  EMPTY_FORM,
  fillFromKnownPlate,
  IDENTITY_FIELDS,
  isCustomerBlank,
  isDirty,
  type TicketForm,
} from './newTicket';

/** The appointment that a new ticket is opened from. */
export interface TicketOrigin {
  appointmentId: string;
  /** The values that the form starts with. */
  initialForm: Partial<TicketForm>;
  /** The code of the worker of the appointment. Null when nobody is assigned. */
  workerCode: string | null;
}

export default function TicketCreate({
  onClose,
  onCreated,
  onOpenTicket,
  embedded = false,
  origin,
  onLeaveGuard,
}: {
  onClose: () => void;
  /** The server-assigned key of the new ticket, so the caller can open it. */
  onCreated: (key: string) => void;
  /** Opens a ticket already on file — "go to the open ticket" instead of
   *  opening another for the same customer and car. */
  onOpenTicket?: (key: string) => void;
  embedded?: boolean;
  /** Given when the ticket is opened from an appointment of the diary. */
  origin?: TicketOrigin;
  /** The tablet gives this, so that it can ask the form before it shows a ticket. */
  onLeaveGuard?: RegisterLeaveGuard;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { tickets, addTicket } = useTicketsStore();

  const [form, setForm] = useState<TicketForm>((): TicketForm => ({ ...EMPTY_FORM, ...origin?.initialForm }));
  const [works, setWorks] = useState<TicketWork[]>([]);
  /**
   * The kind of the new ticket. A business with one module has the kind from
   * the start. A business with both modules has null here until the person
   * selects a kind, and the screen asks before it shows the form.
   */
  const modules: GarageModules = garageModules();
  const [kind, setKind] = useState<TicketKind | null>((): TicketKind | null => onlyOpenableKind(modules));
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [vehicleChoices, setVehicleChoices] = useState<Vehicle[]>([]);
  const [ownerChoices, setOwnerChoices] = useState<PlateOwner[]>([]);
  /** The car details that the public vehicle registry put into the form, and their plate. */
  const [registryFill, setRegistryFill] = useState<RegistryFill | null>(null);
  /** The form as last rendered, for the plate answer that arrives later. */
  const formRef = useRef(form);
  useEffect(() => { formRef.current = form; }, [form]);

  const { customers, vehicles } = useCustomerDirectory(search, form.customerPhone, form.idNumber);
  const leaveGuard = useLeaveGuard(onLeaveGuard);

  const set = <K extends keyof TicketForm>(key: K, value: TicketForm[K]) =>
    setForm((prev) => ({
      ...prev,
      [key]: value,
      ...(IDENTITY_FIELDS.has(key) ? { customerId: null } : null),
    }));

  const fillVehicle = (v: Vehicle) =>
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

  /** The customer half, from a record — nothing about the car. */
  const fillCustomer = (c: Customer) => {
    setForm((prev) => ({
      ...prev,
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
  };

  const pickCustomer = (c: Customer) => {
    fillCustomer(c);
    setSearch('');

    const offer = (owned: Vehicle[]) => {
      if (owned.length === 1) {
        fillVehicle(owned[0]);
        setVehicleChoices([]);
      } else {
        setVehicleChoices(owned); // 0 -> nothing to pick; >1 -> let them choose
      }
    };
    /* Their cars came with the search; a customer reached by the phone or ת״ז
       warning is asked for them. */
    const known = (c as Partial<CustomerWithVehicles>).vehicles;
    if (known) offer(known);
    else getCustomer(c.id).then((full) => offer(full?.vehicles ?? [])).catch(() => {});
  };

  const pickVehicle = (v: Vehicle) => {
    fillVehicle(v);
    setVehicleChoices([]);
  };

  /** Picked by plate: the owner, and that car — not a question about which of
   *  their cars it was. */
  const pickPlate = (c: Customer, v: Vehicle) => {
    pickCustomer(c);
    pickVehicle(v);
  };

  /**
   * The registry step. It runs after the answer about the garage's own cars,
   * because the garage's own description of a car wins. The registry gives
   * values only for the details that are still empty after that.
   * Same rule as the web form.
   */
  const fillFromRegistry = async (typed: string, knownCars: readonly Vehicle[]): Promise<void> => {
    const readForm = (): TicketForm => fillFromKnownPlate(formRef.current, knownCars);
    const fill: RegistryFill | null = await findRegistryFill(typed, readForm);
    if (fill === null) {
      return;
    }

    setForm((prev: TicketForm): TicketForm => applyRegistryFill(prev, fill));
    setRegistryFill(fill);
  };

  /**
   * If the plate changed, the registry values on the form describe another car.
   * Thus we remove them before we ask about the new plate.
   */
  const dropEarlierRegistryFill = (typed: string): void => {
    if (registryFill === null || isRegistryFillOf(registryFill, typed)) {
      return;
    }

    /**
     * The steps after this one read the form before the next render.
     * Thus the copy in the ref gets the change now.
     */
    formRef.current = dropRegistryFill(formRef.current, registryFill);
    setForm((prev: TicketForm): TicketForm => dropRegistryFill(prev, registryFill));
    setRegistryFill(null);
  };

  /* A known plate fills the car's blanks — and, while the customer half is
     still blank, the car's customer too (2026-11-18): one is filled in,
     several are offered. A customer already typed is left alone. Same rule as
     the web form. */
  const fillKnownPlate = () => {
    setOwnerChoices([]);
    const typed = form.licensePlate;
    if (!typed.trim()) return;
    dropEarlierRegistryFill(typed);
    void ownersOfPlate(typed)
      .then((owners): Vehicle[] => {
        const knownCars: Vehicle[] = owners.map((o) => o.vehicle);
        const now = formRef.current;
        if (!owners.length || now.licensePlate !== typed) return knownCars;
        setForm((prev) => fillFromKnownPlate(prev, knownCars));
        if (!isCustomerBlank(now)) return knownCars;
        if (owners.length === 1) fillCustomer(owners[0].customer);
        else setOwnerChoices(owners);
        return knownCars;
      })
      .catch((): Vehicle[] => [])
      .then((knownCars: Vehicle[]): Promise<void> => fillFromRegistry(typed, knownCars));
  };

  /**
   * A ticket that opens from an appointment starts with a customer and a plate.
   * The appointment keeps the name and the phone only. Thus the form reads the
   * rest of the customer record and the details of the car one time, as if a
   * person picked the customer and typed the plate.
   */
  const fillKnownPlateRef = useRef<() => void>(fillKnownPlate);
  useEffect((): void => {
    fillKnownPlateRef.current = fillKnownPlate;
  });
  useEffect((): void => {
    const customerId: string | null = origin?.initialForm.customerId ?? null;
    if (!origin) {
      return;
    }

    const readCustomer: Promise<void> = customerId === null
      ? Promise.resolve()
      : getCustomer(customerId)
        .then((customer: CustomerWithVehicles | null): void => {
          if (customer) {
            fillCustomer(customer);
          }
        })
        .catch((): void => {});

    void readCustomer.then((): void => fillKnownPlateRef.current());
    /** The origin does not change while the form is open. The effect runs one time. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* This customer's car already has a work order open — anything not yet
     closed, and closed means paid AND billed. Allowed, but asked about on
     save: usually it is the same car being opened twice. A paid ticket's bill
     is asked of the server; until it answers, paid counts as closed. */
  const who = { plate: form.licensePlate, customerId: form.customerId, phone: form.customerPhone };
  const onCar = ticketsOnCarFor(tickets, who);
  const paidKeys = onCar.filter((x) => x.st === 'paid').map((x) => x.k).join(',');
  const billed = useBilled(paidKeys);
  const openTickets = openTicketsFor(onCar, who, billed ?? new Set(paidKeys.split(',')));

  /* The two numbers, checked against everybody on file. The phone may be
     shared — a couple, a company, a parent paying for a student's car — so a
     match is an offer to attach the ticket to that customer and nothing more.
     The ת״ז may not be shared: it is unique per garage, so a match has to be
     answered before the ticket can be saved, or the ticket would carry a number
     that belongs to somebody else. Same rule as the web intake form. */
  const conflict = phoneConflict(customers, {
    phone: form.customerPhone,
    name: form.customerName,
    pickedId: form.customerId,
  });

  const idConflict = idNumberConflict(customers, {
    idNumber: form.idNumber,
    name: form.customerName,
    ownerId: form.customerId,
  });

  /**
   * The rule is in @garage/shared, and it reads the kind of the ticket.
   * A business with both modules has no kind until the person selects one.
   * The screen does not show the form then, so the mechanics rule is a safe stand-in.
   */
  const missing: RequiredField[] = missingRequiredFields(form, kind ?? TicketKind.Mechanics);
  const canSave = missing.length === 0 && !idConflict;
  const total = worksSummary(works).total;

  const save = async (openAnother = false) => {
    if (!canSave || saving || kind === null) return;
    if (openTickets.length && !openAnother) {
      Alert.alert(
        t('create.openTicket.title'),
        t('create.openTicket.body', {
          name: form.customerName,
          plate: form.licensePlate,
          keys: openTickets.map((o) => o.k).join(', '),
        }),
        [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('create.openTicket.another'), onPress: () => { void save(true); } },
          ...(onOpenTicket
            ? [{ text: t('create.openTicket.goTo'), onPress: () => onOpenTicket(openTickets[0].k) }]
            : []),
        ],
      );
      return;
    }
    setSaving(true);
    try {
      const key = await addTicket(withOrigin(buildNewTicket({ form, works, existing: tickets, kind }), origin));
      onCreated(key);
    } catch (e: any) {
      Alert.alert(t('create.saveFailed'), e?.message ?? t('create.saveFailedBody'));
      setSaving(false);
    }
  };

  const confirmLeave = () => {
    if (!isDirty(form, works, search)) return onClose();
    Alert.alert(t('create.leave.title'), t('create.leave.body'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('ticket.leave.confirm'), style: 'destructive', onPress: onClose },
    ]);
  };

  /**
   * The tablet calls this before it shows a ticket in place of the form.
   * A new ticket needs its own checks before it is saved.
   * Thus the person can only stay on the form or leave it.
   */
  const askBeforeSwitch = (proceed: () => void): void => {
    if (saving || !isDirty(form, works, search)) {
      proceed();
      return;
    }

    Alert.alert(t('create.leave.title'), t('create.leave.body'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('ticket.switch.discard'), style: 'destructive', onPress: proceed },
    ]);
  };

  leaveGuard.current = askBeforeSwitch;

  return (
    <KeyboardAvoidingView style={s.screen} behavior={KEYBOARD_BEHAVIOR}>
      <View
        style={{
          backgroundColor: C.card,
          paddingTop: embedded ? 12 : insets.top + 6,
          borderBottomWidth: 1,
          borderBottomColor: C.line,
        }}
      >
        <View style={[s.rowBetween, { paddingHorizontal: 14, paddingBottom: 10 }]}>
          <View style={{ width: 22 }} />
          <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }}>{t('create.title')}</Text>
          <Pressable
            onPress={confirmLeave}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
          >
            <Text style={{ fontSize: 22, color: C.ink }}>{embedded ? '✕' : '›'}</Text>
          </Pressable>
        </View>
        {kind !== null && hasKindChoice(modules) ? (
          <ChosenKind kind={kind} onChange={(): void => setKind(null)} />
        ) : null}
      </View>

      {/**
        * A business with both modules selects the kind of the ticket first.
        * The typed values are in the state of this screen, so a person who
        * goes back to the question does not lose them.
        */}
      {kind === null ? (
        <KindChoice kinds={openableKinds(modules)} onPick={setKind} />
      ) : (
        <>
          <ScrollView
            contentContainerStyle={{ padding: 12, gap: 12, paddingBottom: 140 }}
            keyboardShouldPersistTaps="handled"
          >
            <CustomerSection
              form={form}
              onSet={set}
              customers={customers}
              vehicles={vehicles}
              conflict={conflict}
              idConflict={idConflict}
              vehicleChoices={vehicleChoices}
              onPickCustomer={pickCustomer}
              onPickVehicle={pickVehicle}
              onPickPlate={pickPlate}
              search={search}
              onSearch={setSearch}
            />

            <VehicleSection
              form={form}
              onSet={set}
              onPlateDone={fillKnownPlate}
              isFromRegistry={isRegistryFillOf(registryFill, form.licensePlate)}
              ownerChoices={ownerChoices}
              onPickOwner={(o) => fillCustomer(o.customer)}
              openTicketKey={openTickets[0]?.k ?? null}
              onGoToOpenTicket={onOpenTicket}
            />

            <View style={[s.card, { gap: 10 }]}>
              <Field label={t('create.fields.details')}>
                <TextInput
                  style={[s.input, { minHeight: 70 }]}
                  multiline
                  value={form.details}
                  onChangeText={(v) => set('details', v)}
                />
              </Field>
            </View>

            <WorksSection works={works} onChange={setWorks} />
          </ScrollView>

          <View
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              flexDirection: 'row-reverse',
              alignItems: 'center',
              gap: 10,
              padding: 12,
              paddingBottom: insets.bottom + 10,
              backgroundColor: C.card,
              borderTopWidth: 1,
              borderTopColor: C.line,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={[s.dim, { fontSize: 11 }]}>{t('create.totalLabel')}</Text>
              <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }}>{money(total)}</Text>
              {/* Why the button is dimmed, next to the button. A ת״ז held by
                  somebody else refuses the save just as a blank field does, and is
                  named the same way — the difference is that it is answered up in
                  the customer block rather than by typing here. */}
              {missing.length > 0 ? (
                <Text style={{ fontSize: 11, fontWeight: '700', color: C.danger }}>
                  {t('create.missing', {
                    fields: missing.map((f) => t(`create.required.${f}`)).join(', '),
                  })}
                </Text>
              ) : idConflict ? (
                <Text style={{ fontSize: 11, fontWeight: '700', color: C.danger }}>
                  {t('create.idConflict.blocks')}
                </Text>
              ) : null}
            </View>
            <Button
              label={t('create.submit')}
              onPress={() => { void save(); }}
              busy={saving}
              disabled={!canSave}
              style={{ paddingHorizontal: 28 }}
            />
          </View>
        </>
      )}
    </KeyboardAvoidingView>
  );
}

/**
 * The ticket with the link to its appointment and the worker of the appointment.
 * The data layer writes the link after the server gives the ticket its number.
 */
function withOrigin(ticket: Ticket, origin: TicketOrigin | undefined): Ticket {
  if (!origin) {
    return ticket;
  }

  return { ...ticket, appointmentId: origin.appointmentId, who: origin.workerCode };
}

/* The customers this form can be talking about, asked of the database: the ones
   the search box finds (with their cars), and whoever already holds the phone
   or ת״ז being typed — which is what the two warnings are judged against.

   It used to load every customer and every car and work over those — capped at
   1000 rows each by PostgREST, so on a large garage most customers could not
   be found and a taken phone could read as free. Each question is sent once
   typing pauses; a reply to an older question is dropped. Re-asked when
   somebody else adds or edits a customer, as before. */
const PAUSE_MS = 300;
const SEARCH_FETCH = 20;

function useSettled(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), PAUSE_MS);
    return () => clearTimeout(id);
  }, [value]);
  return settled;
}

function useCustomerDirectory(search: string, phone: string, idNumber: string) {
  const q = useSettled(search.trim());
  const digits = useSettled(isUsablePhone(phone) ? phone.replace(/\D/g, '') : '');
  const id = useSettled(idNumber.trim());
  const [found, setFound] = useState<CustomerWithVehicles[]>([]);
  const [holders, setHolders] = useState<Customer[]>([]);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const off = subscribeToTable('customers', () => setTick((n) => n + 1));
    const offVehicles = subscribeToTable('vehicles', () => setTick((n) => n + 1));
    return () => { off(); offVehicles(); };
  }, []);

  useEffect(() => {
    let alive = true;
    if (!q) { setFound([]); return; }
    searchCustomers({ query: q, pageSize: SEARCH_FETCH })
      .then((p) => { if (alive) setFound(p.rows); })
      .catch(() => {});
    return () => { alive = false; };
  }, [q, tick]);

  useEffect(() => {
    let alive = true;
    Promise.all([
      digits ? customersWithPhone(digits) : Promise.resolve([] as Customer[]),
      id ? customerHoldingIdNumber(id).then((c) => (c ? [c] : [])) : Promise.resolve([] as Customer[]),
    ])
      .then(([byPhone, byId]) => { if (alive) setHolders([...byPhone, ...byId]); })
      .catch(() => {});
    return () => { alive = false; };
  }, [digits, id, tick]);

  return useMemo(() => {
    const seen = new Set(found.map((c) => c.id));
    return {
      customers: [...found, ...holders.filter((c) => !seen.has(c.id))] as Customer[],
      vehicles: found.flatMap((c) => c.vehicles ?? []),
    };
  }, [found, holders]);
}

/** Which of these paid tickets (comma-joined keys) carry a live bill; null
 *  until the server has answered for exactly these keys. */
function useBilled(paidKeys: string): Set<string> | null {
  const settled = useSettled(paidKeys);
  const [answer, setAnswer] = useState<{ key: string; set: Set<string> } | null>(null);
  useEffect(() => {
    if (!settled) return;
    let alive = true;
    ticketsBilled(settled.split(','))
      .then((set) => { if (alive) setAnswer({ key: settled, set }); })
      .catch(() => {});
    return () => { alive = false; };
  }, [settled]);
  if (!paidKeys) return new Set();
  return answer?.key === paidKeys ? answer.set : null;
}
