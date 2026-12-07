/**
 * drive-backup: the backup of one garage to the Google Drive of its owner.
 *
 * The function has four operations and one callback:
 *
 *   POST { action: "connect" }      A garage admin gets the Google consent address.
 *   GET  /callback?code=&state=     Google sends the browser back here.
 *   POST { action: "run_now" }      A garage admin starts a backup now.
 *   POST { action: "disconnect" }   A garage admin removes the connection.
 *   POST { action: "run", garage_id }   The nightly schedule starts one garage.
 *
 * WHY THE FUNCTION RUNS WITHOUT JWT VERIFICATION
 *
 * Google and the database schedule hold no session of ours. Thus the gateway
 * lets each request in (verify_jwt = false) and the function does the checks:
 *
 *   - The admin operations read the JWT of the caller and accept only an
 *     admin of the current garage.
 *   - The callback accepts only a state that this server signed. The state
 *     names the garage. The request cannot name a garage.
 *   - The scheduled run accepts only the secret that the database vault holds.
 *
 * WHAT THE SERVER NEEDS
 *
 *   GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET   The OAuth client from the Google console.
 *   DRIVE_BACKUP_SECRET         A long random text. The database vault holds the same text.
 *   DRIVE_BACKUP_RETURN_ORIGINS The addresses of the app, with a comma between them.
 *   DRIVE_BACKUP_ALERT_EMAIL    Optional. Gets an email when a backup fails.
 *
 * The Google client must list this address as an authorized redirect:
 *   <SUPABASE_URL>/functions/v1/drive-backup/callback
 *
 * scripts/set-drive-backup-keys.sh stores all of these, and the vault copy.
 *
 * WHAT A BACKUP FILE IS
 *
 * A gzip file of JSON lines. The first line describes the file. Each next
 * line is one table: { "table": "...", "count": N, "rows": [...] }.
 * Each night makes a new file. The function never replaces a file, because a
 * replaced file copies the mistake of today over the good copy of yesterday.
 * The function deletes the files that are older than 30 days.
 */

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  CONNECTION_REVOKED_ERROR,
  DriveBackupAction,
  DriveBackupStatus,
  STATE_LIFETIME_MS,
  backupFileName,
  backupFolderName,
  expiredBackupFiles,
  isAllowedOrigin,
  parseOriginList,
  signState,
  verifyState,
} from '../_shared/driveBackup.ts';
import {
  accountEmail,
  consentUrl,
  createFolder,
  deleteFile,
  exchangeCode,
  isConnectionRevoked,
  isNotFound,
  listFolder,
  refreshAccessToken,
  revokeToken,
  uploadFile,
  type GoogleConfig,
} from '../_shared/googleDrive.ts';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const SECRET_HEADER = 'x-drive-backup-secret';
const RESEND_API = Deno.env.get('RESEND_API_URL') ?? 'https://api.resend.com';
const ALERT_FROM = Deno.env.get('BOOKKEEPING_EMAIL_FROM') ?? 'Garagiox <reports@garagiox.com>';

interface Settings {
  supabaseUrl: string;
  anonKey: string;
  serviceKey: string;
  /** Signs the connect state and opens the scheduled run. */
  secret: string;
  /** The app addresses that the browser can return to after the Google page. */
  returnOrigins: string[];
  google: GoogleConfig;
}

interface Connection {
  garageId: string;
  folderId: string;
  refreshToken: string;
  garageName: string;
}

interface BackupResult {
  fileName: string;
  bytes: number;
}

/**
 * An error whose message is safe to show to the caller, with its HTTP status.
 */
class RequestError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RequestError';
    this.status = status;
  }
}

