// @vitest-environment jsdom
// The module reaches lib/supabase, which builds a client against window on import.
import {
  RequiredField, requiredFields, setCurrentGarage, TicketKind,
  type Customer, type GarageModules, type Ticket, type Vehicle,
} from '@garage/shared';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyForm, useNewTicket, type TicketForm } from './useNewTicket';

/* Unconfigured, so the hook skips its load-and-subscribe effect. These tests
   are about the form's own rules, not about what the tables contain. */
vi.mock('../../lib/supabase', () => ({ isConfigured: false }));

/* A ticket is the only way a customer gets created, and create_ticket matches
   an existing one by ת״ז then phone. So a ticket saved with a name and nothing
   else used to mint a new customer on every visit — these are the guards that
   stop it at the form. */

const form = (over: Partial<TicketForm>): TicketForm => ({ ...emptyForm, ...over });

const complete = {
  customerName: 'ישראל ישראלי',
  customerPhone: '050-1234567',
  licensePlate: '12-345-67',
  manufacturer: 'טויוטה',
  km: '88900',
  keyReceived: true,
};

describe('a plate already on file', () => {
  const kia = {
    id: 'v1', customer_id: 'c1', plate: '12345678', manufacturer: 'קיה', model: 'נירו',
    year: '2022', km: '3000', vehicle_code: '4111',
  };
  const person = (id: string, name: string, phone: string) => ({
    id, name, phone, id_number: null, email: null, address: null, city: 'חיפה', kind: 'פרטי',
  } as unknown as Customer);

  /** The hook against a database whose car under 12345678 is linked to `owners`. */
  const withOwners = async (owners: Customer[]) => {
    vi.resetModules();
    vi.doMock('../../lib/supabase', () => ({ isConfigured: true }));
    vi.doMock('@garage/shared', async (importActual) => ({
      ...(await importActual<typeof import('@garage/shared')>()),
      // The car's links and who they are, however the plate was typed — asked of the database.
      ownersOfPlate: vi.fn(async (plate: string) => (plate.replace(/\D/g, '') === '12345678'
        ? owners.map((customer, i) => ({ vehicle: { ...kia, id: `v${i}`, customer_id: customer.id }, customer }))
        : [])),
    }));
    const { useNewTicket: fresh } = await import('./useNewTicket');
    const hook = renderHook(() => fresh({ tickets: [], setTickets: vi.fn(), onDone: vi.fn() }));
    await act(async () => { await Promise.resolve(); });
    return hook;
  };

  const typePlate = async (result: { current: ReturnType<typeof useNewTicket> }) => {
    act(() => { result.current.set('licensePlate', '12-345-678'); });
    await act(async () => { result.current.fillKnownPlate(); await Promise.resolve(); });
  };

  afterEach(() => {
    vi.doUnmock('../../lib/supabase');
    vi.doUnmock('@garage/shared');
  });

  it('fills the blanks from that car and keeps what was typed', async () => {
    const { result } = await withOwners([person('c1', 'דנה', '0501111111')]);
    act(() => { result.current.set('model', 'נירו EV'); });
    await typePlate(result);

    await waitFor(() => expect(result.current.form.manufacturer).toBe('קיה'));
    expect(result.current.form).toMatchObject({
      manufacturer: 'קיה', model: 'נירו EV', year: '2022', vehicleCode: '4111', km: '',
    });
  });

  it('fills the customer when the car has one and the customer half is blank', async () => {
    const { result } = await withOwners([person('c1', 'דנה', '0501111111')]);
    await typePlate(result);

    await waitFor(() => expect(result.current.form.customerId).toBe('c1'));
    expect(result.current.form).toMatchObject({ customerName: 'דנה', customerPhone: '0501111111', city: 'חיפה' });
    expect(result.current.ownerChoices).toEqual([]);
  });

  it('offers the owners to choose from when several share the car', async () => {
    const { result } = await withOwners([person('c1', 'דנה', '0501111111'), person('c2', 'יוסי', '0502222222')]);
    await typePlate(result);

    await waitFor(() => expect(result.current.ownerChoices).toHaveLength(2));
    expect(result.current.form.customerId).toBeNull();

    act(() => result.current.pickOwner(result.current.ownerChoices[1]));
    expect(result.current.form).toMatchObject({ customerId: 'c2', customerName: 'יוסי', licensePlate: '12-345-678' });
    expect(result.current.ownerChoices).toEqual([]);
  });

  it('leaves a customer already typed alone — a new driver of a known car', async () => {
    const { result } = await withOwners([person('c1', 'דנה', '0501111111')]);
    act(() => { result.current.set('customerName', 'משה'); });
    await typePlate(result);

    await waitFor(() => expect(result.current.form.manufacturer).toBe('קיה'));
    expect(result.current.form).toMatchObject({ customerId: null, customerName: 'משה' });
    expect(result.current.ownerChoices).toEqual([]);
  });
});

