/**
 * This file talks to Google: the OAuth token service and the Drive service.
 * Each function does one request and throws a GoogleError when Google refuses.
 * The addresses come from the caller. Thus a test can use a local server.
 */

import type { DriveFile } from './driveBackup.ts';

/**
 * The only permission that the app asks for.
 * With this permission the app sees only the files that the app made.
 */
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
const BACKUP_MIME_TYPE = 'application/gzip';

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  /** The address that Google sends the browser back to. */
  redirectUri: string;
  /** Usually https://accounts.google.com */
  accountsBase: string;
  /** Usually https://oauth2.googleapis.com */
  oauthBase: string;
  /** Usually https://www.googleapis.com */
  apiBase: string;
}

export interface TokenResult {
  accessToken: string;
  /** Google gives a refresh token only in the first exchange. */
  refreshToken: string | null;
}

/**
 * An answer from Google that is not a success.
 */
export class GoogleError extends Error {
  status: number;
  /** The short code from Google, for example "invalid_grant". */
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'GoogleError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Tells if Google refused the refresh token itself.
 * This happens when the person removes the app from the Google account.
 * A new backup is possible only after the person connects again.
 */
export function isConnectionRevoked(error: unknown): boolean {
  return error instanceof GoogleError && error.code === 'invalid_grant';
}

/**
 * Tells if the Drive folder is not there.
 * This happens when the person deletes the folder.
 */
export function isNotFound(error: unknown): boolean {
  return error instanceof GoogleError && error.status === 404;
}

function readField(source: unknown, key: string): unknown {
  if (typeof source !== 'object' || source === null) {
    return undefined;
  }

  const record: Record<string, unknown> = { ...source };
  return record[key];
}

function readText(source: unknown, key: string): string | null {
  const value = readField(source, key);
  if (typeof value === 'string') {
    return value;
  }

  return null;
}

async function toGoogleError(response: Response): Promise<GoogleError> {
  const text = await response.text();
  let code = '';
  let message = text.slice(0, 300);

  try {
    const body: unknown = JSON.parse(text);
    const error = readField(body, 'error');
    /**
     * The token service gives { error: "code", error_description: "text" }.
     * The Drive service gives { error: { status: "CODE", message: "text" } }.
     */
    if (typeof error === 'string') {
      code = error;
      message = readText(body, 'error_description') ?? error;
    } else {
      code = readText(error, 'status') ?? '';
      message = readText(error, 'message') ?? message;
    }
  } catch {
    /** The body is not JSON. The raw text is the message. */
  }

  return new GoogleError(response.status, code, `Google: ${message} (${response.status})`);
}

async function requestToken(config: GoogleConfig, fields: Record<string, string>): Promise<TokenResult> {
  const response = await fetch(`${config.oauthBase}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      ...fields,
    }),
  });
  if (!response.ok) {
    throw await toGoogleError(response);
  }

  const body: unknown = await response.json();
  const accessToken = readText(body, 'access_token');
  if (accessToken === null) {
    throw new GoogleError(502, '', 'Google: the token answer has no access token');
  }

  return { accessToken, refreshToken: readText(body, 'refresh_token') };
}

/**
 * Returns the Google page where the person gives the permission.
 */
export function consentUrl(config: GoogleConfig, state: string): string {
  const query = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: DRIVE_FILE_SCOPE,
    /** "offline" and "consent" together make Google give a refresh token each time. */
    access_type: 'offline',
    prompt: 'consent',
    state,
  });

  return `${config.accountsBase}/o/oauth2/v2/auth?${query.toString()}`;
}

export async function exchangeCode(config: GoogleConfig, code: string): Promise<TokenResult> {
  return await requestToken(config, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: config.redirectUri,
  });
}

export async function refreshAccessToken(config: GoogleConfig, refreshToken: string): Promise<string> {
  const result = await requestToken(config, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });

  return result.accessToken;
}

/**
 * Tells Google to cancel the permission. A failure here is not important:
 * the caller deletes its copy of the token in each case.
 */
export async function revokeToken(config: GoogleConfig, refreshToken: string): Promise<void> {
  await fetch(`${config.oauthBase}/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: refreshToken }),
  }).catch(() => undefined);
}

async function driveRequest(config: GoogleConfig, accessToken: string, path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`${config.apiBase}${path}`, {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!response.ok) {
    throw await toGoogleError(response);
  }

  return response;
}

/**
 * Returns the email of the connected Google account, or null.
 * The email is only a label on the page. Thus a failure is not an error.
 */
export async function accountEmail(config: GoogleConfig, accessToken: string): Promise<string | null> {
  try {
    const response = await driveRequest(config, accessToken, '/drive/v3/about?fields=user(emailAddress)');
    const body: unknown = await response.json();
    return readText(readField(body, 'user'), 'emailAddress');
  } catch {
    return null;
  }
}

export async function createFolder(config: GoogleConfig, accessToken: string, name: string): Promise<string> {
  const response = await driveRequest(config, accessToken, '/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME_TYPE }),
  });
  const folderId = readText(await response.json(), 'id');
  if (folderId === null) {
    throw new GoogleError(502, '', 'Google: the new folder has no id');
  }

  return folderId;
}

/**
 * Uploads one new file to the folder.
 * The upload has two steps: the first step gives the address, the second step sends the bytes.
 */
export async function uploadFile(
  config: GoogleConfig,
  accessToken: string,
  folderId: string,
  name: string,
  bytes: Uint8Array,
): Promise<void> {
  const start = await driveRequest(config, accessToken, '/upload/drive/v3/files?uploadType=resumable', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': BACKUP_MIME_TYPE,
      'X-Upload-Content-Length': String(bytes.byteLength),
    },
    body: JSON.stringify({ name, parents: [folderId] }),
  });
  const uploadUrl = start.headers.get('Location');
  await start.body?.cancel();
  if (uploadUrl === null) {
    throw new GoogleError(502, '', 'Google: the upload has no address');
  }

  const upload = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': BACKUP_MIME_TYPE },
    body: bytes,
  });
  if (!upload.ok) {
    throw await toGoogleError(upload);
  }
  await upload.body?.cancel();
}

function toDriveFile(value: unknown): DriveFile | null {
  const id = readText(value, 'id');
  const name = readText(value, 'name');
  if (id === null || name === null) {
    return null;
  }

  return { id, name, createdTime: readText(value, 'createdTime') ?? '' };
}

/**
 * Returns the files in the folder. One page of 1000 files is sufficient:
 * the folder gets one file each night and old files are deleted.
 */
export async function listFolder(config: GoogleConfig, accessToken: string, folderId: string): Promise<DriveFile[]> {
  const query = new URLSearchParams({
    q: `'${folderId}' in parents and trashed = false`,
    fields: 'files(id,name,createdTime)',
    pageSize: '1000',
  });
  const response = await driveRequest(config, accessToken, `/drive/v3/files?${query.toString()}`);
  const body: unknown = await response.json();
  const files = readField(body, 'files');
  if (!Array.isArray(files)) {
    return [];
  }

  return files.map(toDriveFile).filter((file): file is DriveFile => file !== null);
}

export async function deleteFile(config: GoogleConfig, accessToken: string, fileId: string): Promise<void> {
  const response = await driveRequest(config, accessToken, `/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
  });
  await response.body?.cancel();
}
