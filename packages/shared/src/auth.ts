/* Authentication, shared by both apps.

   Email and password, deliberately. Magic links and OAuth both need a redirect
   path back into the app, and that path is the one genuinely platform-divergent
   piece of the whole system — URL schemes and associated domains on iOS, intent
   filters on Android, a callback route on web. Passwords need none of it, which
   is why 2b ships on all three platforms at once instead of twice.

   Accounts are created by an operator (scripts/onboard-garage.ts), not by
   signup. There is no signUp() here on purpose: a user that exists always has a
   garage_members row, because the same script writes both.

   WHAT THIS IS NOT: a security boundary. Until 2c replaces the demo_all
   policies, the anon key still reads and writes every table, and the anon key
   ships inside both apps. Signing in changes what the app shows, not what the
   database permits. Treat the gate below as product behaviour until 2c lands. */

import type { Session, User } from '@supabase/supabase-js';
import { getClient } from './client';
import { MECHANICS_ONLY, type GarageModules } from './ticketKind';
import type { Worker } from './types';

/** What a member may do in their garage. Two, and only the one distinction:
 *  who may change the name or price of a work already on a ticket. Assigned by
 *  scripts/onboard-garage.mjs; there is no in-app editor, so nobody can demote
 *  themselves out of their own prices. */
export type GarageRole = 'admin' | 'member';

/** A garage the signed-in user belongs to. Mirrors public.my_garages(). */
export interface Garage {
  id: string;
  name: string;
  role: GarageRole;
  /** The letterhead: what the top of a printed work order says about who
   *  issued it. Every field is optional and every field is printed only when
   *  it is set — a garage that has filled in none of them gets the header it
   *  had before these existed, which is its name alone. */
  letterhead?: Letterhead;
  /** The modules of the business. Absent on a database from before the modules existed. */
  modules?: GarageModules;
}

/** Per-garage, and only ever read from the signed-in garage's own row. A
 *  placeholder here would put one garage's address on another's paperwork, so
 *  nothing in this shape has a default. */
export interface Letterhead {
  /** The name to print, when it differs from the name the app shows. The rail
   *  wants "אי-תן"; a document a customer keeps wants the registered name. */
  printName?: string | null;
  /** The garage's own line above its name, glyphs included. Printed verbatim. */
  motto?: string | null;
  /** What the garage does, as one line. Free text: the garage picks its own
   *  separators, which is why this is not a list. */
  services?: string | null;
  address?: string | null;
  phone?: string | null;
  fax?: string | null;
  /** מורשה משרד התחבורה. */
  licenseNo?: string | null;
  /** ע.מ / ח.פ. The one field here that is not new — it has been a column on
   *  `garages` since the baseline, and nothing ever read it back. */
  taxId?: string | null;
}

/** What the app needs to decide which screen to render. */
export interface AuthState {
  session: Session | null;
  /** Empty when signed out AND when signed in without a membership — see below. */
  garages: Garage[];
}

export const currentUser = (s: Session | null): User | null => s?.user ?? null;

/* ---------- the signed-in garage's own name ----------

   Every garage on the system is its own tenant with its own name, given once at
   onboarding:

     npm run onboard -- --garage "מוסך הרצל" --email avi@example.com

   That name is what the apps must show and what a customer must see — on the
   sidebar, on the WhatsApp quote, on the printed work order, on the invoice
   copy. Those all used to read 'מוסך אי-תן', a constant compiled into the
   bundle, which meant every garage on the system introduced itself as the first
   one we onboarded.

   A module-level value rather than React context, because the printed documents
   are built in plain modules and not in components. Same shape as
   setSupabaseClient in client.ts: set once at the edge, read anywhere.

   resolveAuth below is the only writer, so this cannot drift from the session —
   it is populated before any screen that could show it renders, and cleared on
   sign-out so the next user never sees the previous garage's name. */
let currentGarage: Garage | null = null;

export const setCurrentGarage = (g: Garage | null): void => { currentGarage = g; };

export const getCurrentGarage = (): Garage | null => currentGarage;

/* Who is signed in, kept beside the garage above and written by the same
   resolver, so the two can never describe different people.

   The staff screen is what needs it: it has to recognise the caller's own row
   in order not to offer them the control that would take their own admin away.
   Read from a module-level value rather than threaded through props, for the
   same reason garageName() is — the screens that need it are several levels
   down from the gate that resolved the session. */
let currentUserId: string | null = null;
let currentUserEmail: string | null = null;

export const getCurrentUserId = (): string | null => currentUserId;

/** The signed-in address. What the app falls back to when it wants to name who
 *  is at the keyboard and no worker row claims this account. */
export const getCurrentUserEmail = (): string | null => currentUserEmail;

/* Who is signed in, in the form a person should read: their name off the staff
   list, or failing that the address they signed in with.
 *
 * The worker list is what the caller already has on hand — the board loads it
 * for its avatars and keeps it live — so this takes it as an argument rather
 * than querying again. Retired workers included deliberately: a retired account
 * cannot reach the garage at all, but if one somehow renders, naming them beats
 * showing a stranger's email.
 *
 * Null only before a session resolves, which is before any screen that shows
 * this has mounted. */
