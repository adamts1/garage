/**
 * This file is the client side of the Google Drive backup of a garage.
 * The Edge Function drive-backup does the work. This file only calls it
 * and reads the status row that the function writes.
 */

import { getClient } from './client';

/**
 * The result of the last backup run.
 * The values are equal to the text in garage_drive_backup.last_status.
 */
export enum DriveBackupStatus {
  Ok = 'ok',
  Error = 'error',
}

/**
 * The operations of the Edge Function that a person can start.
 * supabase/functions/_shared/driveBackup.ts holds the same values.
 */
enum DriveBackupAction {
  Connect = 'connect',
  RunNow = 'run_now',
  Disconnect = 'disconnect',
}

/**
 * The text in lastError when Google refuses the saved permission.
 * supabase/functions/_shared/driveBackup.ts holds the same text.
 */
export const DRIVE_CONNECTION_REVOKED = 'connection_revoked';

export interface DriveBackupState {
  /** The Google account that holds the files, when Google gave it. */
  googleEmail: string | null;
  connectedAt: string;
  lastRunAt: string | null;
  lastStatus: DriveBackupStatus | null;
  lastError: string | null;
  lastOkAt: string | null;
  lastFileName: string | null;
  lastFileBytes: number | null;
}

function toStatus(value: unknown): DriveBackupStatus | null {
  if (value === DriveBackupStatus.Ok) {
    return DriveBackupStatus.Ok;
  }

  if (value === DriveBackupStatus.Error) {
    return DriveBackupStatus.Error;
  }

  return null;
}

async function invokeDriveBackup(action: DriveBackupAction): Promise<Record<string, unknown>> {
  const { data, error } = await getClient().functions.invoke('drive-backup', { body: { action } });
  if (error) {
    /** The function puts the reason in the body. The client error holds only the status. */
    let message: string = error.message ?? 'the Drive backup request failed';
    try {
      const body = await error?.context?.json?.();
      if (typeof body?.error === 'string') {
        message = body.error;
      }
    } catch {
      /** The body is not JSON. The first message stays. */
    }
    throw new Error(message);
  }

  return typeof data === 'object' && data !== null ? { ...data } : {};
}

/**
 * Returns the Drive connection of the current garage, or null when there is none.
 */
export async function getDriveBackupState(): Promise<DriveBackupState | null> {
  const { data, error } = await getClient()
    .from('garage_drive_backup')
    .select('google_email, connected_at, last_run_at, last_status, last_error, last_ok_at, last_file_name, last_file_bytes')
    .maybeSingle();
  if (error) {
    throw error;
  }
  if (!data) {
    return null;
  }

  return {
    googleEmail: data.google_email ?? null,
    connectedAt: data.connected_at,
    lastRunAt: data.last_run_at ?? null,
    lastStatus: toStatus(data.last_status),
    lastError: data.last_error ?? null,
    lastOkAt: data.last_ok_at ?? null,
    lastFileName: data.last_file_name ?? null,
    lastFileBytes: data.last_file_bytes ?? null,
  };
}

/**
 * Returns the Google page where the garage admin gives the permission.
 * The browser must go to this address.
 */
export async function startDriveBackupConnect(): Promise<string> {
  const result = await invokeDriveBackup(DriveBackupAction.Connect);
  if (typeof result.url !== 'string') {
    throw new Error('the server did not return the Google address');
  }

  return result.url;
}

/**
 * Starts a backup now and resolves when the file is in the Drive.
 */
export async function runDriveBackupNow(): Promise<void> {
  await invokeDriveBackup(DriveBackupAction.RunNow);
}

export async function disconnectDriveBackup(): Promise<void> {
  await invokeDriveBackup(DriveBackupAction.Disconnect);
}
