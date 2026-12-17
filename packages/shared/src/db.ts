/* The one place that talks to Supabase.
   The UI keeps using the `Ticket` shape it always had - everything below
   maps between that shape and the tickets / works / work_items rows. */

import { linkAppointmentToTicket } from './appointments';
import { getClient, getProjectUrl, invokeError } from './client';
import type { Ticket, Worker } from './types';
import { clampDiscount, type PartRow, type TicketWork, type WorkDef } from './catalog';
import { fetchAll, pageRange, PAGE_SIZE, type Page } from './paging';
import { watchChanges } from './realtime';
import {
  hasPhotoStages, MECHANICS_PHOTO_LIMIT, photoLimit, PhotoStage, photoStageOf,
} from './photoRules';
import { ticketKindOf, type TicketKind } from './ticketKind';
import type { LearnedVehicleModel } from './vehicleCatalog';

/* ---------------- a code that is already taken ----------------

   `items` is unique on (garage_id, sku) and `work_defs` on (garage_id, code) —
   the catalogs are keyed by the code somebody dictates over a phone, so two
   rows sharing one is a catalog that cannot answer the question it exists to
   answer. Postgres refuses the insert and says so in a sentence nobody at a
   service desk can act on: 'duplicate key value violates unique constraint
   "items_garage_sku_key"'.

   Here so both apps recognise the same failure. Every screen that creates a
   catalog row checks the list it already has before writing — but that list
   was fetched at some point in the past, and between the check and the insert
   somebody at the counter can create the same code. This is the answer to that
   race, and it is the only one that is authoritative: the constraint is in the
   database, not in a list a client is holding. */
const UNIQUE_VIOLATION = '23505';

export const isDuplicateCodeError = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: string }).code === UNIQUE_VIOLATION;

/* ---------------- customers ---------------- */

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  /** A second number, optional ("טלפון נוסף"). Not part of the name+phone
   *  identity rule. Optional here too: absent on a database before
   *  20261203090000. */
  phone2?: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  kind: string;
  /** ת״ז / company registration number. Sensitive — see docs/PRODUCTION.md §6. */
  id_number: string | null;
}


export const createCustomer = async (c: Omit<Customer, 'id'>) => {
  const { data, error } = await getClient().from('customers').insert(c).select().single();
  if (error) throw error;
  return data as Customer;
};

export const updateCustomer = async (id: string, patch: Partial<Omit<Customer, 'id'>>) => {
  const { error } = await getClient().from('customers').update(patch).eq('id', id);
  if (error) throw error;
};

/* Who in this garage already holds this ת״ז.

   Asked of the database rather than of a list the screen loaded minutes ago.
   The in-memory check is what makes the warning appear while somebody types;
   this is what decides whether a save may go through — a customer added on
   another counter's screen is not in the list, and `customers_garage_id_number_key`
   would then reject the write with a constraint name instead of a person.

   At most one row can come back: that index is unique per garage. RLS scopes
   it, so there is no garage to pass and no other garage to reach. */
export const customerHoldingIdNumber = async (
  idNumber: string,
  exceptId?: string | null,
): Promise<Customer | null> => {
  const wanted = idNumber.trim();
  if (!wanted) return null;
  const query = getClient().from('customers').select('*').eq('id_number', wanted);
  const { data, error } = await (exceptId ? query.neq('id', exceptId) : query).maybeSingle();
  if (error) throw error;
  return (data as Customer) ?? null;
};

export const deleteCustomer = async (id: string) => {
  const { error } = await getClient().from('customers').delete().eq('id', id);
  if (error) throw error;
};

/* ---------------- vehicles (a customer's cars, for ticket auto-complete) ---------------- */

export interface Vehicle {
  id: string;
  customer_id: string;
  plate: string;
  manufacturer: string | null;
  model: string | null;
  year: string | null;
  km: string | null;
  vehicle_code: string | null;
  /** The car this link is to. Its details above are a mirror of the car's. */
  car_id?: string | null;
}

/** One car per plate per garage — the thing a service history is about.
 *  Customers reach it through `vehicles`, tickets through `tickets.car_id`.
 *  See 20261104090000_cars_one_per_plate.sql. */
export interface Car {
  id: string;
  plate: string;
  manufacturer: string | null;
  model: string | null;
  year: string | null;
  km: string | null;
  vehicle_code: string | null;
}

export interface CarOwner {
  id: string;
  name: string;
  phone: string | null;
}


/* ---------------- searching, a page at a time ----------------

   The customers and cars tables are read here, never whole: the database
   searches (search_customers / search_cars, 20261110120000) and only the page
   on screen comes back, with the count for the pager. Matching is the same
   the screens used to do in memory — name, phone by its digits, ת״ז, email,
   city, or a car's plate; for cars the plate, make, model or an owner. */

export type CustomerWithVehicles = Customer & { vehicles: Vehicle[] };
export type CarWithOwners = Car & { owners: CarOwner[] };

export interface PageQuery {
  query?: string;
  /** 1-based. */
  page?: number;
  pageSize?: number;
}

/** One page of the garage's customers matching `query`, each with their cars.
 *  An empty query lists them all, newest first. */
export const searchCustomers = async (
  { query = '', page = 1, pageSize = PAGE_SIZE }: PageQuery = {},
): Promise<Page<CustomerWithVehicles>> => {
  const [from, to] = pageRange(page, pageSize);
  const { data, error, count } = await getClient()
    .rpc('search_customers', { q: query.trim() }, { count: 'exact' })
    .select('*, vehicles(*)')
    .range(from, to);
  if (error) throw error;
  return { rows: (data ?? []) as CustomerWithVehicles[], total: count ?? 0 };
};

/** One customer with their cars, or null. */
export const getCustomer = async (id: string): Promise<CustomerWithVehicles | null> => {
  const { data, error } = await getClient()
    .from('customers').select('*, vehicles(*)').eq('id', id).maybeSingle();
  if (error) throw error;
  return (data as CustomerWithVehicles) ?? null;
};

/** Everyone whose phone is these digits — what the duplicate-phone warning and
 *  the name+phone rule are checked against. Asked of the database, so a
 *  customer beyond any loaded page is still seen. */
export const customersWithPhone = async (phone: string | null | undefined): Promise<Customer[]> => {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length < 3) return [];
  const { data, error } = await getClient()
    .rpc('search_customers', { q: digits })
    .select('*')
    .range(0, 49);
  if (error) throw error;
  return ((data ?? []) as Customer[]).filter((c) => (c.phone ?? '').replace(/\D/g, '') === digits);
};

