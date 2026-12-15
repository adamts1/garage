/**
 * This file keeps the ad click ids from the address of the page.
 * A visitor can come from an ad, read the page, and send the form some days later.
 * Thus the page keeps the ids for the period that Google Ads accepts them, and sends them with the lead.
 */

export interface AdClickIds {
  gclid: string | null;
  gbraid: string | null;
  wbraid: string | null;
}

interface StoredAdClickIds {
  ids: AdClickIds;
  savedAt: number;
}

const STORAGE_KEY = 'garagiox-landing-ad-click';

/**
 * Google Ads accepts a click id for an offline conversion up to 90 days after the click.
 */
const KEEP_MS: number = 90 * 24 * 60 * 60 * 1000;

const NO_IDS: AdClickIds = {
  gclid: null,
  gbraid: null,
  wbraid: null,
};

function idsFromSearch(search: string): AdClickIds {
  const parameters: URLSearchParams = new URLSearchParams(search);

  return {
    gclid: parameters.get('gclid'),
    gbraid: parameters.get('gbraid'),
    wbraid: parameters.get('wbraid'),
  };
}

function hasAnyId(ids: AdClickIds): boolean {
  return ids.gclid !== null || ids.gbraid !== null || ids.wbraid !== null;
}

function isStoredAdClickIds(value: unknown): value is StoredAdClickIds {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const stored: Partial<StoredAdClickIds> = value;

  return typeof stored.savedAt === 'number' && typeof stored.ids === 'object' && stored.ids !== null;
}

/**
 * A browser can refuse the storage, for example in a private window.
 * The page then works without the ids.
 */
function readStorage(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Keeps the ids when the address of the page has them.
 * A new ad click replaces the ids of an older click.
 */
export function rememberAdClickIds(search: string, now: number = Date.now()): void {
  const ids: AdClickIds = idsFromSearch(search);
  if (!hasAnyId(ids)) {
    return;
  }

  const stored: StoredAdClickIds = { ids, savedAt: now };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    /**
     * Without storage the ids stay unknown. The form still works.
     */
  }
}

export function storedAdClickIds(now: number = Date.now()): AdClickIds {
  const text: string | null = readStorage();
  if (text === null) {
    return NO_IDS;
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return NO_IDS;
  }

  if (!isStoredAdClickIds(value) || now - value.savedAt > KEEP_MS) {
    return NO_IDS;
  }

  return {
    gclid: value.ids.gclid ?? null,
    gbraid: value.ids.gbraid ?? null,
    wbraid: value.ids.wbraid ?? null,
  };
}