function jsonResponse(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function redirectResponse(location: string): Response {
  return new Response(null, { status: 302, headers: { Location: location } });
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (value === undefined || value === '') {
    throw new RequestError(500, `the Drive backup is not configured on this server (${name})`);
  }

  return value;
}

function readSettings(): Settings {
  const supabaseUrl = requireEnv('SUPABASE_URL');

  return {
    supabaseUrl,
    anonKey: requireEnv('SUPABASE_ANON_KEY'),
    serviceKey: requireEnv('SUPABASE_SERVICE_ROLE_KEY'),
    secret: requireEnv('DRIVE_BACKUP_SECRET'),
    returnOrigins: parseOriginList(requireEnv('DRIVE_BACKUP_RETURN_ORIGINS')),
    google: {
      clientId: requireEnv('GOOGLE_OAUTH_CLIENT_ID'),
      clientSecret: requireEnv('GOOGLE_OAUTH_CLIENT_SECRET'),
      /**
       * The override is for a local run: inside the local container
       * SUPABASE_URL is an internal address that a browser cannot open.
       */
      redirectUri: Deno.env.get('DRIVE_BACKUP_REDIRECT_URI') ?? `${supabaseUrl}/functions/v1/drive-backup/callback`,
      accountsBase: Deno.env.get('GOOGLE_ACCOUNTS_BASE') ?? 'https://accounts.google.com',
      oauthBase: Deno.env.get('GOOGLE_OAUTH_BASE') ?? 'https://oauth2.googleapis.com',
      apiBase: Deno.env.get('GOOGLE_API_BASE') ?? 'https://www.googleapis.com',
    },
  };
}

/**
 * Compares two secrets in a time that does not depend on where they differ.
 */
function isSameSecret(given: string, expected: string): boolean {
  const givenBytes = new TextEncoder().encode(given);
  const expectedBytes = new TextEncoder().encode(expected);
  let difference = givenBytes.length ^ expectedBytes.length;
  for (let index = 0; index < expectedBytes.length; index += 1) {
    difference |= (givenBytes[index] ?? 0) ^ expectedBytes[index];
  }

  return difference === 0;
}

function readString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value === 'string') {
    return value;
  }

  return '';
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== 'object' || body === null) {
    return {};
  }

  return { ...body };
}

/**
 * Returns the caller and the garage, only when the caller is an admin of the current garage.
 */
async function requireGarageAdmin(
  request: Request,
  settings: Settings,
  admin: SupabaseClient,
): Promise<{ userId: string; garageId: string }> {
  const authorization = request.headers.get('Authorization') ?? '';
  if (authorization === '') {
    throw new RequestError(401, 'unauthorized');
  }

  const userClient = createClient(settings.supabaseUrl, settings.anonKey, {
    global: { headers: { Authorization: authorization } },
  });
  const { data: userData } = await userClient.auth.getUser();
  const userId: string | undefined = userData.user?.id;
  if (userId === undefined) {
    throw new RequestError(401, 'unauthorized');
  }

  const { data: garage } = await userClient.rpc('current_garage_id');
  const garageId: unknown = garage;
  if (typeof garageId !== 'string') {
    throw new RequestError(403, 'no garage for this user');
  }

  const { data: member } = await admin
    .from('garage_members')
    .select('role')
    .eq('user_id', userId)
    .eq('garage_id', garageId)
    .maybeSingle();
  if (member?.role !== 'admin') {
    throw new RequestError(403, 'only a garage admin can manage the Drive backup');
  }

  return { userId, garageId };
}

async function loadGarageName(admin: SupabaseClient, garageId: string): Promise<string> {
  const { data } = await admin.from('garages').select('name').eq('id', garageId).maybeSingle();
  const name: unknown = data?.name;
  if (typeof name === 'string') {
    return name;
  }

  return '';
}

async function loadConnection(admin: SupabaseClient, garageId: string): Promise<Connection> {
  const { data: row } = await admin
    .from('garage_drive_backup')
    .select('folder_id')
    .eq('garage_id', garageId)
    .maybeSingle();
  const { data: secret } = await admin
    .from('garage_drive_backup_secrets')
    .select('refresh_token')
    .eq('garage_id', garageId)
    .maybeSingle();
  const folderId: unknown = row?.folder_id;
  const refreshToken: unknown = secret?.refresh_token;
  if (typeof folderId !== 'string' || typeof refreshToken !== 'string') {
    throw new RequestError(404, 'this garage is not connected to Google Drive');
  }

  return {
    garageId,
    folderId,
    refreshToken,
    garageName: await loadGarageName(admin, garageId),
  };
}