export interface SignedInPerson {
  name: string;
  initials: string;
  color: string | null;
  email: string | null;
  /** The worker row of this account, when one claims it. The photo lives on it. */
  worker: Worker | null;
}

export const signedInAs = (workers: readonly Worker[]): SignedInPerson | null => {
  const email = currentUserEmail;
  const mine = currentUserId ? workers.find((w) => w.userId === currentUserId) : undefined;
  if (mine) {
    return { name: mine.name, initials: mine.initials, color: mine.color, email, worker: mine };
  }
  if (!email) return null;
  // No worker row yet — the trigger writes one on the next membership, but a
  // session can outrun it. The local part of the address is a better label than
  // the whole thing in a narrow rail.
  const handle = email.split('@')[0] ?? email;
  return { name: handle, initials: handle.slice(0, 2).toUpperCase(), color: null, email, worker: null };
};

/** Whether the signed-in user may change what a customer is charged.
 *
 *  Read from the same module-level garage as the name above, so it is populated
 *  before any screen that could act on it renders and cleared on sign-out.
 *
 *  This is what the UI reads to decide whether to offer an editable price. It
 *  is NOT the boundary: save_ticket_works re-checks the role in the database,
 *  because a value a client can read is a value a client can lie about. */
export const isGarageAdmin = (): boolean => currentGarage?.role === 'admin';

/**
 * The modules of the signed-in business.
 * The screens ask this one function, and do not read the flags by themselves.
 * Only the admin tool changes the modules. The app reads them again at the next sign-in.
 */
export function garageModules(): GarageModules {
  return currentGarage?.modules ?? MECHANICS_ONLY;
}

/** The garage's display name. Falls back to the generic word rather than to
 *  some other garage's name — wrong is worse than plain on a customer's quote. */
export const garageName = (): string => currentGarage?.name?.trim() || 'מוסך';

/** The signed-in garage's letterhead. Empty for a garage that has filled in
 *  none of it, and every field it does carry is a non-empty string — so a
 *  printed document asks "is there an address?" rather than "is there an
 *  address that is not whitespace?" at every line it lays out. */
export const garageLetterhead = (): Letterhead => currentGarage?.letterhead ?? {};

/** The garage's name as it goes on paper.
 *
 *  Falls back to the name the rest of the app uses, which is what every garage
 *  prints until it sets something else. They differ more often than not: a name
 *  in a sidebar has to be short, and a name on a document a customer keeps is
 *  usually the registered one. */
export const garagePrintName = (): string =>
  currentGarage?.letterhead?.printName || garageName();

export const signIn = async (email: string, password: string): Promise<Session> => {
  const { data, error } = await getClient().auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw error;
  if (!data.session) throw new Error('signIn returned no session');
  return data.session;
};

export const signOut = async (): Promise<void> => {
  const { error } = await getClient().auth.signOut();
  if (error) throw error;
};

export const getSession = async (): Promise<Session | null> => {
  const { data, error } = await getClient().auth.getSession();
  if (error) throw error;
  return data.session;
};

/** Fires on sign-in, sign-out and token refresh. Returns an unsubscribe. */
export const onAuthStateChange = (fn: (session: Session | null) => void): (() => void) => {
  const { data } = getClient().auth.onAuthStateChange((_event, session) => fn(session));
  return () => data.subscription.unsubscribe();
};

/* Which garages does the caller belong to?

   Runs under the caller's own RLS, so an unauthenticated caller and a user with
   no membership both get an empty array — and the apps must treat those states
   the same way: refuse to show a board. That distinction is the reason this
   exists rather than current_garage_id(), which answers NULL to both and cannot
   tell a gate why.

   An empty result from a *signed-in* user is not an error to retry. It means an
   account exists that was never joined to a garage, which under operator-created
   accounts should be impossible — so the apps surface it as a support message
   rather than a spinner. */
export const listMyGarages = async (): Promise<Garage[]> => {
  const { data, error } = await getClient().rpc('my_garages');
  if (error) throw error;
  return (data ?? []).map((r: MyGaragesRow): Garage => {
    /* Read from the same call as the name, deliberately. A printed document is
       built in a plain module with no chance to await anything, so the
       letterhead has to be in hand by the time a screen renders — a second
       round trip for it would mean the first work order of a session prints
       without one. */
    const letterhead = readLetterhead(r);
    return {
      id: r.garage_id,
      name: r.garage_name,
      // Anything unrecognised is the lesser privilege. A role this build has
      // not heard of must not read as admin.
      role: r.role === 'admin' ? 'admin' : 'member',
      ...(letterhead ? { letterhead } : {}),
      modules: readModules(r),
    };
  });
};

/* The letterhead as stored, with the blanks taken out — and nothing at all when
   the garage has filled in none of it, which is every garage until somebody
   does. Absent rather than an object of undefineds, so "this garage has no
   letterhead" is one check at the top instead of six at the bottom. */
