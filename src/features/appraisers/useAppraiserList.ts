/**
 * This file holds the list of appraisers of the business, and its writes.
 * The management page and the picker on a ticket use the same list.
 */

import {
  createAppraiser, isDuplicateAppraiserPhone, listAppraisers, setAppraiserActive, updateAppraiser,
  type Appraiser, type AppraiserInput,
} from '@garage/shared';
import { useCallback, useEffect, useState } from 'react';
import { showError, showErrorKey, showSuccess, useAppDispatch } from '../../store';

export interface AppraiserList {
  /** All the appraisers, also the ones that are not active. */
  appraisers: Appraiser[];
  isLoading: boolean;
  /** Resolves the new appraiser, or null when the save failed. The hook shows why. */
  create: (input: AppraiserInput) => Promise<Appraiser | null>;
  /** Resolves true when the save went through. */
  update: (id: string, input: AppraiserInput) => Promise<boolean>;
  setActive: (appraiser: Appraiser, isActive: boolean) => Promise<boolean>;
}

export function useAppraiserList(): AppraiserList {
  const dispatch = useAppDispatch();
  const [appraisers, setAppraisers] = useState<Appraiser[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const load = useCallback((): void => {
    listAppraisers()
      .then(setAppraisers)
      .catch((error: unknown): void => {
        dispatch(showError(error));
      })
      .finally((): void => setIsLoading(false));
  }, [dispatch]);

  useEffect(load, [load]);

  /** The database keeps one appraiser for one phone. This case has its own text. */
  const showSaveError = useCallback(
    (error: unknown): void => {
      if (isDuplicateAppraiserPhone(error)) {
        dispatch(showErrorKey('appraisers.errors.phoneTaken'));
        return;
      }
      dispatch(showError(error));
    },
    [dispatch],
  );

  const create = useCallback(
    async (input: AppraiserInput): Promise<Appraiser | null> => {
      try {
        const appraiser: Appraiser = await createAppraiser(input);
        dispatch(showSuccess('appraisers.created'));
        load();
        return appraiser;
      } catch (error) {
        showSaveError(error);
        return null;
      }
    },
    [dispatch, load, showSaveError],
  );

  const update = useCallback(
    async (id: string, input: AppraiserInput): Promise<boolean> => {
      try {
        await updateAppraiser(id, input);
        dispatch(showSuccess('appraisers.updated'));
        load();
        return true;
      } catch (error) {
        showSaveError(error);
        return false;
      }
    },
    [dispatch, load, showSaveError],
  );

  const setActive = useCallback(
    async (appraiser: Appraiser, isActive: boolean): Promise<boolean> => {
      try {
        await setAppraiserActive(appraiser.id, isActive);
        dispatch(showSuccess(isActive ? 'appraisers.activated' : 'appraisers.deactivated'));
        load();
        return true;
      } catch (error) {
        dispatch(showError(error));
        return false;
      }
    },
    [dispatch, load],
  );

  return { appraisers, isLoading, create, update, setActive };
}
