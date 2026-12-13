/**
 * This file holds the database calls of the appraisers and of the appraiser links.
 * The rules are in appraisers.ts. The database is the guard for each of them.
 */

import type { ShareCar } from './appraiserMessage';
import {
  shareChannelOf, type Appraiser, type AppraiserInput, type AppraiserShare, type AppraiserUse, type ShareChannel,
} from './appraisers';
import { getClient, invokeError } from './client';

/** A row as the database gives it. The fields are not known before the read. */
type Row = Record<string, unknown>;

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function optionalTextOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rowToAppraiser(row: Row): Appraiser {
  return {
    id: textOf(row.id),
    name: textOf(row.name),
    phone: textOf(row.phone),
    email: optionalTextOf(row.email),
    insuranceCompany: optionalTextOf(row.insurance_company),
    notes: optionalTextOf(row.notes),
    isActive: row.is_active !== false,
    createdAt: textOf(row.created_at),
  };
}

/** An empty optional field is stored as null, so the database has one way to say "no value". */
function appraiserToRow(input: AppraiserInput): Row {
  return {
    name: input.name.trim(),
    phone: input.phone.trim(),
    email: input.email.trim() || null,
    insurance_company: input.insuranceCompany.trim() || null,
    notes: input.notes.trim() || null,
  };
}

function rowToShare(row: Row): AppraiserShare {
  return {
    id: textOf(row.id),
    appraiserId: textOf(row.appraiser_id),
    code: textOf(row.code),
    channel: shareChannelOf(row.channel),
    sentTo: textOf(row.sent_to),
    createdAt: textOf(row.created_at),
    expiresAt: textOf(row.expires_at),
    revokedAt: optionalTextOf(row.revoked_at),
  };
}

/** All the appraisers of the business, also the ones that are not active. An old ticket needs their names. */
export async function listAppraisers(): Promise<Appraiser[]> {
  const { data, error } = await getClient().from('appraisers').select('*').order('name');
  if (error) {
    throw error;
  }

  return (data ?? []).map(rowToAppraiser);
}

export async function createAppraiser(input: AppraiserInput): Promise<Appraiser> {
  const { data, error } = await getClient().from('appraisers').insert(appraiserToRow(input)).select('*').single();
  if (error) {
    throw error;
  }

  return rowToAppraiser(data);
}

export async function updateAppraiser(id: string, input: AppraiserInput): Promise<Appraiser> {
  const { data, error } = await getClient()
    .from('appraisers')
    .update(appraiserToRow(input))
    .eq('id', id)
    .select('*')
    .single();
  if (error) {
    throw error;
  }

  return rowToAppraiser(data);
}

/** An appraiser is never deleted. The business switches the appraiser off, and on again. */
export async function setAppraiserActive(id: string, isActive: boolean): Promise<void> {
  const { error } = await getClient().from('appraisers').update({ is_active: isActive }).eq('id', id);
  if (error) {
    throw error;
  }
}

const UNIQUE_VIOLATION = '23505';
const PHONE_INDEX = 'appraisers_garage_phone_key';

/** The database refused the save because another appraiser of the business has this phone. */
export function isDuplicateAppraiserPhone(error: unknown): boolean {
  if (!isRow(error)) {
    return false;
  }

  return error.code === UNIQUE_VIOLATION && textOf(error.message).includes(PHONE_INDEX);
}

/**
 * Writes the appraiser of a body-shop ticket, or removes it with null.
 * The choice saves at once and is not a part of the ticket draft: a link that
 * goes out must name the appraiser that the screen shows.
 */
export async function setTicketAppraiser(ticketKey: string, appraiserId: string | null): Promise<void> {
  const { error } = await getClient().from('tickets').update({ appraiser_id: appraiserId }).eq('key', ticketKey);
  if (error) {
    throw error;
  }
}

/** The links of one ticket, newest first. */
export async function listAppraiserShares(ticketKey: string): Promise<AppraiserShare[]> {
  const { data, error } = await getClient()
    .from('appraiser_shares')
    .select('*, tickets!inner(key)')
    .eq('tickets.key', ticketKey)
    .order('created_at', { ascending: false });
  if (error) {
    throw error;
  }

  return (data ?? []).map(rowToShare);
}

/** The picker needs only the newest sends. This many rows hold the last five appraisers of any business. */
const RECENT_USES_READ = 100;