/** One page of the garage's cars matching `query`, each with who drives it. */
export const searchCars = async (
  { query = '', page = 1, pageSize = PAGE_SIZE }: PageQuery = {},
): Promise<Page<CarWithOwners>> => {
  const [from, to] = pageRange(page, pageSize);
  const { data, error, count } = await getClient()
    .rpc('search_cars', { q: query.trim() }, { count: 'exact' })
    .select('id, plate, manufacturer, model, year, km, vehicle_code, vehicles(customers(id, name, phone))')
    .range(from, to);
  if (error) throw error;
  return { rows: ((data ?? []) as unknown as CarRow[]).map(withOwners), total: count ?? 0 };
};

/** The car on file under this plate, however it was typed, with its links. */
export const vehiclesForPlate = async (plate: string): Promise<Vehicle[]> => {
  const key = plate.toLowerCase().replace(/[^0-9a-z\u0590-\u05ff]/g, '');
  if (!key) return [];
  const { data, error } = await getClient()
    .from('cars').select('vehicles(*)').eq('plate_key', key).maybeSingle();
  if (error) throw error;
  return ((data as { vehicles?: Vehicle[] } | null)?.vehicles ?? []);
};

/** Every make and model already saved on this garage's cars, with how many
 *  carry each — what the intake form learns from. See mergeVehicleCatalog. */
export const listLearnedVehicleModels = async (): Promise<LearnedVehicleModel[]> => {
  const { data, error } = await getClient().rpc('garage_vehicle_models');
  if (error) throw error;
  return (data ?? []) as LearnedVehicleModel[];
};

/** A customer linked to a car, with the link itself. */
export interface PlateOwner {
  vehicle: Vehicle;
  customer: Customer;
}

/** Everyone the car under this plate is linked to, however the plate was
 *  typed — what the intake form fills the customer from when a known plate is
 *  typed by hand (2026-11-18). Empty for a plate not on file. */
export const ownersOfPlate = async (plate: string): Promise<PlateOwner[]> => {
  const key = plate.toLowerCase().replace(/[^0-9a-z\u0590-\u05ff]/g, '');
  if (!key) return [];
  const { data, error } = await getClient()
    .from('cars').select('vehicles(*, customers(*))').eq('plate_key', key).maybeSingle();
  if (error) throw error;
  // A many-to-one embed: PostgREST returns the customer as an object, not a list.
  const links = (data as { vehicles?: (Vehicle & { customers: Customer | null })[] } | null)?.vehicles ?? [];
  return links.flatMap(({ customers, ...vehicle }) => (customers ? [{ vehicle, customer: customers }] : []));
};

type CarRow = Car & { vehicles: { customers: CarOwner | null }[] };
// A many-to-one embed: PostgREST returns the customer as an object, not a list.
const withOwners = ({ vehicles, ...car }: CarRow): CarWithOwners => ({
  ...car,
  owners: (vehicles ?? []).map((v) => v.customers).filter((c): c is CarOwner => Boolean(c)),
});

export const getCar = async (id: string): Promise<{ car: Car; owners: CarOwner[] } | null> => {
  const { data, error } = await getClient()
    .from('cars')
    .select('id, plate, manufacturer, model, year, km, vehicle_code, vehicles(customers(id, name, phone))')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  // A many-to-one embed: PostgREST returns the customer as an object, not a list.
  const { vehicles, ...car } = data as unknown as Car & { vehicles: { customers: CarOwner | null }[] };
  return {
    car,
    owners: (vehicles ?? []).map((v) => v.customers).filter((c): c is CarOwner => Boolean(c)),
  };
};


/* ---------------- items (parts catalog / stock) ---------------- */

export interface Item {
  id: string;
  sku: string;
  name: string;
  price: number;
  stock: number;
}

export const listItems = async (): Promise<Item[]> => {
  const data = await fetchAll((from, to) =>
    getClient().from('items').select('*').order('sku').order('id').range(from, to));
  return (data ?? []).map((r) => ({ ...r, price: Number(r.price), stock: Number(r.stock) })) as Item[];
};

export const createItem = async (i: Omit<Item, 'id'>) => {
  const { data, error } = await getClient().from('items').insert(i).select().single();
  if (error) throw error;
  return data as Item;
};

export const updateItem = async (id: string, patch: Partial<Omit<Item, 'id'>>) => {
  const { error } = await getClient().from('items').update(patch).eq('id', id);
  if (error) throw error;
};

export const deleteItem = async (id: string) => {
  const { error } = await getClient().from('items').delete().eq('id', id);
  if (error) throw error;
};

/* ---------------- the works catalog ----------------

   Standard jobs, each with a labour price and the parts it needs. This used to
   be WORK_CATALOG, a constant compiled into both apps, which meant every garage
   saw the same names and the same prices and changing one required a release.

   Note there is no separate parts catalog. PARTS_CATALOG was the same shape as
   the `items` table — sku, name, price — so `listItems()` above is the parts
   catalog, and a part invented while editing a work is just createItem().
   Keeping two lists of the same thing is what this phase is undoing.

   The caller never sends garage_id. It defaults to current_garage_id(), so a
   work belongs to whoever created it and cannot be aimed at another tenant. */

/** Rows arrive with the embedded parts under whatever alias PostgREST chose. */
const rowToWorkDef = (r: any): WorkDef => ({
  id: r.id,
  code: r.code,
  name: r.name,
  labor: Number(r.labor),
  hours: Number(r.hours),
  items: (r.work_def_items ?? [])
    .slice()
    .sort((a: any, b: any) => a.position - b.position)
    .map((p: any): PartRow => ({
      sku: p.sku ?? '',
      name: p.name,
      qty: Number(p.qty),
      price: Number(p.price),
    })),
});

/* ---------------- the team ----------------

   Every worker the garage has, retired ones included, in its own display order.
   Retired rows are deliberately not filtered out here: a ticket closed last year
   must still resolve to the mechanic who closed it. Callers that offer an
   assignment use assignableWorkers() to drop them; callers that render an
   existing ticket use workerMap()/workerChip() and want the full set. */
export const listWorkers = async (): Promise<Worker[]> => {
  const { data, error } = await getClient()
    .from('garage_workers')
    .select('id, code, name, initials, color, position, active, user_id, avatar_path, avatar_updated_at')
    .order('position');
  if (error) throw error;
  return (data ?? []).map((r: any): Worker => ({
    id: r.id,
    code: r.code,
    name: r.name,
    initials: r.initials,
    color: r.color,
    position: r.position,
    active: r.active,
    userId: r.user_id ?? null,
    avatarPath: r.avatar_path ?? null,
    avatarUpdatedAt: r.avatar_updated_at ?? null,
  }));
};