const readLetterhead = (r: MyGaragesRow): Letterhead | undefined => {
  const set = (v?: string | null) => {
    const trimmed = v?.trim();
    return trimmed ? trimmed : undefined;
  };
  const lh: Letterhead = {
    printName: set(r.print_name),
    motto: set(r.motto),
    services: set(r.services),
    address: set(r.address),
    phone: set(r.phone),
    fax: set(r.fax),
    licenseNo: set(r.license_no),
    taxId: set(r.tax_id),
  };
  return Object.values(lh).some(Boolean) ? lh : undefined;
};

/**
 * The modules of the business, as stored.
 * A database from before the modules existed returns no flags. Such a business is a mechanics garage.
 */
function readModules(row: MyGaragesRow): GarageModules {
  return {
    hasMechanics: row.has_mechanics ?? MECHANICS_ONLY.hasMechanics,
    hasBodyShop: row.has_body_shop ?? MECHANICS_ONLY.hasBodyShop,
  };
}

/** The row shape of public.my_garages(). Every letterhead column is optional
 *  here too: an app running against a database that predates them gets
 *  undefined rather than a crash. */
interface MyGaragesRow {
  garage_id: string;
  garage_name: string;
  role: string;
  print_name?: string | null;
  motto?: string | null;
  services?: string | null;
  address?: string | null;
  phone?: string | null;
  fax?: string | null;
  license_no?: string | null;
  tax_id?: string | null;
  has_mechanics?: boolean | null;
  has_body_shop?: boolean | null;
}

/* ---------- what the apps render, decided once ----------

   Both apps need the same four states and must agree on what produces each,
   because one of them — signed in with no garage — is a rule about what a user
   is allowed to see, not a display preference. If web treated it as "show an
   empty board" and mobile as "show an error", the two would be making different
   claims about the same account.

   This stays framework-free deliberately. Sharing the React hook itself would
   mean adding react to @garage/shared, and mobile is not an npm workspace: its
   dependencies do not hoist, so shared's `react` would resolve to the root copy
   while mobile's components use mobile/node_modules. Two Reacts in one bundle
   is an invalid-hook-call at runtime that typechecks cleanly — the resolution
   risk is worse than the duplication it would save. Each app keeps its own
   thin hook around this. */

export type AuthStatus =
  /** Still reading stored credentials. Never render a login form here. */
  | 'loading'
  /** No session. Login form. */
  | 'out'
  /** Session, and at least one garage. The app. */
  | 'in'
  /** Session, no garage. Not an empty board — see below. */
  | 'no-garage';

export interface ResolvedAuth {
  status: AuthStatus;
  session: Session | null;
  garages: Garage[];
  /** Set only when membership could not be read at all — distinct from having none. */
  error: string | null;
}

export const SIGNED_OUT: ResolvedAuth = {
  status: 'out',
  session: null,
  garages: [],
  error: null,
};

/* Resolve a session into what should be on screen.

   'no-garage' is its own state rather than an empty board because under
   operator-created accounts it should be unreachable: onboard-garage.mjs writes
   the user and the membership together. If it ever appears, something wrote an
   account without a membership, and both alternatives hide that — a spinner
   looks like a slow network, and an empty board looks like a garage with no
   work. Falling through to the board is worse still: before 2c that user reads
   the backfill tenant's data, and after 2c they read nothing while the UI
   insists everything is fine.

   A failure to *read* membership is kept separate from having none. The first
   is a network or policy problem worth retrying; the second is an onboarding
   problem that retrying will never fix, and telling a user to try again when
   the answer will not change wastes their afternoon. */
export const resolveAuth = async (session: Session | null): Promise<ResolvedAuth> => {
  if (!session) {
    setCurrentGarage(null);
    currentUserId = null;
    currentUserEmail = null;
    return SIGNED_OUT;
  }
  currentUserId = session.user?.id ?? null;
  currentUserEmail = session.user?.email ?? null;
  try {
    const garages = await listMyGarages();
    /* The first membership is the garage the apps present as "this garage".
       Belonging to two is possible in the schema and no screen offers a
       switcher yet, so picking [0] is a decision to revisit the day one does —
       not an assumption that the array is always length 1. */
    setCurrentGarage(garages[0] ?? null);
    return {
      status: garages.length ? 'in' : 'no-garage',
      session,
      garages,
      error: null,
    };
  } catch (e) {
    setCurrentGarage(null);
    return {
      status: 'no-garage',
      session,
      garages: [],
      error: errorMessage(e),
    };
  }
};

/* Supabase rejects with a PostgrestError — a plain object with a `message`,
   not an Error instance. `String(e)` on one yields "[object Object]", which is
   what reaches Sentry and, in the app, the operator on the phone.

   Exported because every catch block in both apps faces the same shape, and
   each one that reimplemented the check got it slightly wrong or not at all:
   the toast that reports a failed save was printing "[object Object]" for
   every database error it was handed. */
export const errorMessage = (e: unknown): string => {
  if (e instanceof Error) return e.message;
  if (typeof e === 'object' && e !== null && 'message' in e) {
    return String((e as { message: unknown }).message);
  }
  return String(e);
};
