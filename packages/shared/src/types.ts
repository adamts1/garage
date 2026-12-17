import type { TicketWork } from './catalog';
import type { TicketKind } from './ticketKind';

/* Four columns, which is what a garage actually tracks: the car is here, the
   customer has to approve, the car is ready, the money is in.

   It was six — ממתין לטיפול / ממתין לאישור / בעבודה / חסום-חלקים / מוכן לאיסוף /
   שולם. "בעבודה" and "חסום - חלקים" are gone: both mean the car is in the shop
   and not ready, which is what כניסה says, and a board nobody drags cards
   across is a board that lies. A blocker is still recordable — `blocked` is a
   note on the ticket, no longer a column. */
export type BoardStatus = 'todo' | 'appr' | 'done' | 'paid';

/* 'cancelled' is a status but not a column. A work order is never deleted —
   the rule is that every number, once given, stays on file under its customer
   — so "בטל כרטיס" freezes the ticket instead: off the board, read-only, kept
   with when and why. The database enforces all of it; see
   20261101090000_tickets_cancel_not_delete.sql. */
export type Status = BoardStatus | 'cancelled';
export type Priority = 'urgent' | 'high' | 'med' | 'low';
export type GroupBy = 'none' | 'who' | 'prio' | 'epic';

export interface Ticket {
  k: string;
  st: Status;
  type: keyof typeof TYPES;
  epic: keyof typeof EPICS;
  prio: Priority;
  pts: number;
  /** A garage_workers.code, or null when nobody is assigned.
   *
   *  Was `keyof typeof TEAM` — one of four codes hardcoded in this file. Now a
   *  free string, because the set of valid codes belongs to the garage and is
   *  only knowable at runtime. Resolve it through the workers map from
   *  fetchWorkers(); a code with no row means a worker was deleted, so render
   *  it as unassigned rather than indexing blindly. */
  who: string | null;
  job: string;
  title: string;
  plate: string;
  car: string;
  customer: string;
  amount: number;
  done: number;
  subtasks: string[];
  due: string;
  flags: string[];
  blocked?: string;
  works?: TicketWork[];   // works + their parts, from the create form

  /**
   * Mechanics or body shop. The database sets it when the ticket is created,
   * and it never changes after that. ticketToRow does not send it on a save.
   * Undefined on a new ticket means that the database selects the kind from
   * the modules of the business.
   */
  kind?: TicketKind;

  /**
   * The appraiser of a body-shop ticket. Read back only: ticketToRow does not
   * send it, and setTicketAppraiser writes it at once. Null on a mechanics ticket.
   */
  appraiserId?: string | null;

  /* captured on creation, shown on the ticket page */
  phone?: string;
  /** The customer's second phone, copied from the record (20261203090000). */
  phone2?: string;
  email?: string;
  address?: string;

  /** ת״ז, in transit only.
   *
   *  Unlike phone / email / address above, this is NOT a column on tickets.
   *  It rides along so findOrCreateCustomer can put it on the customer record,
   *  where a national ID belongs, and ticketToRow deliberately ignores it.
   *  Reading a ticket back from the database never populates this field —
   *  read it from the customer. See docs/PRODUCTION.md §3.10. */
  idNumber?: string;

  /** The customer this ticket was explicitly opened against, when the advisor
   *  picked an existing one out of the search box rather than typing a name.
   *
   *  `tickets.customer_id` is a real column, filled by create_ticket's own
   *  resolution and never written by ticketToRow — on the way in this is a
   *  request, not a fact. Reading a ticket back DOES populate it (since the
   *  ticket page edits the customer's ת״ז, and "which customer" cannot be
   *  recovered from a denormalised name); it is NULL on tickets opened before
   *  resolution existed.
   *
   *  It exists because the search box knows something the ת״ז-then-phone
   *  resolution cannot recover: *which* record the human meant. A customer
   *  saved years ago with no phone would otherwise be duplicated the moment
   *  somebody picked them and filled the phone in. The server still checks the
   *  id belongs to the caller's garage before honouring it. */
  customerId?: string | null;

  /** The car this work order was for — one per plate per garage. Resolved from
   *  the plate by the database (tickets_resolve_car) and only ever read back;
   *  ticketToRow does not send it. Its history is every ticket with this id.
   *  NULL before 20261104090000 and on a ticket with no plate. */
  carId?: string | null;
  km?: string;
  year?: string;

  /** Make and model, in transit only — like idNumber, these are NOT columns on
   *  tickets. They ride along so create_ticket can promote the car into the
   *  vehicles table (keyed on customer + plate), where the next ticket's
   *  auto-fill reads them. The ticket keeps its own denormalised `car` string;
   *  reading a ticket back never repopulates these. See docs/PRODUCTION.md §3.10. */
  manufacturer?: string;
  model?: string;

  /** The manufacturer's vehicle code, as typed at intake. Unlike the two above
   *  this IS a column on tickets (`vehicle_code`) — and it is read back, so it
   *  can be printed on the work order. ticketToRow does not write it: it is set
   *  once by create_ticket, with the rest of what the intake form captured. */
  vehicleCode?: string;
  createdAt?: string;
  /** raw ISO timestamp - createdAt is already localised, so it can't be sorted or aged */
  createdAtISO?: string;
  notes?: string;