/** A worker plus the login behind them: the shape the staff screen renders.
 *  `email` and `role` are null for a worker with no account — a mechanic who
 *  does not use the app, or a row that predates the two tables being joined. */
export interface Staff extends Worker {
  email: string | null;
  role: 'admin' | 'member' | null;
}

/* Three facts about one person from three places, one of which no client may
   read at all. See the garage_staff() comment in the migration: it is SECURITY
   DEFINER, takes no arguments, and returns nothing to a non-admin. */
export const listStaff = async (): Promise<Staff[]> => {
  const { data, error } = await getClient().rpc('garage_staff');
  if (error) throw error;
  return (data ?? []).map((r: any): Staff => ({
    id: r.id,
    code: r.code,
    name: r.name,
    initials: r.initials,
    color: r.color,
    position: r.position,
    active: r.active,
    userId: r.user_id ?? null,
    email: r.email ?? null,
    role: r.role ?? null,
    avatarPath: r.avatar_path ?? null,
    avatarUpdatedAt: r.avatar_updated_at ?? null,
  }));
};

/* Adding a person means creating an account, which needs the service_role key —
   so it cannot happen here. The manage-staff function does all three writes
   together (account, membership, worker) and undoes them as a unit if any step
   fails; see supabase/functions/manage-staff.

   The code is not a parameter. It is what tickets store in `assignee` and the
   function derives it, because it was a field on a form that nobody outside the
   database ever needed to see. */
export interface NewStaff {
  email: string;
  password: string;
  name: string;
  role: 'admin' | 'member';
  initials: string;
  color: string;
}

export const createStaff = async (s: NewStaff): Promise<Worker> => {
  const { data, error } = await getClient().functions.invoke('manage-staff', {
    body: { action: 'create', ...s },
  });
  if (error) throw await invokeError(error);
  const r = data.worker;
  return {
    id: r.id, code: r.code, name: r.name, initials: r.initials,
    color: r.color, position: r.position, active: r.active, userId: r.user_id ?? null,
    avatarPath: r.avatar_path ?? null, avatarUpdatedAt: r.avatar_updated_at ?? null,
  };
};

/** Promote or step somebody down. Refused by the function when it would leave
 *  the garage with no admin — there is no other way to appoint one. */
export const setStaffRole = async (userId: string, role: 'admin' | 'member'): Promise<void> => {
  const { error } = await getClient().functions.invoke('manage-staff', {
    body: { action: 'set_role', user_id: userId, role },
  });
  if (error) throw await invokeError(error);
};

/** What the staff screen may change directly. Deliberately not `code`, which
 *  tickets store and the function derives, and not `userId`, which is the link
 *  to an account and is set once when that account is made. */
export type WorkerEdit = Partial<Pick<Worker, 'name' | 'initials' | 'color' | 'position' | 'active'>>;

export const updateWorker = async (id: string, patch: WorkerEdit): Promise<void> => {
  const { error } = await getClient().from('garage_workers').update(patch).eq('id', id);
  if (error) throw error;
};

/** Retire, rather than delete. Keeps the name on every ticket they ever had. */
export const retireWorker = async (id: string): Promise<void> => updateWorker(id, { active: false });

/* Really delete. The foreign key is `on delete set null (assignee)`, so this
   also unassigns every ticket they ever had — the name stops appearing on work
   they actually did. retireWorker is almost always what a garage wants; this
   exists for a row entered by mistake. */
export const deleteWorker = async (id: string): Promise<void> => {
  const { error } = await getClient().from('garage_workers').delete().eq('id', id);
  if (error) throw error;
};

/** How many tickets name this worker — what a delete would silently unassign. */
export const countWorkerTickets = async (code: string): Promise<number> => {
  const { count, error } = await getClient()
    .from('tickets')
    .select('key', { count: 'exact', head: true })
    .eq('assignee', code);
  if (error) throw error;
  return count ?? 0;
};

/* First letters of the first two words: 'דני כהן' -> 'דכ'. Only a starting
   point for the initials field, which stays editable — two mechanics called
   דני would otherwise collide on the same chip. */
export const suggestInitials = (name: string): string =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] ?? '').join('');

/** The garage's catalog, in its own display order. One round trip. */
export const listWorkDefs = async (): Promise<WorkDef[]> => {
  const { data, error } = await getClient()
    .from('work_defs')
    .select('id, code, name, labor, hours, position, work_def_items(sku, name, qty, price, position)')
    .order('position');
  if (error) throw error;
  return (data ?? []).map(rowToWorkDef);
};

/* Create a work and its parts.

   Two statements, not one: the parts need the work's id. If the parts insert
   fails the work is removed again, because a catalog work that silently lost
   its parts is worse than one that was never created — it looks correct in the
   list and produces a wrong quote when someone picks it. */
export const createWorkDef = async (def: Omit<WorkDef, 'id'>): Promise<WorkDef> => {
  const { data: row, error } = await getClient()
    .from('work_defs')
    .insert({ code: def.code, name: def.name, labor: def.labor, hours: def.hours })
    .select('id')
    .single();
  if (error) throw error;

  if (def.items.length) {
    const { error: partErr } = await getClient().from('work_def_items').insert(
      def.items.map((p, i) => ({
        work_def_id: row.id,
        sku: p.sku || null,
        name: p.name,
        qty: p.qty,
        price: p.price,
        position: i,
      })),
    );
    if (partErr) {
      await getClient().from('work_defs').delete().eq('id', row.id);
      throw partErr;
    }
  }
  return { ...def, id: row.id };
};

/** Rewrite a work and its parts. Wipe and re-insert, as saveWorks does. */
export const updateWorkDef = async (id: string, def: Omit<WorkDef, 'id'>): Promise<void> => {
  const { error } = await getClient()
    .from('work_defs')
    .update({ code: def.code, name: def.name, labor: def.labor, hours: def.hours })
    .eq('id', id);
  if (error) throw error;

  const { error: delErr } = await getClient().from('work_def_items').delete().eq('work_def_id', id);
  if (delErr) throw delErr;
  if (!def.items.length) return;

  const { error: partErr } = await getClient().from('work_def_items').insert(
    def.items.map((p, i) => ({
      work_def_id: id,
      sku: p.sku || null,
      name: p.name,
      qty: p.qty,
      price: p.price,
      position: i,
    })),
  );
  if (partErr) throw partErr;
};

