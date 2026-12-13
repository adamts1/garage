/* A ticket's photos: loading them, adding them, deleting them.

   Photos are their own table and their own bytes, so they save on their own too —
   uploading is immediate and never rides along on the ticket's dirty/save flow.

   This is a controller hook, not a data hook: the alerts live here rather than in
   PhotosTab because every one of them reports on an OS-level step — a permission
   the user declined, a camera that returned nothing, an upload that timed out —
   and the message belongs next to the step that failed. What comes back is a
   list and three functions, which leaves PhotosTab purely presentational. */

import { useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useTranslation } from 'react-i18next';
import {
  deleteTicketPhoto, hasPhotoStages, isPhotoLimitError, listTicketPhotos, PHOTO_JPEG_QUALITY, PHOTO_MAX_EDGE,
  photoLimit, PhotoStage, remainingPhotos, uploadTicketPhoto,
  type PhotoFileBase64, type TicketKind, type TicketPhoto,
} from '@garage/shared';

/**
 * Makes a photo small enough for an upload. The numbers are in @garage/shared (photoRules.ts).
 *
 * The quality is compression and not size: it encodes again the 12 megapixels of the camera,
 * and the file is still 2 to 4 megabytes. On the wifi of a garage that is 10 to 30 seconds
 * for each photo. Thus the photo is made smaller first.
 *
 * The resize makes a photo smaller only. A small photo that is made larger is a larger upload.
 */
const shrink = async (asset: ImagePicker.ImagePickerAsset): Promise<PhotoFileBase64> => {
  const context = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > PHOTO_MAX_EDGE) {
    context.resize(asset.width >= asset.height ? { width: PHOTO_MAX_EDGE } : { height: PHOTO_MAX_EDGE });
  }
  const image = await context.renderAsync();
  /**
   * The base64 text is made here and not by the picker. The picker encodes the
   * full-size original, which is 4 megabytes of text for a photo that is not used.
   */
  const out = await image.saveAsync({ format: SaveFormat.JPEG, compress: PHOTO_JPEG_QUALITY, base64: true });

  return { base64: out.base64 ?? '', mime: 'image/jpeg', ext: 'jpg' };
};

/** Where a new photo comes from. */
export enum PhotoSource {
  Camera = 'camera',
  Library = 'library',
}

/** A photo that the person selected and that is not in the database yet. */
export interface WaitingPhoto {
  /** The local file. The grid shows it while the upload runs. */
  uri: string;
  stage: PhotoStage;
  asset: ImagePicker.ImagePickerAsset;
}

/**
 * @param kind The kind of the ticket. It decides the limit, and whether the photos are in two groups.
 */
