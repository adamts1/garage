/**
 * This file holds the rules of ticket photos: the stages, the limits and the size of an upload.
 * All the numbers are here, so the camera button, the upload and the message agree.
 * The database has the same limits in the trigger enforce_ticket_photo_limit, and it is the guard.
 */

import { TicketKind } from './ticketKind';

/**
 * The group of a photo. The value is equal to ticket_photos.stage in the database.
 * Only a body-shop ticket shows the two groups. The appraiser sees the damage photos only.
 */
export enum PhotoStage {
  /** The car when it arrives. */
  Damage = 'damage',
  /** The car after the work. */
  Repair = 'repair',
}

/** The stages in the order that the screens show them. */
export const PHOTO_STAGES: readonly PhotoStage[] = [PhotoStage.Damage, PhotoStage.Repair];

/** A photo from before the stages existed is a damage photo, as the database default says. */
export function photoStageOf(value: unknown): PhotoStage {
  if (value === PhotoStage.Repair) {
    return PhotoStage.Repair;
  }

  return PhotoStage.Damage;
}

/**
 * A mechanics ticket holds 2 photos. This is what one WhatsApp message to the
 * customer carries before the links hide the price below them.
 */
export const MECHANICS_PHOTO_LIMIT = 2;

/** A body-shop ticket holds this many photos in each stage. Each stage has its own count. */
export const BODY_SHOP_STAGE_PHOTO_LIMIT = 10;

/**
 * The longest side of an uploaded photo, in pixels, and its JPEG quality.
 * A photo of a dent does not need the 12 megapixels of the camera, and the worker
 * is often on a cellular connection. These values give a file of 300 to 500 KB.
 */
export const PHOTO_MAX_EDGE = 1600;
export const PHOTO_JPEG_QUALITY = 0.7;

/** A body-shop ticket keeps its photos in two groups. Each other ticket has one group. */
export function hasPhotoStages(kind: TicketKind | undefined): boolean {
  return kind === TicketKind.BodyShop;
}

/** How many photos a ticket of this kind can hold in the group of one new photo. */
export function photoLimit(kind: TicketKind | undefined): number {
  if (hasPhotoStages(kind)) {
    return BODY_SHOP_STAGE_PHOTO_LIMIT;
  }

  return MECHANICS_PHOTO_LIMIT;
}

/**
 * The photos that count against the limit for a new photo of this stage.
 * A body-shop ticket counts each stage alone. Each other ticket counts all its photos together.
 */
export function photosInGroup<Photo extends { stage: PhotoStage }>(
  photos: readonly Photo[],
  kind: TicketKind | undefined,
  stage: PhotoStage,
): Photo[] {
  if (!hasPhotoStages(kind)) {
    return [...photos];
  }

  return photos.filter((photo: Photo): boolean => photo.stage === stage);
}

/**
 * How many more photos the group takes. `waiting` is the number of photos of
 * this group that are on their way up. The result is never below zero: a ticket
 * from before the limit can hold more photos than the limit, and it takes no new photo.
 */
export function remainingPhotos(
  photos: readonly { stage: PhotoStage }[],
  kind: TicketKind | undefined,
  stage: PhotoStage,
  waiting: number = 0,
): number {
  const used: number = photosInGroup(photos, kind, stage).length + waiting;

  return Math.max(0, photoLimit(kind) - used);
}

/** A size in pixels. */
export interface PixelSize {
  width: number;
  height: number;
}

/**
 * The size of a photo after it is made small enough for an upload.
 * The longest side becomes `maxEdge` and the shape stays. A photo that is
 * already small stays as it is: a small photo made larger is a larger upload.
 */
export function fitWithin(size: PixelSize, maxEdge: number = PHOTO_MAX_EDGE): PixelSize {
  const longest: number = Math.max(size.width, size.height);
  if (longest <= maxEdge) {
    return { width: size.width, height: size.height };
  }

  const scale: number = maxEdge / longest;

  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}