/** Parts go with it — work_def_items cascades on the foreign key. */
export const deleteWorkDef = async (id: string) => {
  const { error } = await getClient().from('work_defs').delete().eq('id', id);
  if (error) throw error;
};

/* ---------------- tickets (+ their works and parts) ---------------- */

/** DB row -> the Ticket object every component already understands. */
const rowToTicket = (r: any): Ticket => ({
  k: r.key,
  st: r.status,
  type: r.type,
  kind: ticketKindOf(r.kind),
  appraiserId: r.appraiser_id ?? null,
  epic: r.epic,
  prio: r.priority,
  pts: r.points,
  // Nullable since 20260730000000: unassigned is NULL, not a phantom 'dk'.
  who: r.assignee ?? null,
  job: r.job ?? '',
  title: r.title,
  plate: r.plate ?? '',
  car: r.car ?? '',
  customer: r.customer_name ?? '',
  /* The record create_ticket resolved this ticket to. Read back now, where it
     used to be write-only: the ticket page edits the customer's ת״ז, and
     "which customer" cannot be re-derived from a denormalised name. NULL on
     tickets that predate resolution — the page falls back to the phone. */
  customerId: r.customer_id ?? null,
  carId: r.car_id ?? null,
  amount: Number(r.amount),
  done: r.done,
  subtasks: r.subtasks ?? [],
  due: r.due ?? '',
  flags: r.flags ?? [],
  blocked: r.blocked ?? undefined,
  phone: r.phone ?? undefined,
  phone2: r.phone2 ?? undefined,
  email: r.email ?? undefined,
  address: r.address ?? undefined,
  km: r.km ?? undefined,
  year: r.year ?? undefined,
  /* The manufacturer's vehicle code, as typed at intake. A real column on
     tickets since the baseline, written by create_ticket and — until now —
     never read back, so the one field on the intake form actually labelled
     "קוד" existed only in the moment it was typed. It is on the printed work
     order, which is where a garage looks it up. */
  vehicleCode: r.vehicle_code ?? undefined,
  notes: r.notes ?? undefined,
  createdAt: r.created_at ? new Date(r.created_at).toLocaleDateString('he-IL') : undefined,
  createdAtISO: r.created_at ?? undefined,
  paid: r.paid ?? undefined,
  // Written by the tickets_stamp_paid_at trigger, never by ticketToRow.
  paidAt: r.paid_at ?? null,
  closedAt: r.closed_at ?? null,
  payMethod: r.pay_method ?? undefined,
  doc: r.doc ?? undefined,
  reference: r.reference ?? undefined,
  boardHidden: r.board_hidden ?? undefined,
  /* Kept apart from null: undefined means the column is not there yet. */
  restoredAt: r.restored_at === undefined ? undefined : r.restored_at,
  finalPrice: r.final_price === undefined ? undefined : r.final_price == null ? null : Number(r.final_price),
  cancelledAt: r.cancelled_at ?? null,
  cancelReason: r.cancel_reason ?? null,
  legacy: r.legacy_source ? { source: r.legacy_source, number: r.legacy_number ?? '' } : null,
  works: (r.works ?? [])
    .slice()
    .sort((a: any, b: any) => a.position - b.position)
    .map(
      (w: any): TicketWork => ({
        uid: w.uid,
        code: w.code ?? '',
        name: w.name,
        labor: Number(w.labor),
        ...(Number(w.labor_discount) > 0 && { laborDiscount: Number(w.labor_discount) }),
        ...(w.labor_vat_discount === true && { laborVatDiscount: true }),
        custom: w.custom,
        notes: w.notes ?? undefined,
        items: (w.work_items ?? [])
          .slice()
          .sort((a: any, b: any) => a.position - b.position)
          .map(
            (p: any): PartRow => ({
              sku: p.sku ?? '',
              name: p.name,
              qty: Number(p.qty),
              price: Number(p.price),
              /* Only when there is one, so a ticket without discounts reads
                 back exactly as it was written and does not look edited. */
              ...(Number(p.discount) > 0 && { discount: Number(p.discount) }),
              ...(p.vat_discount === true && { vatDiscount: true }),
            }),
          ),
      }),
    ),
});

/** Ticket -> the columns of the tickets table (works live in their own tables). */
const ticketToRow = (t: Ticket) => ({
  key: t.k,
  job: t.job,
  status: t.st,
  type: t.type,
  epic: t.epic,
  priority: t.prio,
  points: t.pts,
  // '' would be a second way to say "nobody" and the foreign key rejects it as
  // a code, so it collapses to NULL here rather than at the database.
  assignee: t.who || null,
  title: t.title,
  plate: t.plate,
  car: t.car,
  customer_name: t.customer,
  /* Written on update too, so a ticket can be moved to another customer. The
     database checks the customer is this garage's and refuses the move once
     the ticket is billed (tickets_customer_follows_invoice). */
  customer_id: t.customerId ?? null,
  amount: t.amount,
  done: t.done,
  subtasks: t.subtasks,
  flags: t.flags,
  due: t.due,
  blocked: t.blocked ?? null,
  phone: t.phone ?? null,
  /* Sent only when the ticket carries it, so a save does not name a column a
     database before 20261203090000 lacks. Copied from the customer by the
     database when the ticket is opened (tickets_take_customer_phone2). */
  ...(t.phone2 !== undefined && { phone2: t.phone2.trim() || null }),
  email: t.email ?? null,
  address: t.address ?? null,
  km: t.km ?? null,
  year: t.year ?? null,
  /* A tickets column since the baseline, and for a long time a write-only one:
     create_ticket set it and nothing ever updated it. That was survivable while
     no screen showed it. Now both apps do, and a field somebody can edit that
     silently does not save is worse than one they cannot edit at all. */
  vehicle_code: t.vehicleCode?.trim() || null,
  notes: t.notes ?? null,
  paid: t.paid ?? false,
  pay_method: t.payMethod ?? null,
  doc: t.doc ?? null,
  reference: t.reference ?? null,
  /* Only when known: sent unconditionally, it would turn every save into an
     error against a database the migration has not reached yet. */
  ...(t.boardHidden !== undefined && { board_hidden: t.boardHidden }),
  /* The same. Sent back as read, it changes nothing; set, the database stamps
     its own clock over it (tickets_stamp_restored_at) - see restoreToBoard. */
  ...(t.restoredAt !== undefined && { restored_at: t.restoredAt }),
  /* The same, and also: only an admin may change it (tickets_final_price_guard),
     so a member's save carries back exactly what it read. */
  ...(t.finalPrice !== undefined && { final_price: t.finalPrice }),
});