describe('a car already open for this customer', () => {
  const open = {
    k: 'GAR-7', job: 'W-7', st: 'appr', plate: '12-345-67', phone: '050-1234567', customerId: null,
  } as unknown as import('@garage/shared').Ticket;

  const fill = (result: { current: ReturnType<typeof useNewTicket> }) => act(() => {
    for (const [k, v] of Object.entries(complete)) result.current.set(k as keyof TicketForm, v as never);
  });

  it('asks before saving, and saves when told to open another', () => {
    const setTickets = vi.fn();
    const onDone = vi.fn();
    const { result } = renderHook(() => useNewTicket({ tickets: [open], setTickets, onDone }));
    fill(result);

    expect(result.current.openTickets.map((x) => x.k)).toEqual(['GAR-7']);
    act(() => { result.current.submit(); });
    expect(result.current.askOpenTicket).toBe(true);
    expect(setTickets).not.toHaveBeenCalled();

    act(() => result.current.confirmOpenAnother());
    expect(setTickets).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalled();
  });

  it('goes to the open ticket instead, saving nothing', () => {
    const setTickets = vi.fn();
    const onOpenTicket = vi.fn();
    const { result } = renderHook(() =>
      useNewTicket({ tickets: [open], setTickets, onDone: vi.fn(), onOpenTicket }));
    fill(result);
    act(() => { result.current.submit(); });
    act(() => result.current.goToOpenTicket('GAR-7'));
    expect(onOpenTicket).toHaveBeenCalledWith('GAR-7');
    expect(setTickets).not.toHaveBeenCalled();
  });

  /* Closed means paid AND billed, and whether it was billed is asked of the
     server — so these run against a mocked one. */
  const withBills = async (billedKeys: string[]) => {
    vi.resetModules();
    vi.doMock('../../lib/supabase', () => ({ isConfigured: true }));
    vi.doMock('@garage/shared', async (importActual) => ({
      ...(await importActual<typeof import('@garage/shared')>()),
      searchCustomers: vi.fn(async () => ({ rows: [], total: 0 })),
      customersWithPhone: vi.fn(async () => []),
      customerHoldingIdNumber: vi.fn(async () => null),
      ticketsBilled: vi.fn(async (keys: string[]) => new Set(keys.filter((k) => billedKeys.includes(k)))),
    }));
    const { useNewTicket: fresh } = await import('./useNewTicket');
    const setTickets = vi.fn();
    const hook = renderHook(() =>
      fresh({ tickets: [{ ...open, st: 'paid' }], setTickets, onDone: vi.fn() }));
    fill(hook.result as never);
    return { ...hook, setTickets };
  };

  it('asks about a paid one that has no invoice yet', async () => {
    const { result } = await withBills([]);
    await waitFor(() => expect(result.current.openTickets.map((x) => x.k)).toEqual(['GAR-7']));
    act(() => { result.current.submit(); });
    expect(result.current.askOpenTicket).toBe(true);
    vi.doUnmock('../../lib/supabase');
    vi.doUnmock('@garage/shared');
  });

  it('does not ask about a paid one with its invoice — that one is closed', async () => {
    const { result, setTickets } = await withBills(['GAR-7']);
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect(result.current.openTickets).toEqual([]);
    act(() => { result.current.submit(); });
    expect(result.current.askOpenTicket).toBe(false);
    expect(setTickets).toHaveBeenCalledTimes(1);
    vi.doUnmock('../../lib/supabase');
    vi.doUnmock('@garage/shared');
  });
});