  /* set when the ticket is closed and billed */
  paid?: boolean;
  /** ISO timestamp of when the status became 'paid', written by the database
   *  and cleared if the ticket leaves שולם. Read-only here: ticketToRow does
   *  not send it, because a client that decides when it was paid is a client
   *  that can archive somebody else's ticket. What ages a ticket off the
   *  board — see isArchived. */
  paidAt?: string | null;
  /** ISO timestamp of when the work was finished — the ticket first reached
   *  'done' or 'paid'. Written by the database, never sent by a client.
   *
   *  This is what ages an unpaid debt. NOT `due`, which is free text a garage
   *  writes notes like "צפי 23/07" and "ממתין אישור" into, and not createdAt,
   *  which is when the car arrived. See 20260809010000_closed_at.sql. */
  closedAt?: string | null;
  payMethod?: string;
  doc?: string;
  reference?: string;

  /** When a paid ticket was put back on the board from the archive
   *  (tickets.restored_at), stamped by the database. It stays on the board for
   *  the rest of that day - see isArchived. Undefined on a row read before the
   *  column existed; ticketToRow then leaves the column alone. */
  restoredAt?: string | null;
  /** Taken off the board by hand (tickets.board_hidden). Still in the table
   *  view, which is where it is put back from. Undefined on a row read before
   *  the column existed — ticketToRow then leaves the column alone. */
  boardHidden?: boolean;
  /** What the customer pays for the whole visit, VAT included, when an admin
   *  set one (מחיר סופי לכרטיס). Below what the lines come to, the difference is
   *  a discount on the ticket; see finalPriceNet in catalog.ts. Null = none.
   *  Undefined = the database has not got the column yet. */
  finalPrice?: number | null;

  /** When it was cancelled and why (tickets.cancelled_at / cancel_reason).
   *  Stamped by the database when the status becomes 'cancelled'; never sent
   *  by ticketToRow — cancelTicket is the only way in. */
  cancelledAt?: string | null;
  cancelReason?: string | null;

  /** Set on a work order imported from the garage's previous system
   *  (tickets.legacy_source / legacy_number). History only: read-only, never
   *  billed, never on the board. listTickets leaves these out; a car's page
   *  loads them with listCarLegacyHistory. */
  legacy?: { source: string; number: string } | null;

  /**
   * The appointment that this new ticket was opened from.
   * It is in transit only: createTicket reads it to link the two, and no
   * column of tickets holds it. A ticket that was read from the database
   * never has it.
   */
  appointmentId?: string;
}

export const isCancelled = (t: Pick<Ticket, 'st'>): boolean => t.st === 'cancelled';

/* A paid ticket stays on the board for the rest of the day it was paid, and is
   in the archive the next morning.
 *
 * It used to be counted from the DUE DATE — two days after it, if paid — which
 * meant a ticket paid late was already past its cutoff, and vanished from שולם
 * the instant the money was taken. The column that shows what the garage
 * collected today was empty on exactly the tickets it was about.
 *
 * The clock now runs from `paid_at`, stamped by the database when the status
 * becomes 'paid' (see 20260805000000_paid_at.sql), and the cutoff is the
 * following MIDNIGHT rather than a rolling 24 hours: "tomorrow" to a garage
 * means the next working morning, not the same hour tomorrow. A car paid at
 * 08:00 and one paid at 19:00 both leave the board overnight.
 *
 * Derived, not stored — recomputed on every render, so a ticket archives itself
 * as the day turns, and reappears the moment it is dragged out of שולם.
 *
 * A ticket put back on the board from the archive (restoredAt) gets the same
 * day over again: the clock runs from the later of the two stamps, so it is
 * back in the archive the next morning with nothing else about it changed. */
export const ARCHIVE_AFTER_DAYS = 1;

/**
 * The number of a ticket as people say it: "46" for the key "GAR-46".
 * The board, the ticket page and the documents show this number.
 */
export function ticketNumber(key: string): string {
  const parts: string[] = key.split('-');
  return parts[parts.length - 1] || key;
}

/** Midnight at the start of the day `d` falls in, in the garage's own timezone
 *  — which is the browser's, and is what "the next morning" has to mean. */
const startOfDay = (d: Date): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate());

export const isArchived = (t: Ticket, now: Date = new Date()): boolean => {
  // Off the board the moment it is cancelled, and kept in the archive for good.
  if (t.st === 'cancelled') return true;
  if (t.st !== 'paid') return false;

  const stamps = [t.paidAt, t.restoredAt]
    .map((x) => (x ? new Date(x) : null))
    .filter((d): d is Date => d !== null && !Number.isNaN(d.getTime()));
  const paid = stamps.length ? new Date(Math.max(...stamps.map((d) => d.getTime()))) : null;
  /* No stamp: a row written before the migration landed, or by a client that
     has not caught up. Keep it on the board. A ticket somebody can still see is
     a ticket they can still act on; one that disappeared is the complaint this
     whole rule exists to answer. */
  if (!paid) return false;

  const cutoff = startOfDay(paid);
  cutoff.setDate(cutoff.getDate() + ARCHIVE_AFTER_DAYS);
  return now.getTime() >= cutoff.getTime();
};