/* Postgres' "undefined column": the app has reached a database the migration
   that adds the column has not. */
const isMissingColumn = (e: { code?: string } | null) => e?.code === '42703';

/** The garage's own work orders. Imported history (legacy_source) is left out
 *  here, at the source, so the board, archive and reports never see it; only a
 *  car's page asks for it, through listCarLegacyHistory. */
export const listTickets = async (): Promise<Ticket[]> => {
  const query = (from: number, to: number, own: boolean) => {
    const q = getClient().from('tickets').select('*, works(*, work_items(*))');
    return (own ? q.is('legacy_source', null) : q)
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to);
  };
  // Tickets carry their works and parts, so a smaller bite than the default.
  const read = (own: boolean) => fetchAll((from, to) => query(from, to, own), 500);
  try {
    return (await read(true)).map(rowToTicket);
  } catch (e) {
    // Before 20261110100000 there is no column, and so no imported history.
    if (!isMissingColumn(e as { code?: string })) throw e;
    return (await read(false)).map(rowToTicket);
  }
};

/* ---------------- imported history (legacy_source) ----------------

   Kept out of listTickets, so the board and the reports never carry it; each
   screen that shows it asks for just the part it shows. Every reader returns
   empty, not an error, on a database the 20261110100000 columns have not
   reached. */

/** Header columns only: what a list of cards shows, without their lines. */
const LEGACY_HEADER = 'id, key, status, type, epic, priority, points, title, plate, car, customer_id, car_id, '
  + 'customer_name, phone, km, year, amount, done, subtasks, flags, created_at, closed_at, paid, '
  + 'legacy_source, legacy_number';

const legacyRows = async (q: PromiseLike<{ data: unknown[] | null; error: { code?: string } | null }>) => {
  const { data, error } = await q;
  if (isMissingColumn(error)) return [];
  if (error) throw error;
  return (data ?? []).map(rowToTicket);
};

/** A car's work orders from the garage's previous system, newest first, with
 *  their lines — one car's worth is small, and its printed history lists them. */
export const listCarLegacyHistory = async (carId: string): Promise<Ticket[]> =>
  legacyRows(getClient()
    .from('tickets').select('*, works(*, work_items(*))')
    .eq('car_id', carId).not('legacy_source', 'is', null)
    .order('created_at', { ascending: false }));

/** A customer's work orders from the previous system, newest first. */
export const listCustomerLegacyHistory = async (customerId: string): Promise<Ticket[]> =>
  legacyRows(getClient()
    .from('tickets').select(LEGACY_HEADER)
    .eq('customer_id', customerId).not('legacy_source', 'is', null)
    .order('created_at', { ascending: false }));

/** One ticket by its key, works and parts included, whether or not it is in
 *  the board's list — the way an imported card (RB-…) is opened. */
export const getTicketByKey = async (key: string): Promise<Ticket | null> => {
  const { data, error } = await getClient()
    .from('tickets').select('*, works(*, work_items(*))').eq('key', key).maybeSingle();
  if (error) throw error;
  return data ? rowToTicket(data) : null;
};

/** When each of these cars or customers came in under the previous system:
 *  enough for a list's "visits" and "last visit" columns, for one page of rows. */
export const legacyVisits = async (
  { carIds = [], customerIds = [] }: { carIds?: string[]; customerIds?: string[] },
): Promise<{ carId: string | null; customerId: string | null; at: string }[]> => {
  if (!carIds.length && !customerIds.length) return [];
  let q = getClient().from('tickets').select('car_id, customer_id, created_at').not('legacy_source', 'is', null);
  q = carIds.length ? q.in('car_id', carIds) : q.in('customer_id', customerIds);
  const { data, error } = await q.range(0, 9999);
  if (isMissingColumn(error)) return [];
  if (error) throw error;
  return (data ?? []).map((r) => ({ carId: r.car_id ?? null, customerId: r.customer_id ?? null, at: r.created_at }));
};

/* A plate as typed, matched against a plate as stored, whatever punctuation
   either one has.

   The imports keep a plate the way the old system wrote it - "83-406-64" - and
   the search compared that against the typed plate with its hyphens taken out:
   "8340664" is not inside "83-406-64", so a car could not be found by its own
   plate, typed either way. The stored column cannot be normalised without a
   migration over every imported card, so the pattern bends instead: the typed
   letters and digits, in order, with anything that is not one allowed between
   them. A part of a plate ("406-64", "40664") finds it as well.

   A regex (PostgREST's imatch, Postgres' ~*), built only from [0-9a-z] and
   Hebrew letters, so nothing typed can reach it as syntax. */
export const plateFilter = (query: string): string[] => {
  const key = query.toLowerCase().replace(/[^0-9a-zא-ת]/g, '');
  return key ? [`plate.imatch.${key.split('').join('[^0-9a-zא-ת]*')}`] : [];
};

/** One page of the imported cards, newest first, searched by number, title,
 *  plate or customer — the archive's "previous system" tab. */
export const searchLegacyTickets = async (
  { query = '', page = 1, pageSize = PAGE_SIZE }: PageQuery = {},
): Promise<Page<Ticket>> => {
  const [from, to] = pageRange(page, pageSize);
  // PostgREST's or=() is comma- and paren-delimited; those are never searched for.
  const q = query.trim().replace(/[,()*%\\]/g, ' ').trim();
  let req = getClient()
    .from('tickets').select(LEGACY_HEADER, { count: 'exact' })
    .not('legacy_source', 'is', null);
  if (q) {
    req = req.or([
      `key.ilike.*${q}*`, `title.ilike.*${q}*`, `customer_name.ilike.*${q}*`, `phone.ilike.*${q}*`,
      ...plateFilter(q),
    ].join(','));
  }
  const { data, error, count } = await req
    .order('created_at', { ascending: false }).order('id').range(from, to);
  if (isMissingColumn(error)) return { rows: [], total: 0 };
  if (error) throw error;
  return { rows: (data ?? []).map(rowToTicket), total: count ?? 0 };
};

const ticketIdByKey = async (key: string): Promise<string> => {
  const { data, error } = await getClient().from('tickets').select('id').eq('key', key).single();
  if (error) throw error;
  return data.id as string;
};

