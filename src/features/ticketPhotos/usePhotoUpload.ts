/**
 * This file holds the photo writes of the web ticket page: add photos and delete a photo.
 * Photos are their own table and their own files. Thus they save at once, and
 * they are not a part of the draft that the save button writes.
 */

import {
  deleteTicketPhoto, hasPhotoStages, isPhotoLimitError, photoLimit, PhotoStage, remainingPhotos, uploadTicketPhoto,
  type PhotoFileBlob, type TicketKind, type TicketPhoto,
} from '@garage/shared';
import { useCallback, useRef, useState } from 'react';
import { showError, showErrorKey, showInfo, useAppDispatch, useConfirm } from '../../store';
import { compressPhoto, UnreadablePhotoError } from './compressPhoto';

/** The number of photos of each stage that are on their way up. */
type WaitingCounts = Record<PhotoStage, number>;

const NONE_WAITING: WaitingCounts = {
  [PhotoStage.Damage]: 0,
  [PhotoStage.Repair]: 0,
};

export interface PhotoUploadOptions {
  ticketKey: string;
  /** The kind of the ticket. It decides the limit, and whether the stages count alone. */
  kind: TicketKind | undefined;
  /** The photos that the ticket holds now. */
  photos: readonly TicketPhoto[];
  /** Called after each write, so the page reads the list again. */
  onChanged: () => void;
}

export interface PhotoUpload {
  /** How many photos of this group are on their way up. */
  waitingIn: (stage: PhotoStage) => number;
  /** How many more photos this group takes. The photos on their way up count also. */
  remainingIn: (stage: PhotoStage) => number;
  addPhotos: (files: File[], stage: PhotoStage) => void;
  /** Asks first. Resolves true when the photo is deleted. */
  removePhoto: (photo: TicketPhoto) => Promise<boolean>;
}

export function usePhotoUpload({ ticketKey, kind, photos, onChanged }: PhotoUploadOptions): PhotoUpload {
  const dispatch = useAppDispatch();
  const confirm = useConfirm();
  const [waiting, setWaiting] = useState<WaitingCounts>(NONE_WAITING);
  /**
   * The uploads run one after the other, also when the person selects files a
   * second time before the first files are up. Each call joins the end of this chain.
   */
  const chain = useRef<Promise<void>>(Promise.resolve());

  const hasStages: boolean = hasPhotoStages(kind);
  const limit: number = photoLimit(kind);

  const waitingIn = useCallback(
    (stage: PhotoStage): number => {
      if (!hasStages) {
        return waiting[PhotoStage.Damage] + waiting[PhotoStage.Repair];
      }

      return waiting[stage];
    },
    [hasStages, waiting],
  );

  const remainingIn = useCallback(
    (stage: PhotoStage): number => remainingPhotos(photos, kind, stage, waitingIn(stage)),
    [kind, photos, waitingIn],
  );

  const changeWaiting = useCallback((stage: PhotoStage, change: number): void => {
    setWaiting((previous: WaitingCounts): WaitingCounts => ({
      ...previous,
      [stage]: Math.max(0, previous[stage] + change),
    }));
  }, []);

  const sayGroupIsFull = useCallback((): void => {
    dispatch(showErrorKey(hasStages ? 'ticket.photoUpload.stageFull' : 'ticket.photoUpload.full', { count: limit }));
  }, [dispatch, hasStages, limit]);

  /**
   * Uploads one file. Returns false when the files after it must not go up:
   * the group is full, or the upload failed.
   */
  const uploadOne = useCallback(
    async (file: File, stage: PhotoStage): Promise<boolean> => {
      try {
        const photo: PhotoFileBlob = await compressPhoto(file);
        await uploadTicketPhoto(ticketKey, photo, { kind, stage });
        onChanged();
        return true;
      } catch (error) {
        /** One file that the browser cannot read does not stop the other files. */
        if (error instanceof UnreadablePhotoError) {
          dispatch(showErrorKey('ticket.photoUpload.unreadable', { name: error.fileName }));
          return true;
        }
        if (isPhotoLimitError(error)) {
          sayGroupIsFull();
          return false;
        }
        dispatch(showError(error));
        return false;
      }
    },
    [dispatch, kind, onChanged, sayGroupIsFull, ticketKey],
  );

  const uploadAll = useCallback(
    async (files: File[], stage: PhotoStage): Promise<void> => {
      let canContinue = true;

      for (const file of files) {
        if (canContinue) {
          canContinue = await uploadOne(file, stage);
        }
        changeWaiting(stage, -1);
      }
    },
    [changeWaiting, uploadOne],
  );

  const addPhotos = useCallback(
    (files: File[], stage: PhotoStage): void => {
      const room: number = remainingIn(stage);
      if (room === 0) {
        sayGroupIsFull();
        return;
      }

      /** Only as many as the group still takes. The message tells how many did not go in. */
      const accepted: File[] = files.slice(0, room);
      if (accepted.length < files.length) {
        dispatch(showInfo('ticket.photoUpload.someSkipped', { added: accepted.length, count: limit }));
      }

      changeWaiting(stage, accepted.length);
      chain.current = chain.current.then((): Promise<void> => uploadAll(accepted, stage));
    },
    [changeWaiting, dispatch, limit, remainingIn, sayGroupIsFull, uploadAll],
  );

  const removePhoto = useCallback(
    async (photo: TicketPhoto): Promise<boolean> => {
      /** A photo is the only record of how the car looked. Thus the page asks first. */
      const isConfirmed: boolean = await confirm({
        titleKey: 'ticket.photoUpload.deleteTitle',
        bodyKey: 'ticket.photoUpload.deleteBody',
        danger: true,
      });
      if (!isConfirmed) {
        return false;
      }

      try {
        await deleteTicketPhoto(photo);
        onChanged();
        return true;
      } catch (error) {
        dispatch(showError(error));
        return false;
      }
    },
    [confirm, dispatch, onChanged],
  );

  return { waitingIn, remainingIn, addPhotos, removePhoto };
}