/**
 * Reads each table of the garage and returns the compressed file.
 *
 * The rows go from the database into the compressor piece by piece.
 * Thus the function holds only the compressed bytes in memory, also for a
 * garage with a large history.
 */
async function buildBackupFile(settings: Settings, admin: SupabaseClient, connection: Connection): Promise<Uint8Array> {
  const { data: tableData, error: tablesError } = await admin.rpc('garage_backup_tables');
  if (tablesError) {
    throw new Error(`the list of tables: ${tablesError.message}`);
  }
  const tableList: unknown = tableData;
  const tables: string[] = Array.isArray(tableList)
    ? tableList.filter((table): table is string => typeof table === 'string')
    : [];
  if (tables.length === 0) {
    throw new Error('the list of tables is empty');
  }

  const encoder = new TextEncoder();
  const compressor = new CompressionStream('gzip');
  const compressed: Promise<ArrayBuffer> = new Response(compressor.readable).arrayBuffer();
  const writer = compressor.writable.getWriter();

  try {
    const header = {
      format: BACKUP_FORMAT,
      version: BACKUP_FORMAT_VERSION,
      garage_id: connection.garageId,
      garage_name: connection.garageName,
      created_at: new Date().toISOString(),
      tables,
    };
    await writer.write(encoder.encode(`${JSON.stringify(header)}\n`));

    for (const table of tables) {
      await writeTable(settings, connection.garageId, table, writer);
      await writer.write(encoder.encode('\n'));
    }

    await writer.close();
  } catch (error) {
    /** The compressor must stop, or its unread output stays in memory. */
    await writer.abort(error).catch(() => undefined);
    await compressed.catch(() => undefined);
    throw error;
  }

  return new Uint8Array(await compressed);
}

/**
 * Sends the JSON of one table into the compressor.
 * The request does not use the database client: the client reads the whole
 * answer into memory, and this function passes the answer on in pieces.
 */
