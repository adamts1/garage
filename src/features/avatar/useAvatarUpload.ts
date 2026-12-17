/**
 * This file holds the photo writes of a worker on the web: pick a file, make
 * the square, upload it, and take a photo away. The staff screen uses it for
 * each worker, the sidebar for the signed-in person.
 */

import {
  errorMessage, getCurrentGarage, removeWorkerAvatar, uploadWorkerAvatar, type AvatarFile, type Worker,
} from '@garage/shared';
import { useCallback, useState } from 'react';
import { showError, showErrorKey, showSuccess, useAppDispatch, useConfirm } from '../../store';
import { UnreadablePhotoError } from '../ticketPhotos/compressPhoto';
import { resizeAvatar } from './resizeAvatar';

export interface AvatarUpload {
  /** Opens the file picker. Resolves when the photo is up, or when the person cancels. */
  pick: (worker: Pick<Worker, 'id' | 'name'>) => Promise<void>;
  /** Asks first. Resolves true when the photo is gone. */
  remove: (worker: Pick<Worker, 'id' | 'name'>) => Promise<boolean>;
  busy: boolean;
}

/**
 * A file input that is not in the page. A click on an avatar opens the
 * system picker; the input itself has nothing to show.
 */
function pickImageFile(): Promise<File | null> {
  return new Promise<File | null>((resolve): void => {
    const input: HTMLInputElement = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = (): void => {
      resolve(input.files?.[0] ?? null);
    };
    /* A closed picker fires no change event. The focus comes back to the
       window, and that is the moment to resolve with nothing. */
    window.addEventListener('focus', (): void => {
      setTimeout((): void => resolve(input.files?.[0] ?? null), 300);
    }, { once: true });
    input.click();
  });
}

export function useAvatarUpload(): AvatarUpload {
  const dispatch = useAppDispatch();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);

  const pick = useCallback(
    async (worker: Pick<Worker, 'id' | 'name'>): Promise<void> => {
      const garageId: string | undefined = getCurrentGarage()?.id;
      if (!garageId || busy) {
        return;
      }

      const file: File | null = await pickImageFile();
      if (!file) {
        return;
      }

      setBusy(true);
      try {
        const square: AvatarFile = await resizeAvatar(file);
        await uploadWorkerAvatar(worker, garageId, square);
        dispatch(showSuccess('workers.avatar.uploaded'));
      } catch (error) {
        if (error instanceof UnreadablePhotoError) {
          dispatch(showErrorKey('workers.avatar.unreadable'));
        } else {
          dispatch(showError(new Error(errorMessage(error))));
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, dispatch],
  );

  const remove = useCallback(
    async (worker: Pick<Worker, 'id' | 'name'>): Promise<boolean> => {
      const garageId: string | undefined = getCurrentGarage()?.id;
      if (!garageId) {
        return false;
      }

      const isConfirmed: boolean = await confirm({
        bodyKey: 'workers.avatar.removeConfirm',
        values: { name: worker.name },
        danger: true,
      });
      if (!isConfirmed) {
        return false;
      }

      setBusy(true);
      try {
        await removeWorkerAvatar(worker, garageId);
        dispatch(showSuccess('workers.avatar.removed'));
        return true;
      } catch (error) {
        dispatch(showError(new Error(errorMessage(error))));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [confirm, dispatch],
  );

  return { pick, remove, busy };
}