/* Works and their parts, shaped for the create_ticket / save_ticket_works RPCs.
   position is assigned from array order here, so the server does not have to
   trust — or the client remember — a position field on every row. */
const worksPayload = (works: TicketWork[]) =>
  works.map((w, i) => ({
    uid: w.uid,
    code: w.code,
    name: w.name,
    labor: w.labor,
    labor_discount: clampDiscount(w.laborDiscount),
    labor_vat_discount: w.laborVatDiscount === true,
    custom: w.custom ?? false,
    // Trimmed to nothing collapses to null in the RPC, so a note cleared in the
    // UI does not come back as an empty string next time the ticket is opened.
    notes: w.notes?.trim() || null,
    position: i,
    items: w.items.map((p, j) => ({
      sku: p.sku,
      name: p.name,
      qty: p.qty,
      price: p.price,
      discount: clampDiscount(p.discount),
      vat_discount: p.vatDiscount === true,
      position: j,
    })),
  }));

/* Customer resolution used to live here as findOrCreateCustomer, matching on
   name with .maybeSingle(). It is gone: matching by name merged two different
   people and threw outright on a duplicate. Resolution now happens inside
   create_ticket — by an explicitly picked id, then ת״ז, then the phone's
   digits — in the ticket's own transaction. See §3.6, migration 20260725020000
   and 20260802010000. */

/* Create a ticket atomically. The server assigns the key and job number under a
   per-garage lock and resolves the customer, all in one transaction, so this no
   longer takes a customerId — create_ticket does that itself.

   Returns the server-assigned key so the optimistic UI can reconcile the
   temporary key it painted: two advisors submitting at once each get a distinct
   real number, which need not match what either client guessed. */
export const createTicket = async (t: Ticket): Promise<{ key: string; job: string }> => {
  // id_number, manufacturer and model ride along outside ticketToRow: they are
  // not tickets columns the row maps, but create_ticket reads them to fill the
  // customer (id_number) and to promote the car into the vehicles table.
  // vehicle_code is not among them any more — it IS a tickets column, and
  // ticketToRow carries it now, for the create and the update alike.
  const payload = {
    ...ticketToRow(t),
    // The record the advisor picked, when they picked one. create_ticket
    // prefers it over matching by ת״ז/phone, after checking it is ours.
    customer_id: t.customerId ?? null,
    /* The kind goes to the database on create only. With no kind, the database
       selects it from the modules of the business. */
    ...(t.kind !== undefined && { kind: t.kind }),
    id_number: t.idNumber?.trim() || null,
    manufacturer: t.manufacturer?.trim() || null,
    model: t.model?.trim() || null,
  };
  const { data, error } = await getClient().rpc('create_ticket', {
    t: payload,
    works: worksPayload(t.works ?? []),
  });
  if (error) throw error;
  const r = data as { key: string; job: string };
  await giveCustomerPhone2(r.key, t.phone2);
  await recordAppointmentTicket(t.appointmentId, r.key);
  return { key: r.key, job: r.job };
};

/**
 * A ticket that was opened from an appointment is linked to it.
 * create_ticket does not know appointments. Thus the link is a second write,
 * after the ticket has its key.
 *
 * The function never throws. The ticket is open and has its number by now.
 * An error here would make a person open the same ticket again.
 */
async function recordAppointmentTicket(appointmentId: string | undefined, ticketKey: string): Promise<void> {
  if (!appointmentId) {
    return;
  }

  try {
    await linkAppointmentToTicket(appointmentId, ticketKey);
  } catch (error) {
    console.warn('the appointment was not linked to its ticket', error);
  }
}

/* A second phone typed at intake belongs to the customer. create_ticket does
   not know the column, so it is written to the customer the ticket resolved to
   once the ticket exists; customers_propagate_to_tickets then puts it on this
   (open) ticket. A blank leaves the customer's own number alone, the way a
   blank ת״ז does. Never throws: the ticket is open and numbered by now, and an
   error here would invite opening it a second time. */
const giveCustomerPhone2 = async (key: string, phone2: string | undefined) => {
  const wanted = phone2?.trim();
  if (!wanted) return;
  try {
    const { data } = await getClient().from('tickets').select('customer_id').eq('key', key).maybeSingle();
    const customerId = (data as { customer_id: string | null } | null)?.customer_id;
    if (customerId) await getClient().from('customers').update({ phone2: wanted }).eq('id', customerId);
  } catch (e) {
    console.warn('second phone not saved on the customer', e);
  }
};

/** `worksChanged` is false on a status drag, so we don't rewrite the works tables for nothing. */
export const updateTicket = async (t: Ticket, worksChanged: boolean) => {
  const { error } = await getClient().from('tickets').update(ticketToRow(t)).eq('key', t.k);
  if (error) throw error;
  if (worksChanged) {
    // One transactional wipe-and-reinsert, not the old delete-then-insert that
    // could lose a ticket's job lines if it failed in between.
    const { error: wErr } = await getClient().rpc('save_ticket_works', {
      p_ticket_id: await ticketIdByKey(t.k),
      works: worksPayload(t.works ?? []),
    });
    if (wErr) throw wErr;
    /* Emptied of works: the wipe above is all deletes, and boards do not
       listen to deletes (subscribeToTickets). Touch the ticket again, after
       the works are gone, so the change reaches them as an update. */
    if (!(t.works ?? []).length) {
      const { error: tErr } = await getClient().from('tickets').update(ticketToRow(t)).eq('key', t.k);
      if (tErr) throw tErr;
    }
  }
};

/* There is no deleteTicket. A work order, once numbered, is kept for good under
   its customer; the database refuses the delete outright. Cancelling is the
   way out: the tickets_guard_lifecycle trigger requires the reason, refuses a
   ticket with an issued bill, stamps when and who, and freezes the row (works
   and parts included) from then on. Returns the frozen ticket. */
export const cancelTicket = async (key: string, reason: string): Promise<Ticket> => {
  const { data, error } = await getClient()
    .from('tickets')
    .update({ status: 'cancelled', cancel_reason: reason.trim() })
    .eq('key', key)
    .select('*, works(*, work_items(*))')
    .single();
  if (error) throw error;
  return rowToTicket(data);
};

/* ---------------- ticket photos ---------------- */

/* Photos are taken, captioned and deleted on the phone; the board displays them.
   Both halves live here now, so the two apps cannot disagree about the shape of
   a photo or the order of an upload's two writes.

   The bucket is PRIVATE as of 2c. A photo is no longer a permanent CDN link but
   a signed URL minted for a caller the database has already authorised, so
   `url` is now produced by a round trip rather than by string concatenation —
   which is why building a TicketPhoto is async. See docs/PRODUCTION.md §3.3. */

