/**
 * This file holds the pure rules of the Google Drive backup.
 * The rules have no network and no database. Thus they have tests.
 * The Edge Function drive-backup uses these rules.
 */

/**
 * The operations that the Edge Function drive-backup accepts.
 */
export enum DriveBackupAction {
  /** A garage admin asks for the Google consent address. */
  Connect = 'connect',
  /** A garage admin starts a backup now. */
  RunNow = 'run_now',
  /** A garage admin removes the connection. */
  Disconnect = 'disconnect',
  /** The nightly schedule starts the backup of one garage. */
  Run = 'run',
}

/**
 * The result of a backup run, as the database keeps it.
 */
export enum DriveBackupStatus {
  Ok = 'ok',
  Error = 'error',
}

/**
 * The data that goes to Google and comes back in the callback.
 * The signature proves that this server made it.
 */
export interface ConnectState {
  garageId: string;
  userId: string;
  /** The address of the app that the browser returns to. */
  origin: string;
  /** The time in milliseconds after which the state is not valid. */
  expiresAt: number;
}

export interface DriveFile {
  id: string;
  name: string;
  createdTime: string;
}

/**
 * The text in last_error when Google refuses the refresh token.
 * The page shows its own message for this text and asks the person to connect again.
 * packages/shared/src/driveBackup.ts holds the same text.
 */
export const CONNECTION_REVOKED_ERROR = 'connection_revoked';

export const BACKUP_FORMAT = 'garagiox-garage-backup';
export const BACKUP_FORMAT_VERSION = 1;

export const BACKUP_FILE_PREFIX = 'garagiox-backup-';
export const BACKUP_FILE_SUFFIX = '.json.gz';
export const BACKUP_KEEP_DAYS = 30;
export const STATE_LIFETIME_MS = 10 * 60 * 1000;

const BACKUP_TIME_ZONE = 'Asia/Jerusalem';
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

async function importSigningKey(secret: string): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

function isConnectState(value: unknown): value is ConnectState {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const record: Record<string, unknown> = { ...value };
  return typeof record.garageId === 'string'
    && typeof record.userId === 'string'
    && typeof record.origin === 'string'
    && typeof record.expiresAt === 'number';
}

/**
 * Makes the signed text that goes to Google as the "state" parameter.
 */
export async function signState(state: ConnectState, secret: string): Promise<string> {
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(state)));
  const key = await importSigningKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));

  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

/**
 * Returns the state when the signature is correct and the state is not expired.
 * Returns null in each other case.
 */
export async function verifyState(token: string, secret: string, now: number): Promise<ConnectState | null> {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }

  const [body, signature] = parts;
  let state: unknown;
  let isSignatureValid: boolean;
  try {
    const key = await importSigningKey(secret);
    isSignatureValid = await crypto.subtle.verify(
      'HMAC',
      key,
      fromBase64Url(signature),
      new TextEncoder().encode(body),
    );
    state = JSON.parse(new TextDecoder().decode(fromBase64Url(body)));
  } catch {
    return null;
  }

  if (!isSignatureValid || !isConnectState(state) || state.expiresAt < now) {
    return null;
  }

  return state;
}

/**
 * Returns the app addresses from the server setting.
 * The setting is one text with a comma between the addresses.
 */
export function parseOriginList(text: string): string[] {
  return text
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter((origin) => origin !== '');
}

/**
 * Tells if the browser can return to this address after the Google page.
 * Only the addresses of our own app are in the list. Thus a link that
 * somebody else made cannot send a person from Google to a foreign site.
 */
export function isAllowedOrigin(origin: string, allowedOrigins: string[]): boolean {
  return origin !== '' && allowedOrigins.includes(origin.replace(/\/$/, ''));
}

/**
 * Returns the name of the backup file for a moment in time.
 * The name holds the date and the time in Israel.
 * Thus two runs on one day make two files, and no run replaces a file.
 */
export function backupFileName(moment: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: BACKUP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(moment);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';
  const stamp = `${part('year')}-${part('month')}-${part('day')}-${part('hour')}${part('minute')}`;

  return `${BACKUP_FILE_PREFIX}${stamp}${BACKUP_FILE_SUFFIX}`;
}

/**
 * Returns the name of the Drive folder of a garage.
 */
export function backupFolderName(garageName: string): string {
  const name = garageName.trim();
  if (name === '') {
    return 'Garagiox - גיבוי';
  }

  return `Garagiox - גיבוי - ${name}`;
}

/**
 * Returns the backup files that are older than the keep period.
 * A file with a different name is not ours to delete, thus it stays.
 */
export function expiredBackupFiles(files: DriveFile[], now: number, keepDays: number = BACKUP_KEEP_DAYS): DriveFile[] {
  const limit = now - keepDays * MS_PER_DAY;

  return files.filter((file) => {
    const isBackupFile = file.name.startsWith(BACKUP_FILE_PREFIX) && file.name.endsWith(BACKUP_FILE_SUFFIX);
    const createdAt = Date.parse(file.createdTime);

    return isBackupFile && Number.isFinite(createdAt) && createdAt < limit;
  });
}