async function writeTable(
  settings: Settings,
  garageId: string,
  table: string,
  writer: WritableStreamDefaultWriter<Uint8Array>,
): Promise<void> {
  const response = await fetch(`${settings.supabaseUrl}/rest/v1/rpc/garage_backup_table`, {
    method: 'POST',
    headers: {
      apikey: settings.serviceKey,
      Authorization: `Bearer ${settings.serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_garage: garageId, p_table: table }),
  });
  if (!response.ok || response.body === null) {
    const detail = await response.text().catch(() => '');
    throw new Error(`table ${table}: ${response.status} ${detail.slice(0, 200)}`);
  }

  const reader = response.body.getReader();
  while (true) {
    const { done: isDone, value } = await reader.read();
    if (isDone) {
      break;
    }
    await writer.write(value);
  }
}

/**
 * Uploads the file. When the person deleted the folder, the function makes a
 * new folder and uploads again. A deleted folder must not stop the backups.
 */
async function uploadToFolder(
  settings: Settings,
  admin: SupabaseClient,
  connection: Connection,
  accessToken: string,
  fileName: string,
  bytes: Uint8Array,
): Promise<string> {
  try {
    await uploadFile(settings.google, accessToken, connection.folderId, fileName, bytes);
    return connection.folderId;
  } catch (error) {
    if (!isNotFound(error)) {
      throw error;
    }
  }

  const folderId = await createFolder(settings.google, accessToken, backupFolderName(connection.garageName));
  await admin.from('garage_drive_backup').update({ folder_id: folderId }).eq('garage_id', connection.garageId);
  await uploadFile(settings.google, accessToken, folderId, fileName, bytes);

  return folderId;
}

/**
 * Deletes the backup files that are older than the keep period.
 * A failure here is not a backup failure: the new file is already safe.
 */
async function deleteExpiredFiles(settings: Settings, accessToken: string, folderId: string): Promise<void> {
  try {
    const files = await listFolder(settings.google, accessToken, folderId);
    for (const file of expiredBackupFiles(files, Date.now())) {
      await deleteFile(settings.google, accessToken, file.id);
    }
  } catch (error) {
    console.error('drive-backup: cleanup failed', errorMessage(error));
  }
}

async function sendFailureAlert(connection: Connection, reason: string): Promise<void> {
  const resendKey = Deno.env.get('RESEND_API_KEY');
  const alertEmail = Deno.env.get('DRIVE_BACKUP_ALERT_EMAIL');
  if (!resendKey || !alertEmail) {
    return;
  }

  await fetch(`${RESEND_API}/emails`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: ALERT_FROM,
      to: [alertEmail],
      subject: `Drive backup failed: ${connection.garageName || connection.garageId}`,
      text: `Garage: ${connection.garageName} (${connection.garageId})\nReason: ${reason}\n`,
    }),
  }).catch((error: unknown) => console.error('drive-backup: alert failed', errorMessage(error)));
}

/**
 * Does one backup of one garage and writes the result to the status row.
 * The function throws after it writes a failure, so that the caller gets the reason.
 */
async function runBackup(settings: Settings, admin: SupabaseClient, garageId: string): Promise<BackupResult> {
  const connection = await loadConnection(admin, garageId);
  const startedAt = new Date();

  try {
    const accessToken = await refreshAccessToken(settings.google, connection.refreshToken);
    const bytes = await buildBackupFile(settings, admin, connection);
    const fileName = backupFileName(startedAt);
    const folderId = await uploadToFolder(settings, admin, connection, accessToken, fileName, bytes);
    await deleteExpiredFiles(settings, accessToken, folderId);

    const finishedAt = new Date().toISOString();
    await admin.from('garage_drive_backup').update({
      last_run_at: finishedAt,
      last_status: DriveBackupStatus.Ok,
      last_error: null,
      last_ok_at: finishedAt,
      last_file_name: fileName,
      last_file_bytes: bytes.byteLength,
    }).eq('garage_id', garageId);

    return { fileName, bytes: bytes.byteLength };
  } catch (error) {
    const reason = isConnectionRevoked(error) ? CONNECTION_REVOKED_ERROR : errorMessage(error);
    await admin.from('garage_drive_backup').update({
      last_run_at: new Date().toISOString(),
      last_status: DriveBackupStatus.Error,
      last_error: reason,
    }).eq('garage_id', garageId);
    await sendFailureAlert(connection, reason);

    throw new RequestError(502, reason);
  }
}

async function handleConnect(request: Request, settings: Settings, admin: SupabaseClient): Promise<Response> {
  const { userId, garageId } = await requireGarageAdmin(request, settings, admin);

  /**
   * The browser returns to the app that started the connection.
   * Only an address of our own app is accepted. The address goes into the
   * signed state, thus the callback can trust it.
   */
  const origin = (request.headers.get('Origin') ?? '').replace(/\/$/, '');
  if (!isAllowedOrigin(origin, settings.returnOrigins)) {
    throw new RequestError(400, `return origin not allowed: ${origin || '(none)'}`);
  }

  const state = await signState(
    { garageId, userId, origin, expiresAt: Date.now() + STATE_LIFETIME_MS },
    settings.secret,
  );

  return jsonResponse({ url: consentUrl(settings.google, state) });
}

/**
 * Returns the folder to use: the folder of an earlier connection when the new
 * account can still open it, or a new folder. Thus a person who connects the
 * same account again does not get a second folder.
 */
async function resolveFolder(
  settings: Settings,
  admin: SupabaseClient,
  garageId: string,
  accessToken: string,
): Promise<string> {
  const { data: existing } = await admin
    .from('garage_drive_backup')
    .select('folder_id')
    .eq('garage_id', garageId)
    .maybeSingle();
  const existingFolderId: unknown = existing?.folder_id;
  if (typeof existingFolderId === 'string') {
    try {
      await listFolder(settings.google, accessToken, existingFolderId);
      return existingFolderId;
    } catch {
      /** The account cannot open the old folder. A new folder follows. */
    }
  }

  const garageName = await loadGarageName(admin, garageId);
  return await createFolder(settings.google, accessToken, backupFolderName(garageName));
}

async function saveConnection(
  settings: Settings,
  admin: SupabaseClient,
  garageId: string,
  userId: string,
  code: string,
): Promise<void> {
  const tokens = await exchangeCode(settings.google, code);
  if (tokens.refreshToken === null) {
    throw new Error('Google did not give a refresh token');
  }

  const folderId = await resolveFolder(settings, admin, garageId, tokens.accessToken);
  const { error: rowError } = await admin.from('garage_drive_backup').upsert({
    garage_id: garageId,
    google_email: await accountEmail(settings.google, tokens.accessToken),
    folder_id: folderId,
    connected_by: userId,
    connected_at: new Date().toISOString(),
    last_status: null,
    last_error: null,
  });
  if (rowError) {
    throw new Error(rowError.message);
  }

  const { error: secretError } = await admin.from('garage_drive_backup_secrets').upsert({
    garage_id: garageId,
    refresh_token: tokens.refreshToken,
    updated_at: new Date().toISOString(),
  });
  if (secretError) {
    throw new Error(secretError.message);
  }
}

async function handleCallback(url: URL, settings: Settings, admin: SupabaseClient): Promise<Response> {
  const state = await verifyState(url.searchParams.get('state') ?? '', settings.secret, Date.now());
  if (state === null) {
    return new Response('This link is not valid or it expired. Start the connection again from the app.', {
      status: 400,
    });
  }

  const backTo = (result: string): Response => redirectResponse(`${state.origin}/reports?drive=${result}`);
  const code = url.searchParams.get('code') ?? '';
  if (code === '') {
    /** The person pressed "cancel" on the Google page. */
    return backTo('denied');
  }

  try {
    await saveConnection(settings, admin, state.garageId, state.userId, code);
  } catch (error) {
    console.error('drive-backup: connect failed', errorMessage(error));
    return backTo('error');
  }

  return backTo('connected');
}

async function handleDisconnect(request: Request, settings: Settings, admin: SupabaseClient): Promise<Response> {
  const { garageId } = await requireGarageAdmin(request, settings, admin);
  const { data: secret } = await admin
    .from('garage_drive_backup_secrets')
    .select('refresh_token')
    .eq('garage_id', garageId)
    .maybeSingle();
  const refreshToken: unknown = secret?.refresh_token;
  if (typeof refreshToken === 'string') {
    await revokeToken(settings.google, refreshToken);
  }

  /** The secrets row goes with the status row (on delete cascade). */
  const { error } = await admin.from('garage_drive_backup').delete().eq('garage_id', garageId);
  if (error) {
    throw new Error(error.message);
  }

  return jsonResponse({ ok: true });
}

async function handlePost(request: Request, settings: Settings, admin: SupabaseClient): Promise<Response> {
  const body = await readBody(request);
  const action = readString(body, 'action');

  if (action === DriveBackupAction.Connect) {
    return await handleConnect(request, settings, admin);
  }

  if (action === DriveBackupAction.Disconnect) {
    return await handleDisconnect(request, settings, admin);
  }

  if (action === DriveBackupAction.RunNow) {
    const { garageId } = await requireGarageAdmin(request, settings, admin);
    return jsonResponse(await runBackup(settings, admin, garageId));
  }

  if (action === DriveBackupAction.Run) {
    if (!isSameSecret(request.headers.get(SECRET_HEADER) ?? '', settings.secret)) {
      throw new RequestError(401, 'unauthorized');
    }
    return jsonResponse(await runBackup(settings, admin, readString(body, 'garage_id')));
  }

  throw new RequestError(400, 'unknown action');
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    const settings = readSettings();
    const admin = createClient(settings.supabaseUrl, settings.serviceKey);
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname.endsWith('/callback')) {
      return await handleCallback(url, settings, admin);
    }

    if (request.method === 'POST') {
      return await handlePost(request, settings, admin);
    }

    return jsonResponse({ error: 'method not allowed' }, 405);
  } catch (error) {
    if (error instanceof RequestError) {
      return jsonResponse({ error: error.message }, error.status);
    }

    console.error('drive-backup: failed', errorMessage(error));
    return jsonResponse({ error: errorMessage(error) }, 500);
  }
});