export const PHOTO_BUCKET = 'ticket-photos';

/* How many photos a ticket may hold.

   Two is what a garage sends: the damage and the part. It is also what a
   WhatsApp message can carry without the links burying the price underneath
   them — which is the number that matters, because the photos exist in order to
   be sent.

   The database enforces this on insert (ticket_photos_limit). This constant is
   what lets the phone say so before the upload rather than after it, and what
   keeps the message builder and the camera button agreeing on one number. */
/**
 * This is the limit of a mechanics ticket. The limit of a ticket depends on its kind:
 * ask photoLimit() in photoRules.ts, which holds all the photo numbers.
 */
export const PHOTO_LIMIT = MECHANICS_PHOTO_LIMIT;

/* Long enough that a board left open across a shift does not fill with broken
   images, short enough that a URL copied out of devtools is not a permanent
   grant. Photos are re-listed on every ticket open, so this is refreshed often
   in practice. */
const PHOTO_URL_TTL_SECONDS = 60 * 60 * 8;

export interface TicketPhoto {
  id: string;
  path: string;      // object path inside the bucket - what we delete by
  url: string;       // signed, expiring url - what the board and <Image> render
  /** The short public link, for a customer who has no session. Empty when this
   *  build was given no project URL (a test with a stub client). */
  shareUrl: string;
  caption: string;
  createdAt: string;
  /** The group of the photo. Only a body-shop ticket shows the two groups. */
  stage: PhotoStage;
}

/* The customer-facing link for a photo.
 *
 * Short on purpose: a signed URL is ~330 characters of path and token, which in
 * a chat wraps over four lines and expires in eight hours — so the customer who
 * reads the message the next morning taps a dead link. This one is ~60
 * characters, sits on a single line, and outlives the message, because the
 * `photo` function signs a fresh URL on every visit.
 *
 * Empty when there is no project URL to build from, and every caller treats an
 * empty share link as "send the signed one instead" — a long link beats none. */
const photoShareUrl = (shareCode: string | null | undefined): string => {
  const base = getProjectUrl();
  if (!base || !shareCode) return '';
  return `${base}/functions/v1/photo/${shareCode}`;
};

/* One signed URL per object.

   Signing is a network call, so this is batched by the caller rather than
   invoked per row in a loop. An object whose signature fails yields an empty
   string rather than throwing: one unreadable photo should leave the rest of
   the ticket usable, and a broken <img> is a better failure than a blank
   screen. */
const signPhotoUrls = async (paths: string[]): Promise<Map<string, string>> => {
  const out = new Map<string, string>();
  if (!paths.length) return out;
  const { data, error } = await getClient()
    .storage.from(PHOTO_BUCKET)
    .createSignedUrls(paths, PHOTO_URL_TTL_SECONDS);
  if (error) throw error;
  for (const entry of data ?? []) {
    if (entry.path) out.set(entry.path, entry.signedUrl ?? '');
  }
  return out;
};

const rowToPhoto = (r: any, url: string): TicketPhoto => ({
  id: r.id,
  path: r.path,
  url,
  shareUrl: photoShareUrl(r.share_code),
  caption: r.caption ?? '',
  createdAt: r.created_at ? new Date(r.created_at).toLocaleDateString('he-IL') : '',
  stage: photoStageOf(r.stage),
});

/** A ticket's photos, oldest first. One query, then one batched signing call. */
export const listTicketPhotos = async (key: string): Promise<TicketPhoto[]> => {
  const { data, error } = await getClient()
    .from('ticket_photos')
    /**
     * All the columns, and not a list of names. A database from before the
     * stages has no `stage` column, and a list that names it fails there.
     */
    .select('*, tickets!inner(key)')
    .eq('tickets.key', key)
    .order('created_at');
  if (error) throw error;

  const rows = data ?? [];
  const urls = await signPhotoUrls(rows.map((r) => r.path));
  return rows.map((r) => rowToPhoto(r, urls.get(r.path) ?? ''));
};

/* RN's fetch can't reliably turn a file:// uri into a Blob, so the picker hands us
   base64 and we upload the bytes directly. Hermes has atob, but not on every RN
   version we might land on - 20 lines here is cheaper than depending on that. */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export const decodeBase64 = (input: string): Uint8Array => {
  const b64 = input.replace(/[^A-Za-z0-9+/]/g, '');            // drops padding and any newlines
  const bytes = new Uint8Array(Math.floor((b64.length * 3) / 4)); // 4 chars -> 3 bytes; a short final group carries 1 or 2
  // Past the end of the string indexOf gives -1, whose bits would corrupt the
  // bytes we do keep. Missing characters have to read as zero.
  const at = (i: number) => { const c = B64.indexOf(b64[i]); return c < 0 ? 0 : c; };
  let p = 0;
  for (let i = 0; i < b64.length; i += 4) {
    const n = (at(i) << 18) | (at(i + 1) << 12) | (at(i + 2) << 6) | at(i + 3);
    if (p < bytes.length) bytes[p++] = (n >> 16) & 0xff;
    if (p < bytes.length) bytes[p++] = (n >> 8) & 0xff;
    if (p < bytes.length) bytes[p++] = n & 0xff;
  }
  return bytes;
};

/* The caller's garage, asked of the database rather than assumed.

   Every other table fills garage_id from a column default, so the client has
   never needed to know this. Storage has no defaults — an object path is
   whatever the uploader says it is — so the prefix has to be built here, and
   the storage INSERT policy checks it.

   Not cached. A cached value outlives a sign-out, and the next user's photos
   would be written into the previous user's folder, where the policy would
   accept them because the path looks right. One round trip per upload is
   nothing next to the image bytes that follow it. */
const currentGarageId = async (): Promise<string> => {
  const { data, error } = await getClient().rpc('current_garage_id');
  if (error) throw error;
  if (!data) throw new Error('No garage for the current session — cannot upload a photo.');
  return data as string;
};

/* The ticket is already full.
 *
 * Thrown before the bytes go up, and recognised again by the screen that has to
 * say so in Hebrew. A flag on the error rather than a matched message: the
 * database's own refusal (ticket_photos_limit) reaches us as English prose from
 * Postgres, and a UI that greps error text is a UI that breaks on a rewording. */
