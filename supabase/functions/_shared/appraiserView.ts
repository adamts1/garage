/**
 * This file holds the rules of the public appraiser data: the address, and the answer.
 * It has no imports, so the same rules run in the edge function and in the tests.
 *
 * The answer is built field by field. A field that this file does not name
 * cannot reach the appraiser, also when the database row holds it.
 */

/** The alphabet and the length of new_appraiser_share_code(), exactly. */
export const SHARE_CODE_PATTERN = /^[a-km-np-z2-9]{10}$/;

/** The last part of the address that asks for the first photo and not for the data. */
export const COVER_SEGMENT = 'cover';

export interface ShareTarget {
  code: string;
  /** True when the caller asks for the first damage photo. */
  isCover: boolean;
}

/**
 * Reads the code from the path of a request: /appraiser/<code> or /appraiser/<code>/cover.
 * Null for any other path, and for a text that is not a code we ever made.
 * Thus a wrong code never reaches the database.
 */
export function shareTargetOf(pathname: string, functionName: string = 'appraiser'): ShareTarget | null {
  const segments: string[] = pathname.split('/').filter((segment: string): boolean => segment !== '');
  const start: number = segments.lastIndexOf(functionName);
  const rest: string[] = segments.slice(start + 1);

  if (start === -1 || rest.length === 0 || rest.length > 2) {
    return null;
  }
  if (!SHARE_CODE_PATTERN.test(rest[0])) {
    return null;
  }
  if (rest.length === 2 && rest[1] !== COVER_SEGMENT) {
    return null;
  }

  return { code: rest[0], isCover: rest.length === 2 };
}

/** The state of a link. The values are equal to ShareState in packages/shared/src/appraisers.ts. */
export enum PublicShareState {
  Valid = 'valid',
  Expired = 'expired',
  Revoked = 'revoked',
}

export interface PublicGarage {
  name: string;
  phone: string | null;
}

export interface PublicCar {
  plate: string | null;
  manufacturer: string | null;
  model: string | null;
  year: string | null;
  vehicleCode: string | null;
}

export interface PublicPhoto {
  /** A signed address that lives about one hour. */
  url: string;
}

/** What the public page gets for a link that is not valid: the business, and no car. */
export interface ClosedShare {
  state: PublicShareState.Expired | PublicShareState.Revoked;
  garage: PublicGarage;
}

/** What the public page gets for a valid link. */
export interface OpenShare {
  state: PublicShareState.Valid;
  garage: PublicGarage;
  ticketKey: string;
  car: PublicCar;
  /** ISO time of the first damage photo. Null when the ticket has no damage photo now. */
  photoDate: string | null;
  /** ISO time. */
  expiresAt: string;
  photos: PublicPhoto[];
}

export type PublicShare = ClosedShare | OpenShare;

type Fields = Record<string, unknown>;

function fieldsOf(value: unknown): Fields {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Fields;
  }

  return {};
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function garageOf(value: unknown): PublicGarage {
  const fields: Fields = fieldsOf(value);

  return {
    name: textOrNull(fields.name) ?? '',
    phone: textOrNull(fields.phone),
  };
}

function carOf(value: unknown): PublicCar {
  const fields: Fields = fieldsOf(value);

  return {
    plate: textOrNull(fields.plate),
    manufacturer: textOrNull(fields.manufacturer),
    model: textOrNull(fields.model),
    year: textOrNull(fields.year),
    vehicleCode: textOrNull(fields.vehicle_code),
  };
}

function closedStateOf(value: unknown): PublicShareState.Expired | PublicShareState.Revoked {
  return value === PublicShareState.Revoked ? PublicShareState.Revoked : PublicShareState.Expired;
}

/** The storage paths of the damage photos of a view, in the order of the page. */
export function photoPathsOf(view: unknown): string[] {
  const photos: unknown = fieldsOf(view).photos;
  if (!Array.isArray(photos)) {
    return [];
  }

  return photos
    .map((photo: unknown): string | null => textOrNull(fieldsOf(photo).path))
    .filter((path: string | null): path is string => path !== null);
}

function photoDateOf(view: unknown): string | null {
  const photos: unknown = fieldsOf(view).photos;
  if (!Array.isArray(photos) || photos.length === 0) {
    return null;
  }

  return textOrNull(fieldsOf(photos[0]).created_at);
}

/** True when the view is of a link that shows the car now. */
export function isOpenView(view: unknown): boolean {
  return fieldsOf(view).state === PublicShareState.Valid;
}

/**
 * Builds the public answer from the answer of appraiser_share_view().
 * signedUrls gives the signed address of each photo path. A photo that the
 * storage could not sign is left out, and the other photos still show.
 */
export function publicShareOf(view: unknown, signedUrls: ReadonlyMap<string, string>): PublicShare {
  const fields: Fields = fieldsOf(view);
  const garage: PublicGarage = garageOf(fields.garage);

  if (!isOpenView(view)) {
    return { state: closedStateOf(fields.state), garage };
  }

  const photos: PublicPhoto[] = photoPathsOf(view)
    .map((path: string): string | undefined => signedUrls.get(path))
    .filter((url: string | undefined): url is string => url !== undefined && url !== '')
    .map((url: string): PublicPhoto => ({ url }));

  return {
    state: PublicShareState.Valid,
    garage,
    ticketKey: textOrNull(fields.ticket_key) ?? '',
    car: carOf(fields.car),
    photoDate: photoDateOf(view),
    expiresAt: textOrNull(fields.expires_at) ?? '',
    photos,
  };
}