/** The newest sends of the business, for the "recently used" part of the picker. */
export async function listAppraiserUses(): Promise<AppraiserUse[]> {
  const { data, error } = await getClient()
    .from('appraiser_shares')
    .select('appraiser_id, created_at')
    .order('created_at', { ascending: false })
    .limit(RECENT_USES_READ);
  if (error) {
    throw error;
  }

  return (data ?? []).map((row: Row): AppraiserUse => ({
    appraiserId: textOf(row.appraiser_id),
    createdAt: textOf(row.created_at),
  }));
}

/** A link that was just made, with what the message needs: the car and the number of damage photos. */
export interface SentAppraiserShare extends AppraiserShare {
  ticketKey: string;
  appraiserName: string;
  damagePhotos: number;
  car: ShareCar;
}

function carOf(value: unknown): ShareCar {
  const row: Row = isRow(value) ? value : {};

  return {
    plate: optionalTextOf(row.plate),
    manufacturer: optionalTextOf(row.manufacturer),
    model: optionalTextOf(row.model),
    year: optionalTextOf(row.year),
    vehicleCode: optionalTextOf(row.vehicle_code),
  };
}

/** Reads the answer of create_appraiser_share(), which the email function passes on as it is. */
export function sentShareOf(answer: unknown, appraiserId: string): SentAppraiserShare {
  if (!isRow(answer) || textOf(answer.code) === '') {
    throw new Error('the server did not return an appraiser link');
  }

  return {
    ...rowToShare({ ...answer, appraiser_id: appraiserId, revoked_at: null }),
    ticketKey: textOf(answer.ticket_key),
    appraiserName: textOf(answer.appraiser_name),
    damagePhotos: typeof answer.damage_photos === 'number' ? answer.damage_photos : 0,
    car: carOf(answer.car),
  };
}

/**
 * Makes the link for a send. The database does the checks: a body-shop ticket,
 * an active appraiser of this business, and at least one damage photo.
 */
export async function createAppraiserShare(
  ticketKey: string,
  appraiserId: string,
  channel: ShareChannel,
): Promise<SentAppraiserShare> {
  const { data, error } = await getClient().rpc('create_appraiser_share', {
    p_ticket_key: ticketKey,
    p_appraiser: appraiserId,
    p_channel: channel,
  });
  if (error) {
    throw error;
  }

  return sentShareOf(data, appraiserId);
}

/**
 * Sends the link by email from the server. The server makes the link, sends the
 * mail, and removes the link again when the mail service refuses the mail.
 */
export async function sendAppraiserEmail(ticketKey: string, appraiserId: string): Promise<SentAppraiserShare> {
  const { data, error } = await getClient().functions.invoke('send-appraiser', {
    body: {
      ticket_key: ticketKey,
      appraiser_id: appraiserId,
    },
  });
  if (error) {
    throw await invokeError(error);
  }

  return sentShareOf(isRow(data) ? data.share : null, appraiserId);
}

/** Ends a link. The public page then says that the link is not valid. */
export async function revokeAppraiserShare(shareId: string): Promise<void> {
  const { error } = await getClient().rpc('revoke_appraiser_share', { p_share: shareId });
  if (error) {
    throw error;
  }
}

/**
 * Why a send did not happen, for the cases that a person can meet.
 * Each app has its own text for each value.
 */
export enum ShareRefusal {
  NoDamagePhotos = 'no_damage_photos',
  InactiveAppraiser = 'inactive_appraiser',
  NoEmail = 'no_email',
  /** The business sent the most appraiser emails that one day permits. */
  DailyLimit = 'daily_limit',
  /** The mail service did not accept the mail. No link was kept. */
  NotSent = 'not_sent',
}

/**
 * The words that the database and the email function use for each refusal.
 * The text is the contract, as with the photo limit: the apps find the case by these words.
 */
const REFUSAL_WORDS: readonly [string, ShareRefusal][] = [
  ['no damage photos', ShareRefusal.NoDamagePhotos],
  ['the appraiser is not active', ShareRefusal.InactiveAppraiser],
  ['the appraiser has no email', ShareRefusal.NoEmail],
  ['daily limit', ShareRefusal.DailyLimit],
  ['the email was not sent', ShareRefusal.NotSent],
];

/** Null for an error that is not one of the known refusals. The app then shows the error as it is. */
export function shareRefusalOf(error: unknown): ShareRefusal | null {
  const message: string = error instanceof Error ? error.message : textOf(isRow(error) ? error.message : '');

  for (const [words, refusal] of REFUSAL_WORDS) {
    if (message.includes(words)) {
      return refusal;
    }
  }

  return null;
}
