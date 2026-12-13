/**
 * This file holds the rules of the appraisers (שמאים) of a body shop, and of the link that goes to an appraiser.
 * The two apps use the same rules, so the picker and the link state are the same on the phone and on the web.
 * The message text is in appraiserMessage.ts. The database calls are in appraisersDb.ts.
 */

import { isUsablePhone, phoneDigits } from './identity';

/** How a link goes to the appraiser. The value is equal to appraiser_shares.channel in the database. */
export enum ShareChannel {
  WhatsApp = 'whatsapp',
  Email = 'email',
}

/** The state of a link at one moment. The public page uses the same three words. */
export enum ShareState {
  Valid = 'valid',
  Expired = 'expired',
  Revoked = 'revoked',
}

export interface Appraiser {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  insuranceCompany: string | null;
  notes: string | null;
  /** False hides the appraiser from the picker. An old ticket still shows the name. */
  isActive: boolean;
  createdAt: string;
}

/** The fields that a person types for an appraiser. An empty text means no value. */
export interface AppraiserInput {
  name: string;
  phone: string;
  email: string;
  insuranceCompany: string;
  notes: string;
}

export const BLANK_APPRAISER: AppraiserInput = {
  name: '',
  phone: '',
  email: '',
  insuranceCompany: '',
  notes: '',
};

export function appraiserInputOf(appraiser: Appraiser): AppraiserInput {
  return {
    name: appraiser.name,
    phone: appraiser.phone,
    email: appraiser.email ?? '',
    insuranceCompany: appraiser.insuranceCompany ?? '',
    notes: appraiser.notes ?? '',
  };
}

/** The fields of an appraiser that have a rule. The value is equal to the key of AppraiserInput. */
export enum AppraiserField {
  Name = 'name',
  Phone = 'phone',
  Email = 'email',
}

/** The same rule as the check appraisers_email_format in the database. */
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function isAppraiserEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim());
}

/**
 * The fields that stop a save. The name and the phone are necessary.
 * The email is optional, but a wrong address is refused, because the link goes to it.
 */
export function invalidAppraiserFields(input: AppraiserInput): AppraiserField[] {
  const invalid: AppraiserField[] = [];

  if (input.name.trim() === '') {
    invalid.push(AppraiserField.Name);
  }
  if (!isUsablePhone(input.phone)) {
    invalid.push(AppraiserField.Phone);
  }
  if (input.email.trim() !== '' && !isAppraiserEmail(input.email)) {
    invalid.push(AppraiserField.Email);
  }

  return invalid;
}

/**
 * The appraiser of the business that has this phone already.
 * One phone is one appraiser, thus the screen offers this appraiser and does not add a second one.
 * exceptId is the appraiser that the person edits now.
 */
export function appraiserByPhone(
  appraisers: readonly Appraiser[],
  phone: string,
  exceptId?: string,
): Appraiser | undefined {
  const digits: string = phoneDigits(phone);
  if (digits === '') {
    return undefined;
  }

  return appraisers.find(
    (appraiser: Appraiser): boolean => appraiser.id !== exceptId && phoneDigits(appraiser.phone) === digits,
  );
}

/** One send of a link, as much as the picker needs: who got it and when. */
export interface AppraiserUse {
  appraiserId: string;
  /** ISO time. */
  createdAt: string;
}

/** The picker shows at most this many recently used appraisers before the person types. */
export const RECENT_APPRAISER_LIMIT = 5;

/**
 * The active appraisers that the business sent a link to most recently, newest first.
 * Most body shops work with a few appraisers, thus the usual choice is one tap.
 */
export function recentAppraisers(
  appraisers: readonly Appraiser[],
  uses: readonly AppraiserUse[],
  limit: number = RECENT_APPRAISER_LIMIT,
): Appraiser[] {
  const newestFirst: AppraiserUse[] = [...uses].sort(
    (first: AppraiserUse, second: AppraiserUse): number => second.createdAt.localeCompare(first.createdAt),
  );
  const recent: Appraiser[] = [];

  for (const use of newestFirst) {
    if (recent.length >= limit) {
      break;
    }

    const appraiser: Appraiser | undefined = appraisers.find(
      (candidate: Appraiser): boolean => candidate.id === use.appraiserId,
    );
    if (appraiser !== undefined && appraiser.isActive && !recent.includes(appraiser)) {
      recent.push(appraiser);
    }
  }

  return recent;
}

