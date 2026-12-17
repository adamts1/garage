/**
 * This file holds the photo writes of a worker on the web: make the square,
 * upload it, and take a photo away. The staff screen applies the choice of a
 * form when the row is saved. The sidebar picks a file for the signed-in
 * person and uploads it at once.
 */

import {
  errorMessage, getCurrentGarage, removeWorkerAvatar, uploadWorkerAvatar, type AvatarFile, type Worker,
} from '@garage/shared';
import { useCallback, useState } from 'react';
import { showError, showErrorKey, showSuccess, useAppDispatch } from '../../store';
import { UnreadablePhotoError } from '../ticketPhotos/compressPhoto';
import { PhotoChange, type PhotoDraft } from './photoDraft';
import { resizeAvatar } from './resizeAvatar';

export interface AvatarUpload {
  /** Opens the file picker. Resolves when the photo is up, or when the person cancels. */
  pick: (worker: Pick<Worker, 'id' | 'name'>) => Promise<void>;
  /**
   * Writes the choice of a form: a new file goes up, a removal takes the
   * photo away, Keep does nothing. Resolves true when the row matches the
   * choice. The caller shows its own success message for the whole save.
   */
  apply: (worker: Pick<Worker, 'id'>, draft: PhotoDraft) => Promise<boolean>;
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

/** The photo write of a choice. Keep is not a write, so it is not here. */
async function writeChoice(worker: Pick<Worker, 'id'>, garageId: string, draft: PhotoDraft): Promise<void> {
  if (draft.change === PhotoChange.Replace && draft.file) {
    const square: AvatarFile = await resizeAvatar(draft.file);
    await uploadWorkerAvatar(worker, garageId, square);
    return;
  }

  if (draft.change === PhotoChange.Remove) {
    await removeWorkerAvatar(worker, garageId);
  }
}

export function useAvatarUpload(): AvatarUpload {
  const dispatch = useAppDispatch();
  const [busy, setBusy] = useState(false);

  const reportError = useCallback(
    (error: unknown): void => {
      if (error instanceof UnreadablePhotoError) {
        dispatch(showErrorKey('workers.avatar.unreadable'));
        return;
      }

      dispatch(showError(new Error(errorMessage(error))));
    },
    [dispatch],
  );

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
        reportError(error);
      } finally {
        setBusy(false);
      }
    },
    [busy, dispatch, reportError],
  );

  const apply = useCallback(
    async (worker: Pick<Worker, 'id'>, draft: PhotoDraft): Promise<boolean> => {
      if (draft.change === PhotoChange.Keep) {
        return true;
      }

      const garageId: string | undefined = getCurrentGarage()?.id;
      if (!garageId) {
        return false;
      }

      setBusy(true);
      try {
        await writeChoice(worker, garageId, draft);
        return true;
      } catch (error) {
        reportError(error);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [reportError],
  );

  return { pick, apply, busy };

}