export function useTicketPhotos(ticketKey: string, kind?: TicketKind) {
  const { t } = useTranslation();

  const [photos, setPhotos] = useState<TicketPhoto[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  /**
   * The photos that wait for their upload, in order. The grid shows them at once.
   * An upload takes a second or two, and a tile that appears immediately tells
   * the worker that the camera took the photo.
   */
  const [waiting, setWaiting] = useState<WaitingPhoto[]>([]);
  /**
   * The same list for the code that uploads. The upload loop runs across
   * renders, so it reads the list from a ref and not from the state of one render.
   */
  const queue = useRef<WaitingPhoto[]>([]);
  const isUploadRunning = useRef<boolean>(false);
  /** The kind of the ticket for the upload loop. The ticket can load after the first render. */
  const kindRef = useRef<TicketKind | undefined>(kind);
  kindRef.current = kind;

  useEffect(() => {
    if (!ticketKey) return;
    let alive = true;
    setLoading(true);
    listTicketPhotos(ticketKey)
      .then((p) => alive && setPhotos(p))
      .catch(() => alive && setPhotos([])) // an empty gallery beats blocking the screen
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [ticketKey]);

  const hasStages: boolean = hasPhotoStages(kind);
  const limit: number = photoLimit(kind);

  const waitingIn = (stage: PhotoStage): number => {
    if (!hasStages) {
      return waiting.length;
    }

    return waiting.filter((photo: WaitingPhoto): boolean => photo.stage === stage).length;
  };

  /**
   * How many more photos the group of this stage takes. The photos that wait for
   * their upload count also, so the worker cannot select more than the group holds.
   * The database enforces the limit. This number lets the screen say so before the camera opens.
   */
  const remainingIn = (stage: PhotoStage): number => remainingPhotos(photos, kind, stage, waitingIn(stage));

  const sayGroupIsFull = (): void => {
    Alert.alert(
      t('ticket.photos.limitTitle'),
      hasPhotoStages(kindRef.current)
        ? t('ticket.photos.stageLimitBody', { count: photoLimit(kindRef.current) })
        : t('ticket.photos.limitBody', { count: photoLimit(kindRef.current) }),
    );
  };

  const setQueue = (next: WaitingPhoto[]): void => {
    queue.current = next;
    setWaiting(next);
  };

  /**
   * Uploads the photos of the queue one at a time. Parallel uploads on the wifi
   * of a garage end in timeouts. The camera stays free while this runs: a new
   * photo joins the end of the queue.
   */
  const runUploads = async (): Promise<void> => {
    if (isUploadRunning.current) {
      return;
    }
    isUploadRunning.current = true;
    setUploading(true);

    try {
      while (queue.current.length > 0) {
        const next: WaitingPhoto = queue.current[0];
        const file: PhotoFileBase64 = await shrink(next.asset);

        if (file.base64) {
          const photo: TicketPhoto = await uploadTicketPhoto(ticketKey, file, { kind: kindRef.current, stage: next.stage });
          /** Each photo appears when it lands, and its placeholder goes at the same time. */
          setPhotos((prev) => [...prev, photo]);
        }
        setQueue(queue.current.filter((photo: WaitingPhoto): boolean => photo !== next));
      }
    } catch (e: any) {
      /**
       * The limit refused the photo: the count before the upload, or the trigger
       * when a second device filled the group. This is not an upload failure.
       */
      if (isPhotoLimitError(e)) {
        sayGroupIsFull();
      } else {
        Alert.alert(t('ticket.photos.uploadFailed'), e?.message ?? t('ticket.photos.uploadFailedBody'));
      }
      /**
       * The photos that are left did not go up, and the message said so.
       * A tile that shows an upload forever tells the worker the opposite.
       */
      setQueue([]);
    } finally {
      isUploadRunning.current = false;
      setUploading(false);
    }
  };

  const add = async (from: PhotoSource, stage: PhotoStage = PhotoStage.Damage): Promise<void> => {
    const room: number = remainingIn(stage);
    if (room === 0) {
      sayGroupIsFull();
      return;
    }

    const permission =
      from === PhotoSource.Camera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      Alert.alert(
        t('ticket.photos.permissionTitle'),
        from === PhotoSource.Camera ? t('ticket.photos.cameraPermission') : t('ticket.photos.libraryPermission'),
      );
      return;
    }

    const result =
      from === PhotoSource.Camera
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: PHOTO_JPEG_QUALITY })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: PHOTO_JPEG_QUALITY,
            allowsMultipleSelection: room > 1,
            /**
             * Only as many as the group still takes. The picker refuses one more,
             * and not the upload, which is one photo too late.
             */
            selectionLimit: room,
          });
    if (result.canceled) return;

    const chosen: WaitingPhoto[] = result.assets
      .slice(0, room)
      .map((asset: ImagePicker.ImagePickerAsset): WaitingPhoto => ({ uri: asset.uri, stage, asset }));

    setQueue([...queue.current, ...chosen]);
    void runUploads();
  };

  /** Asks first — a photo is the only record of what the car looked like on arrival. */
  const confirmRemove = (photo: TicketPhoto, onRemoved?: () => void) => {
    const remove = async () => {
      try {
        await deleteTicketPhoto(photo);
        setPhotos((prev) => prev.filter((x) => x.id !== photo.id));
        onRemoved?.();
      } catch (e: any) {
        Alert.alert(t('ticket.photos.deleteFailed'), e?.message ?? t('ticket.photos.deleteFailedBody'));
      }
    };
    Alert.alert(t('ticket.photos.deleteTitle'), t('ticket.photos.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.delete'), style: 'destructive', onPress: () => void remove() },
    ]);
  };

  return {
    photos, waiting, loading, uploading, hasStages, limit, remainingIn, add, confirmRemove,
  };
}

export type TicketPhotos = ReturnType<typeof useTicketPhotos>;