function byName(first: Appraiser, second: Appraiser): number {
  return first.name.localeCompare(second.name, 'he');
}

function matchesQuery(appraiser: Appraiser, query: string): boolean {
  const text: string = query.trim().toLowerCase();
  if (appraiser.name.toLowerCase().includes(text)) {
    return true;
  }

  const digits: string = phoneDigits(query);
  return digits !== '' && phoneDigits(appraiser.phone).includes(digits);
}

/**
 * The appraisers that the picker on a ticket shows.
 * With no text: the recently used appraisers first, then the other active appraisers by name.
 * With text: the active appraisers whose name or phone holds the text.
 * An appraiser that is not active is never in the list.
 */
export function pickerAppraisers(
  appraisers: readonly Appraiser[],
  uses: readonly AppraiserUse[],
  query: string,
): Appraiser[] {
  const active: Appraiser[] = appraisers.filter((appraiser: Appraiser): boolean => appraiser.isActive);

  if (query.trim() !== '') {
    return active.filter((appraiser: Appraiser): boolean => matchesQuery(appraiser, query)).sort(byName);
  }

  const recent: Appraiser[] = recentAppraisers(active, uses);
  const others: Appraiser[] = active
    .filter((appraiser: Appraiser): boolean => !recent.includes(appraiser))
    .sort(byName);

  return [...recent, ...others];
}

/**
 * The appraiser of a ticket saves at once, outside the ticket draft.
 * The draft follows the stored value, so the choice never looks like an edit
 * that waits for the save button.
 */
export function withStoredAppraiser<Draft extends { appraiserId?: string | null }>(
  draft: Draft,
  storedAppraiserId: string | null | undefined,
): Draft {
  const stored: string | null = storedAppraiserId ?? null;
  if ((draft.appraiserId ?? null) === stored) {
    return draft;
  }

  return { ...draft, appraiserId: stored };
}

/** One link that the business sent to an appraiser. */
export interface AppraiserShare {
  id: string;
  appraiserId: string;
  code: string;
  channel: ShareChannel;
  /** The phone or the email address that the link went to. */
  sentTo: string;
  /** ISO time. */
  createdAt: string;
  /** ISO time. The database sets it. The life of a link is a constant in create_appraiser_share(). */
  expiresAt: string;
  /** ISO time, or null while the link is not revoked. */
  revokedAt: string | null;
}

/** A revoked link stays revoked, also after its last day. */
export function shareStateOf(share: Pick<AppraiserShare, 'expiresAt' | 'revokedAt'>, now: Date): ShareState {
  if (share.revokedAt !== null) {
    return ShareState.Revoked;
  }
  if (new Date(share.expiresAt).getTime() <= now.getTime()) {
    return ShareState.Expired;
  }

  return ShareState.Valid;
}

export function shareChannelOf(value: unknown): ShareChannel {
  if (value === ShareChannel.Email) {
    return ShareChannel.Email;
  }

  return ShareChannel.WhatsApp;
}

/**
 * The public address of the web app, with no slash at the end.
 * Each app gives it at startup. The appraiser link is on this address, and
 * not on the address of the database project, which an appraiser does not know.
 */
let publicAppUrl = '';

export function setPublicAppUrl(url: string): void {
  publicAppUrl = url.trim().replace(/\/+$/, '');
}

export function getPublicAppUrl(): string {
  return publicAppUrl;
}

/** The path of the public appraiser page. The Netlify function listens on it. */
export const APPRAISER_PAGE_PATH = '/a';

/** The link that the appraiser opens. Empty when the app does not know its public address. */
export function appraiserShareUrl(code: string): string {
  if (publicAppUrl === '') {
    return '';
  }

  return `${publicAppUrl}${APPRAISER_PAGE_PATH}/${code}`;
}
