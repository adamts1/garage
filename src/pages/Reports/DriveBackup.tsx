/**
 * This screen connects the garage to the Google Drive of its owner
 * and shows the result of the last backup.
 * The server does the backup each night. This screen starts nothing by itself.
 */

import {
  DRIVE_CONNECTION_REVOKED,
  DriveBackupStatus,
  disconnectDriveBackup,
  getDriveBackupState,
  runDriveBackupNow,
  startDriveBackupConnect,
  type DriveBackupState,
} from '@garage/shared';
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { Pill, type PillTone } from '../../components/Pill';
import { IconLayers } from '../../icons';
import { showError, showSuccess, useAppDispatch, useBusyRun, useConfirm } from '../../store';

const BYTES_PER_KILOBYTE = 1024;

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  const day = date.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const time = date.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });

  return `${day}, ${time}`;
}

function formatSize(bytes: number): string {
  const kilobytes = bytes / BYTES_PER_KILOBYTE;
  if (kilobytes < BYTES_PER_KILOBYTE) {
    return `${kilobytes.toFixed(1)} KB`;
  }

  return `${(kilobytes / BYTES_PER_KILOBYTE).toFixed(1)} MB`;
}

function statusTone(state: DriveBackupState): PillTone {
  if (state.lastStatus === DriveBackupStatus.Ok) {
    return 'ok';
  }

  if (state.lastStatus === DriveBackupStatus.Error) {
    return 'danger';
  }

  return 'neutral';
}

function statusLabelKey(state: DriveBackupState): string {
  if (state.lastStatus === null) {
    return 'driveBackup.status.none';
  }

  return `driveBackup.status.${state.lastStatus}`;
}

export default function DriveBackup(): ReactElement {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const run = useBusyRun();
  const confirm = useConfirm();

  /** Undefined while the first read is in progress. Null when the garage has no connection. */
  const [state, setState] = useState<DriveBackupState | null | undefined>(undefined);

  const load = useCallback(async (): Promise<void> => {
    try {
      setState(await getDriveBackupState());
    } catch (error) {
      dispatch(showError(error));
    }
  }, [dispatch]);

  useEffect(() => {
    void load();
  }, [load]);

  const connect = async (): Promise<void> => {
    try {
      const url = await run('busy.connectingDrive', startDriveBackupConnect);
      /** The Google page replaces the app. Google sends the browser back to the reports page. */
      window.location.assign(url);
    } catch (error) {
      dispatch(showError(error));
    }
  };

  const backUpNow = async (): Promise<void> => {
    try {
      await run('busy.backingUpToDrive', runDriveBackupNow);
      dispatch(showSuccess('driveBackup.backedUp'));
    } catch (error) {
      dispatch(showError(error));
    } finally {
      /** The server writes the result in the two cases, thus the screen reads it again. */
      void load();
    }
  };

  const disconnect = async (): Promise<void> => {
    const isConfirmed = await confirm({ bodyKey: 'driveBackup.confirmDisconnect' });
    if (!isConfirmed) {
      return;
    }

    try {
      await run('busy.disconnectingDrive', disconnectDriveBackup);
      dispatch(showSuccess('driveBackup.disconnected'));
      void load();
    } catch (error) {
      dispatch(showError(error));
    }
  };

  const isRevoked = state?.lastError === DRIVE_CONNECTION_REVOKED;

  return (
    <div className="bkx">
      <section className="card bkx-card">
        <header className="bkx-card-head">
          <span className="bkx-card-icon"><IconLayers /></span>
          <div>
            <h3>{t('driveBackup.title')}</h3>
            <p className="bkx-sub">{t('driveBackup.explain')}</p>
          </div>
        </header>

        {state === null && (
          <>
            <p className="bkx-sub">{t('driveBackup.notConnected')}</p>
            <div className="bkx-card-foot">
              <Button variant="primary" onClick={() => void connect()}>{t('driveBackup.connect')}</Button>
            </div>
          </>
        )}

        {state && (
          <>
            <dl className="drv-facts">
              <dt>{t('driveBackup.fields.account')}</dt>
              <dd dir="ltr">{state.googleEmail ?? '-'}</dd>

              <dt>{t('driveBackup.fields.status')}</dt>
              <dd><Pill tone={statusTone(state)}>{t(statusLabelKey(state))}</Pill></dd>

              <dt>{t('driveBackup.fields.lastOk')}</dt>
              <dd dir="ltr">{state.lastOkAt ? formatDateTime(state.lastOkAt) : '-'}</dd>

              <dt>{t('driveBackup.fields.lastFile')}</dt>
              <dd dir="ltr">
                {state.lastFileName ?? '-'}
                {state.lastFileBytes !== null && ` (${formatSize(state.lastFileBytes)})`}
              </dd>
            </dl>

            {state.lastStatus === DriveBackupStatus.Error && (
              <p className="bkx-warning" dir="auto">
                {isRevoked ? t('driveBackup.revoked') : t('driveBackup.failed', { error: state.lastError ?? '' })}
              </p>
            )}

            <div className="bkx-card-foot">
              {isRevoked
                ? <Button variant="primary" onClick={() => void connect()}>{t('driveBackup.reconnect')}</Button>
                : <Button variant="primary" onClick={() => void backUpNow()}>{t('driveBackup.backUpNow')}</Button>}
              <Button onClick={() => void disconnect()}>{t('driveBackup.disconnect')}</Button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