describe('the picked customer id', () => {
  const dana: Customer = {
    id: 'cust-1', name: 'דנה', phone: null, id_number: null,
    email: null, address: null, city: null, kind: 'פרטי',
  } as Customer;

  const setup = () =>
    renderHook(() => useNewTicket({ tickets: [], setTickets: vi.fn(), onDone: vi.fn() }));

  it('is set by picking a match, alongside the details it fills in', () => {
    const { result } = setup();
    act(() => result.current.pickCustomer(dana));
    expect(result.current.form.customerId).toBe('cust-1');
    expect(result.current.form.customerName).toBe('דנה');
  });

  it('is dropped when the name, the phone or the ת״ז is typed over', () => {
    for (const field of ['customerName', 'customerPhone', 'idNumber'] as const) {
      const { result } = setup();
      act(() => result.current.pickCustomer(dana));
      act(() => result.current.set(field, 'משהו אחר'));
      expect(result.current.form.customerId).toBeNull();
    }
  });

  it('survives editing a detail of that same person', () => {
    const { result } = setup();
    act(() => result.current.pickCustomer(dana));
    act(() => result.current.set('address', 'הרצל 1'));
    act(() => result.current.set('licensePlate', '12-345-67'));
    expect(result.current.form.customerId).toBe('cust-1');
  });

  it('is set by picking a plate, and that car is filled without asking which', () => {
    const car = (id: string, plate: string, manufacturer: string): Vehicle => ({
      id, customer_id: 'cust-1', plate, manufacturer, model: null, year: null, km: '1000', vehicle_code: null,
    });
    const { result } = setup();
    act(() => result.current.pickPlate(dana, car('v2', '98-765-43', 'מאזדה')));
    expect(result.current.form.customerId).toBe('cust-1');
    expect(result.current.form.licensePlate).toBe('98-765-43');
    expect(result.current.form.manufacturer).toBe('מאזדה');
    expect(result.current.vehicleChoices).toEqual([]);
    // The car's last reading is not this visit's: km is left for the advisor to read off.
    expect(result.current.form.km).toBe('');
  });
});

/* When a field is allowed to say it is wrong. A form that turns red before it
   has been filled in is telling somebody off for not having typed yet. */