export class PhotoLimitError extends Error {
  /** The limit of the group that is full: the limit of the kind and the stage of the ticket. */
  readonly limit: number;

  constructor(limit: number = MECHANICS_PHOTO_LIMIT) {
    super(`${PHOTO_LIMIT_REFUSAL} ${limit} photos`);
    this.name = 'PhotoLimitError';
    this.limit = limit;
  }
}

/**
 * The start of each refusal of the trigger enforce_ticket_photo_limit.
 * The text after it depends on the kind of the ticket and on the stage.
 */
const PHOTO_LIMIT_REFUSAL = 'a ticket may hold at most';

function hasPhotoLimitRefusal(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('message' in error)) {
    return false;
  }

  return typeof error.message === 'string' && error.message.includes(PHOTO_LIMIT_REFUSAL);
}

/**
 * True for the check before the upload, and for the refusal of the trigger.
 * The trigger refuses a photo that passed the check: a second device that
 * uploads at the same moment, or a caller that did not count.
 */
export const isPhotoLimitError = (e: unknown): boolean =>
  e instanceof PhotoLimitError || hasPhotoLimitRefusal(e);

/** A photo as base64 text. The phone gives this form: it cannot make a Blob from a file. */
export interface PhotoFileBase64 {
  base64: string;
  mime: string;
  ext: string;
}

/** A photo as a Blob. The browser gives this form after it makes the photo smaller. */
export interface PhotoFileBlob {
  blob: Blob;
  mime: string;
  ext: string;
}

export type PhotoFile = PhotoFileBase64 | PhotoFileBlob;

function photoBytes(file: PhotoFile): Uint8Array | Blob {
  if ('blob' in file) {
    return file.blob;
  }

  return decodeBase64(file.base64);
}

/** Where a new photo goes. The caller has the ticket, so it gives the kind. */
export interface PhotoTarget {
  /** The kind of the ticket. It decides the limit and whether the stages count alone. */
  kind?: TicketKind;
  /** The group of the photo. A photo with no stage is a damage photo. */
  stage?: PhotoStage;
}

export const uploadTicketPhoto = async (
  key: string,
  file: PhotoFile,
  target: PhotoTarget = {},
): Promise<TicketPhoto> => {
  const stage: PhotoStage = target.stage ?? PhotoStage.Damage;
  const limit: number = photoLimit(target.kind);

  /* Two waits, not three. The ticket's id and the caller's garage have nothing
     to do with each other, and asking for them one after the other put a whole
     round trip of a phone's cellular latency in front of every photo for no
     reason. Only the count has to follow, since it needs the id. */
  const [ticketId, garageId] = await Promise.all([ticketIdByKey(key), currentGarageId()]);

  /* Counted before the upload, not after it.
     The trigger would catch this either way, but only once the image bytes have
     crossed the garage's wifi and been written into the bucket — and then they
     have to be deleted again. One HEAD request is cheaper than a megabyte. */
  let counting = getClient()
    .from('ticket_photos')
    .select('id', { count: 'exact', head: true })
    .eq('ticket_id', ticketId);
  /** A body-shop ticket counts each stage alone. Each other ticket counts all its photos. */
  if (hasPhotoStages(target.kind)) {
    counting = counting.eq('stage', stage);
  }
  const { count } = await counting;
  if ((count ?? 0) >= limit) throw new PhotoLimitError(limit);
  // The garage prefix is what the storage policy checks. The ticket key stays
  // in the path because it is what makes an object recognisable in the
  // dashboard when something needs looking at by hand.
  const path = `${garageId}/${key}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${file.ext}`;

  const { error: upErr } = await getClient()
    .storage.from(PHOTO_BUCKET)
    .upload(path, photoBytes(file), { contentType: file.mime, upsert: false });
  if (upErr) throw upErr;

  const { data, error } = await getClient()
    .from('ticket_photos')
    /**
     * A damage photo names no stage, and the database gives the default.
     * Thus a mechanics ticket uploads also on a database from before the stages.
     */
    .insert({ ticket_id: ticketId, path, ...(stage !== PhotoStage.Damage && { stage }) })
    .select('*')
    .single();
  if (error) {
    // The row is what makes a photo visible; an object with no row is invisible junk.
    await getClient().storage.from(PHOTO_BUCKET).remove([path]);
    throw error;
  }

  const urls = await signPhotoUrls([data.path]);
  return rowToPhoto(data, urls.get(data.path) ?? '');
};

/** Object first, then row: a failed object delete leaves the photo intact rather than broken. */
export const deleteTicketPhoto = async (photo: TicketPhoto) => {
  const { error: rmErr } = await getClient().storage.from(PHOTO_BUCKET).remove([photo.path]);
  if (rmErr) throw rmErr;
  const { error } = await getClient().from('ticket_photos').delete().eq('id', photo.id);
  if (error) throw error;
};

export const updatePhotoCaption = async (id: string, caption: string) => {
  const { error } = await getClient()
    .from('ticket_photos')
    .update({ caption: caption.trim() || null })
    .eq('id', id);
  if (error) throw error;
};

/** So a photo taken on the phone shows up on the board without a refresh. */
export const subscribeToTicketPhotos = (onChange: () => void) =>
  watchChanges('ticket-photos', [{ table: 'ticket_photos' }], onChange);

/* ---------------- realtime ---------------- */

/** Fires `onChange` whenever anyone in this garage touches a ticket / work / part.
 *
 *  Inserts and updates only. Nothing deletes a ticket, and a save rewrites a
 *  ticket's works by wiping and re-inserting them (save_ticket_works), so every
 *  change to works arrives as inserts too, filtered to this garage. Deletes
 *  cannot be filtered (see realtime.ts): listening to them put every garage's
 *  save on every board. The one save with nothing to insert, a ticket emptied
 *  of works, touches the ticket row after it; see updateTicket. */
export const subscribeToTickets = (onChange: () => void) =>
  watchChanges('tickets', [
    { table: 'tickets', events: ['INSERT', 'UPDATE'] },
    { table: 'works', events: ['INSERT', 'UPDATE'] },
    { table: 'work_items', events: ['INSERT', 'UPDATE'] },
  ], onChange);

/** Same, for the catalog-ish tables an app lists on a screen of its own.
 *  `filter` narrows it further, e.g. to one record. */
export const subscribeToTable = (
  table: 'customers' | 'items' | 'vehicles' | 'garage_workers' | 'work_defs',
  onChange: () => void,
  filter?: string,
) => watchChanges(table, [{ table, filter }], onChange);