/* The board, left to right. `wip` caps a column and is optional — no column
   sets one now that "בעבודה" is gone, but the board still honours it, so a
   garage that wants a ceiling on open jobs has somewhere to put it. */
export const COLUMNS: { id: BoardStatus; title: string; dot: string; wip?: number }[] = [
  { id: 'todo', title: 'כניסה', dot: '#748cab' },
  { id: 'appr', title: 'ממתין לאישור', dot: '#1d2d44' },
  { id: 'done', title: 'מוכן', dot: '#4f7a5b' },   // מוכן, טרם שולם
  { id: 'paid', title: 'שולם', dot: '#2f6b4a' },
];

export const EPICS = {
  brakes: { t: 'בלמים', bg: '#f3e6e4', c: '#8f453d' },
  engine: { t: 'מנוע', bg: '#e8ecf1', c: '#1d2d44' },
  service: { t: 'טיפולים', bg: '#e6ede6', c: '#3f6249' },
  ac: { t: 'מיזוג', bg: '#e4edf0', c: '#3c6675' },
  susp: { t: 'מתלים', bg: '#eae7f0', c: '#4c4670' },
  elec: { t: 'חשמל', bg: '#f0ebd8', c: '#8a6b28' },
  body: { t: 'פחחות', bg: '#eceadf', c: '#5a5a4a' },
} as const;

export const PRIORITIES: Record<Priority, { t: string; c: string }> = {
  urgent: { t: 'דחוף', c: '#a5544b' },
  high: { t: 'גבוה', c: '#b58a3c' },
  med: { t: 'רגיל', c: '#748cab' },
  low: { t: 'נמוך', c: '#c9c4b4' },
};

export const TYPES = {
  job: { i: '🔧', t: 'עבודה' },
  diag: { i: '🔍', t: 'אבחון' },
  part: { i: '📦', t: 'חלק' },
  quote: { i: '🧾', t: 'הצעת מחיר' },
  test: { i: '📋', t: 'טסט' },
} as const;

/* ---------- the team ----------

   TEAM used to live here as four hardcoded people — דני כהן, עידו לוי,
   נועה שמש, אבי מזרחי — which every garage saw and none employed. Workers are
   now rows in garage_workers, per garage, so this file can only describe their
   shape. See 20260730000000_baseline.sql.

   The display keys stay short (n / ini / bg) because that is what the board,
   the ticket page and the mobile editor already read. */
export interface Worker {
  id: string;
  /** Stored on tickets.assignee. Unique within the garage, not globally. */
  code: string;
  name: string;
  initials: string;
  color: string;
  position: number;
  /** false means retired: hidden from pickers, still resolves on old tickets —
   *  and, since a worker is a person who signs in, no longer able to reach the
   *  garage at all. current_garage_id() requires this. */
  active: boolean;
  /** The login behind this worker. NULL for a mechanic with no account and for
   *  the rows that predate the two tables being joined up. */
  userId: string | null;
  /** The object of the photo in the worker-avatars bucket. NULL shows the initials. */
  avatarPath: string | null;
  /** When the photo last changed. Goes into the image link, so a new photo is not read from a cache. */
  avatarUpdatedAt: string | null;
}

export interface WorkerChip {
  n: string;
  ini: string;
  bg: string;
  /** The photo, when the worker has one. The chip shows it in place of the initials. */
  avatarPath: string | null;
  avatarUpdatedAt: string | null;
}

/** Code → chip, for rendering a ticket's assignee. Includes retired workers, so
 *  a closed ticket keeps showing who did the job. */
export type WorkerMap = Record<string, WorkerChip>;

export const workerMap = (workers: Worker[]): WorkerMap =>
  Object.fromEntries(
    workers.map((w) => [w.code, {
      n: w.name,
      ini: w.initials,
      bg: w.color,
      avatarPath: w.avatarPath ?? null,
      avatarUpdatedAt: w.avatarUpdatedAt ?? null,
    }]),
  );

/** What an assignment picker should offer: active workers only, in the garage's
 *  own order. A retired worker must not be assignable to new work. */
export const assignableWorkers = (workers: Worker[]): Worker[] =>
  workers.filter((w) => w.active).sort((a, b) => a.position - b.position);

/** Shown wherever a ticket has no assignee, or an assignee whose worker row is
 *  gone. Both are genuinely "nobody", and saying so beats an empty chip. */
export const UNASSIGNED: WorkerChip = { n: 'לא הוקצה', ini: '—', bg: '#8d99ae', avatarPath: null, avatarUpdatedAt: null };

export const workerChip = (workers: WorkerMap, code: string | null): WorkerChip =>
  (code ? workers[code] : undefined) ?? UNASSIGNED;