describe('the field-level indication', () => {
  const setup = () =>
    renderHook(() => useNewTicket({ tickets: [], setTickets: vi.fn(), onDone: vi.fn() }));

  it('says nothing about an untouched blank form', () => {
    const { result } = setup();
    expect(result.current.invalid(RequiredField.CustomerName)).toBe(false);
    expect(result.current.invalid(RequiredField.KeyReceived)).toBe(false);
  });

  it('marks a field once it has been left empty', () => {
    const { result } = setup();
    act(() => result.current.touch(RequiredField.CustomerName));

    expect(result.current.invalid(RequiredField.CustomerName)).toBe(true);
    // and only that one — the rest have still not been visited
    expect(result.current.invalid(RequiredField.LicensePlate)).toBe(false);
  });

  it('marks everything still missing once saving was attempted', () => {
    const { result } = setup();
    act(() => { result.current.submit(); });

    for (const field of requiredFields(TicketKind.Mechanics)) {
      expect(result.current.invalid(field)).toBe(true);
    }
  });

  it('stops marking a field as soon as it is filled in', () => {
    const { result } = setup();
    act(() => { result.current.submit(); });
    expect(result.current.invalid(RequiredField.CustomerName)).toBe(true);

    act(() => result.current.set('customerName', 'ישראל ישראלי'));
    expect(result.current.invalid(RequiredField.CustomerName)).toBe(false);
  });

  it('refuses to submit while anything is missing, and says so by returning false', () => {
    const { result } = setup();
    let saved: boolean | undefined;
    act(() => { saved = result.current.submit(); });
    expect(saved).toBe(false);
  });

  it('submits once every required field is answered', () => {
    const onDone = vi.fn();
    const { result } = renderHook(() =>
      useNewTicket({ tickets: [], setTickets: vi.fn(), onDone }),
    );

    act(() => {
      result.current.set('customerName', 'ישראל ישראלי');
      result.current.set('customerPhone', '050-1234567');
      result.current.set('licensePlate', '12-345-67');
      result.current.set('manufacturer', 'טויוטה');
      result.current.set('km', '88900');
      result.current.set('keyReceived', true);
    });

    let saved: boolean | undefined;
    act(() => { saved = result.current.submit(); });

    expect(saved).toBe(true);
    expect(onDone).toHaveBeenCalled();
  });

  /* Saving is synchronous and then navigates, so nothing is disabled while the
     write is in flight. A second press in that window used to produce a second
     ticket for the same car — a different GAR- key, because create_ticket takes
     its number from a counter and cannot tell the two apart. */
  it('saves one ticket however many times the button is pressed', () => {
    const setTickets = vi.fn();
    const { result } = renderHook(() =>
      useNewTicket({ tickets: [], setTickets, onDone: vi.fn() }),
    );

    act(() => {
      result.current.set('customerName', 'ישראל ישראלי');
      result.current.set('customerPhone', '050-1234567');
      result.current.set('licensePlate', '12-345-67');
      result.current.set('manufacturer', 'טויוטה');
      result.current.set('km', '88900');
      result.current.set('keyReceived', true);
    });

    act(() => { result.current.submit(); result.current.submit(); result.current.submit(); });

    expect(setTickets).toHaveBeenCalledTimes(1);
  });
});

/* The shell asks before a started intake is thrown away — by the sidebar, Back,
   or signing out — so the form has to say when it has been started, and stop
   saying so once the ticket is saved. */
describe('reporting a started form', () => {
  const setup = () => {
    const reports: boolean[] = [];
    const onDirtyChange = (started: boolean) => { reports.push(started); };
    const view = renderHook(() =>
      useNewTicket({ tickets: [], setTickets: vi.fn(), onDone: vi.fn(), onDirtyChange }),
    );
    return { ...view, reports };
  };

  it('reports a blank form as not started', () => {
    const { reports } = setup();
    expect(reports[reports.length - 1]).toBe(false);
  });

  it('reports started from the first thing typed, before anything is complete', () => {
    const { result, reports } = setup();
    act(() => result.current.set('customerSearch', 'ד'));
    expect(reports[reports.length - 1]).toBe(true);
  });

  it('counts a work added with nothing else filled in', () => {
    const { result, reports } = setup();
    act(() => result.current.setWorks([{ id: 'w1', items: [] } as never]));
    expect(reports[reports.length - 1]).toBe(true);
  });

  it('reports not started once the ticket is saved, before it navigates away', () => {
    const { result, reports } = setup();
    act(() => {
      result.current.set('customerName', 'ישראל ישראלי');
      result.current.set('customerPhone', '050-1234567');
      result.current.set('licensePlate', '12-345-67');
      result.current.set('manufacturer', 'טויוטה');
      result.current.set('km', '88900');
      result.current.set('keyReceived', true);
    });
    expect(reports[reports.length - 1]).toBe(true);

    act(() => { result.current.submit(); });
    expect(reports[reports.length - 1]).toBe(false);
  });
});

describe('a ticket opened from an appointment', () => {
  const initial: Partial<TicketForm> = {
    customerId: null,
    customerName: 'דנה כהן',
    customerPhone: '050-1234567',
    licensePlate: '12-345-67',
    details: 'טיפול 30,000',
    technician: 'dk',
  };

  it('starts with the values of the appointment', () => {
    const { result } = renderHook(() =>
      useNewTicket({ tickets: [], setTickets: vi.fn(), onDone: vi.fn(), initial, appointmentId: 'a1' }));

    expect(result.current.form).toMatchObject(initial);
    /** The car and the key are of this visit. A person still types them. */
    expect(result.current.missing).toEqual(['manufacturer', 'km', 'keyReceived']);
  });

  it('counts as started, so the page asks before it is left', () => {
    const onDirtyChange = vi.fn();
    renderHook(() =>
      useNewTicket({ tickets: [], setTickets: vi.fn(), onDone: vi.fn(), onDirtyChange, initial, appointmentId: 'a1' }));

    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it('puts the appointment on the ticket that it saves', () => {
    const setTickets = vi.fn();
    const { result } = renderHook(() =>
      useNewTicket({ tickets: [], setTickets, onDone: vi.fn(), initial, appointmentId: 'a1' }));

    act(() => {
      result.current.set('manufacturer', 'טויוטה');
      result.current.set('km', '88900');
      result.current.set('keyReceived', true);
    });
    act(() => { result.current.submit(); });

    const update = setTickets.mock.calls[0][0] as (previous: import('@garage/shared').Ticket[]) => import('@garage/shared').Ticket[];
    expect(update([])[0]).toMatchObject({
      appointmentId: 'a1', customer: 'דנה כהן', plate: '12-345-67', notes: 'טיפול 30,000', who: 'dk',
    });
  });

  it('saves no appointment on a ticket that opens empty', () => {
    const setTickets = vi.fn();
    const { result } = renderHook(() => useNewTicket({ tickets: [], setTickets, onDone: vi.fn() }));

    act(() => {
      for (const [key, value] of Object.entries(complete)) {
        result.current.set(key as keyof TicketForm, value as never);
      }
    });
    act(() => { result.current.submit(); });

    const update = setTickets.mock.calls[0][0] as (previous: import('@garage/shared').Ticket[]) => import('@garage/shared').Ticket[];
    expect('appointmentId' in update([])[0]).toBe(false);
  });
});

describe('the kind of a new ticket', () => {
  type TicketsUpdate = (previous: Ticket[]) => Ticket[];

  /** The hook reads the modules from the signed-in business, so each test signs one in. */
  const signInBusiness = (modules: GarageModules): void => {
    setCurrentGarage({
      id: 'g1',
      name: 'מוסך הבדיקה',
      role: 'admin',
      modules,
    });
  };

  const fillRequired = (set: (key: keyof TicketForm, value: never) => void): void => {
    for (const [key, value] of Object.entries(complete)) {
      set(key as keyof TicketForm, value as never);
    }
  };

  afterEach(() => {
    setCurrentGarage(null);
  });

  it('asks nothing in a business with mechanics only', () => {
    signInBusiness({ hasMechanics: true, hasBodyShop: false });
    const { result } = renderHook(() => useNewTicket({ tickets: [], setTickets: vi.fn(), onDone: vi.fn() }));

    expect(result.current.kind).toBe(TicketKind.Mechanics);
  });

  it('asks nothing in a business with a body shop only', () => {
    signInBusiness({ hasMechanics: false, hasBodyShop: true });
    const { result } = renderHook(() => useNewTicket({ tickets: [], setTickets: vi.fn(), onDone: vi.fn() }));

    expect(result.current.kind).toBe(TicketKind.BodyShop);
  });

  it('has no kind in a business with both modules until a person selects one', () => {
    signInBusiness({ hasMechanics: true, hasBodyShop: true });
    const { result } = renderHook(() => useNewTicket({ tickets: [], setTickets: vi.fn(), onDone: vi.fn() }));

    expect(result.current.kind).toBeNull();

    act(() => { result.current.setKind(TicketKind.BodyShop); });
    expect(result.current.kind).toBe(TicketKind.BodyShop);
  });

  it('saves the selected kind on the ticket', () => {
    signInBusiness({ hasMechanics: true, hasBodyShop: true });
    const setTickets = vi.fn();
    const { result } = renderHook(() => useNewTicket({ tickets: [], setTickets, onDone: vi.fn() }));

    act(() => {
      result.current.setKind(TicketKind.BodyShop);
      fillRequired(result.current.set);
    });
    act(() => { result.current.submit(); });

    const update = setTickets.mock.calls[0][0] as TicketsUpdate;
    expect(update([])[0].kind).toBe(TicketKind.BodyShop);
  });

  it('keeps the typed values when the person goes back to the question', () => {
    signInBusiness({ hasMechanics: true, hasBodyShop: true });
    const { result } = renderHook(() => useNewTicket({ tickets: [], setTickets: vi.fn(), onDone: vi.fn() }));

    act(() => {
      result.current.setKind(TicketKind.Mechanics);
      result.current.set('licensePlate', '12-345-67');
    });
    act(() => { result.current.setKind(null); });
    act(() => { result.current.setKind(TicketKind.BodyShop); });

    expect(result.current.form.licensePlate).toBe('12-345-67');
  });

  /** The customer, the phone, the plate and the manufacturer. No reading and no key. */
  const bodyShopFields = {
    customerName: complete.customerName,
    customerPhone: complete.customerPhone,
    licensePlate: complete.licensePlate,
    manufacturer: complete.manufacturer,
  };

  const fillBodyShopFields = (set: (key: keyof TicketForm, value: never) => void): void => {
    for (const [key, value] of Object.entries(bodyShopFields)) {
      set(key as keyof TicketForm, value as never);
    }
  };

  it('saves a body-shop ticket with no reading and no key', () => {
    signInBusiness({ hasMechanics: true, hasBodyShop: true });
    const setTickets = vi.fn();
    const { result } = renderHook(() => useNewTicket({ tickets: [], setTickets, onDone: vi.fn() }));

    act(() => {
      result.current.setKind(TicketKind.BodyShop);
      fillBodyShopFields(result.current.set);
    });
    expect(result.current.missing).toEqual([]);
    expect(result.current.isRequired(RequiredField.Km)).toBe(false);
    expect(result.current.isRequired(RequiredField.KeyReceived)).toBe(false);

    let isSaved: boolean | undefined;
    act(() => { isSaved = result.current.submit(); });

    expect(isSaved).toBe(true);
    const update = setTickets.mock.calls[0][0] as TicketsUpdate;
    expect(update([])[0]).toMatchObject({ kind: TicketKind.BodyShop, epic: 'body', flags: ['new'] });
  });

  it('still needs the customer on a body-shop ticket', () => {
    signInBusiness({ hasMechanics: false, hasBodyShop: true });
    const { result } = renderHook(() => useNewTicket({ tickets: [], setTickets: vi.fn(), onDone: vi.fn() }));

    act(() => {
      result.current.set('licensePlate', complete.licensePlate);
      result.current.set('manufacturer', complete.manufacturer);
    });

    expect(result.current.missing).toEqual([RequiredField.CustomerName, RequiredField.CustomerPhone]);
  });

  it('needs the reading and the key on a mechanics ticket in the same business', () => {
    signInBusiness({ hasMechanics: true, hasBodyShop: true });
    const setTickets = vi.fn();
    const { result } = renderHook(() => useNewTicket({ tickets: [], setTickets, onDone: vi.fn() }));

    act(() => {
      result.current.setKind(TicketKind.Mechanics);
      fillBodyShopFields(result.current.set);
    });

    expect(result.current.missing).toEqual([RequiredField.Km, RequiredField.KeyReceived]);
    expect(result.current.isRequired(RequiredField.Km)).toBe(true);

    let isSaved: boolean | undefined;
    act(() => { isSaved = result.current.submit(); });
    expect(isSaved).toBe(false);
    expect(setTickets).not.toHaveBeenCalled();
  });

  it('changes the required fields when the person changes the kind', () => {
    signInBusiness({ hasMechanics: true, hasBodyShop: true });
    const { result } = renderHook(() => useNewTicket({ tickets: [], setTickets: vi.fn(), onDone: vi.fn() }));

    act(() => {
      result.current.setKind(TicketKind.BodyShop);
      fillBodyShopFields(result.current.set);
    });
    expect(result.current.missing).toEqual([]);

    act(() => { result.current.setKind(TicketKind.Mechanics); });
    expect(result.current.missing).toEqual([RequiredField.Km, RequiredField.KeyReceived]);
  });

  it('gives a mechanics ticket the service work category', () => {
    signInBusiness({ hasMechanics: true, hasBodyShop: true });
    const setTickets = vi.fn();
    const { result } = renderHook(() => useNewTicket({ tickets: [], setTickets, onDone: vi.fn() }));

    act(() => {
      result.current.setKind(TicketKind.Mechanics);
      fillRequired(result.current.set);
    });
    act(() => { result.current.submit(); });

    const update = setTickets.mock.calls[0][0] as TicketsUpdate;
    expect(update([])[0].epic).toBe('service');
  });

  it('saves a mechanics ticket when no business is signed in', () => {
    const setTickets = vi.fn();
    const { result } = renderHook(() => useNewTicket({ tickets: [], setTickets, onDone: vi.fn() }));

    act(() => { fillRequired(result.current.set); });
    act(() => { result.current.submit(); });

    const update = setTickets.mock.calls[0][0] as TicketsUpdate;
    expect(update([])[0].kind).toBe(TicketKind.Mechanics);
  });
});

/**
 * The public vehicle registry fills the car details that the garage does not have.
 * These tests give the hook a garage with at most one car on file, and a registry
 * that knows the plates in the list.
 */
describe('a plate that the vehicle registry knows', () => {
  type Hook = { current: ReturnType<typeof useNewTicket> };

  const MAZDA_PLATE = '69-298-64';
  const SKODA_PLATE = '12-345-67';

  const REGISTRY_CARS: Record<string, Record<string, unknown>> = {
    '6929864': { tozeret_nm: 'מזדה יפן', kinuy_mishari: 'MAZDA 3', shnat_yitzur: 2008, degem_cd: 292 },
    '1234567': { tozeret_nm: "סקודה צ'כיה", kinuy_mishari: 'OCTAVIA', shnat_yitzur: 2021, degem_cd: 1174 },
  };

  const owner = {
    id: 'c1', name: 'דנה', phone: '0501111111', id_number: null, email: null, address: null, city: 'חיפה', kind: 'פרטי',
  } as unknown as Customer;

  /** The registry as the hook reaches it: one answer for each known plate. */
  const registry = (isWorking: boolean) => vi.fn(async (url: string): Promise<Response> => {
    if (!isWorking) {
      throw new Error('offline');
    }
    const plateDigits: string = /"mispar_rechev":"(\d+)"/.exec(decodeURIComponent(url))?.[1] ?? '';
    const car = REGISTRY_CARS[plateDigits];
    return new Response(JSON.stringify({ success: true, result: { records: car ? [car] : [] } }));
  });

  /** The hook in a garage that has `knownCar` on file, or no car at all. */
  const withRegistry = async (knownCar: Partial<Vehicle> | null = null, isWorking: boolean = true) => {
    vi.resetModules();
    const fetcher = registry(isWorking);
    vi.stubGlobal('fetch', fetcher);
    vi.doMock('../../lib/supabase', () => ({ isConfigured: true }));
    vi.doMock('@garage/shared', async (importActual) => ({
      ...(await importActual<typeof import('@garage/shared')>()),
      ownersOfPlate: vi.fn(async () => (knownCar ? [{ vehicle: knownCar, customer: owner }] : [])),
    }));
    const { useNewTicket: fresh } = await import('./useNewTicket');
    const hook = renderHook(() => fresh({ tickets: [], setTickets: vi.fn(), onDone: vi.fn() }));
    await act(async () => { await Promise.resolve(); });
    return { result: hook.result as Hook, fetcher };
  };

  const typePlate = async (result: Hook, plate: string): Promise<void> => {
    act(() => { result.current.set('licensePlate', plate); });
    await act(async () => { result.current.fillKnownPlate(); await Promise.resolve(); });
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock('../../lib/supabase');
    vi.doUnmock('@garage/shared');
  });

  it('fills the car details and shows the note', async () => {
    const { result } = await withRegistry();
    await typePlate(result, MAZDA_PLATE);

    await waitFor(() => expect(result.current.isFromRegistry).toBe(true));
    expect(result.current.form).toMatchObject({
      manufacturer: 'מאזדה', model: 'MAZDA 3', year: '2008', vehicleCode: '0292', km: '',
    });
  });

  it('never writes over a value that the person typed', async () => {
    const { result } = await withRegistry();
    act(() => { result.current.set('model', '3 ספורט'); });
    await typePlate(result, MAZDA_PLATE);

    await waitFor(() => expect(result.current.form.manufacturer).toBe('מאזדה'));
    expect(result.current.form).toMatchObject({ model: '3 ספורט', year: '2008' });
  });

  it('lets the garage\'s own car win, and fills only what the garage does not have', async () => {
    const { result } = await withRegistry({ id: 'v1', plate: '6929864', manufacturer: 'מאזדה', model: '3 האצ׳בק' });
    await typePlate(result, MAZDA_PLATE);

    await waitFor(() => expect(result.current.form.year).toBe('2008'));
    expect(result.current.form).toMatchObject({
      manufacturer: 'מאזדה', model: '3 האצ׳בק', year: '2008', vehicleCode: '0292',
    });
  });

  it('does not ask the registry when the garage has all the details', async () => {
    const { result, fetcher } = await withRegistry({
      id: 'v1', plate: '6929864', manufacturer: 'מאזדה', model: '3', year: '2009', vehicle_code: '0300',
    });
    await typePlate(result, MAZDA_PLATE);

    await waitFor(() => expect(result.current.form.manufacturer).toBe('מאזדה'));
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.current.isFromRegistry).toBe(false);
  });

  it('replaces the values of the earlier plate, and keeps a value that the person changed', async () => {
    const { result } = await withRegistry();
    await typePlate(result, MAZDA_PLATE);
    await waitFor(() => expect(result.current.form.manufacturer).toBe('מאזדה'));

    act(() => { result.current.set('model', 'אוקטביה RS'); });
    await typePlate(result, SKODA_PLATE);

    await waitFor(() => expect(result.current.form.manufacturer).toBe('סקודה'));
    expect(result.current.form).toMatchObject({ model: 'אוקטביה RS', year: '2021', vehicleCode: '1174' });
    expect(result.current.isFromRegistry).toBe(true);
  });

  it('leaves the form as it is when the registry does not know the plate', async () => {
    const { result, fetcher } = await withRegistry();
    await typePlate(result, '99-999-99');

    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(result.current.form).toMatchObject({ manufacturer: '', model: '', year: '', vehicleCode: '' });
    expect(result.current.isFromRegistry).toBe(false);
  });

  it('leaves the form as it is when the registry fails', async () => {
    const { result, fetcher } = await withRegistry(null, false);
    await typePlate(result, MAZDA_PLATE);

    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(result.current.form).toMatchObject({ manufacturer: '', model: '', year: '', vehicleCode: '' });
    expect(result.current.isFromRegistry).toBe(false);
  });
});
