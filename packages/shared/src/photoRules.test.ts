import { describe, expect, it } from 'vitest';
import {
  BODY_SHOP_STAGE_PHOTO_LIMIT, fitWithin, hasPhotoStages, MECHANICS_PHOTO_LIMIT, photoLimit, photosInGroup,
  PhotoStage, photoStageOf, remainingPhotos,
} from './photoRules';
import { TicketKind } from './ticketKind';

interface StagedPhoto {
  id: string;
  stage: PhotoStage;
}

const photosOf = (stage: PhotoStage, count: number): StagedPhoto[] =>
  Array.from({ length: count }, (_: unknown, index: number): StagedPhoto => ({ id: `${stage}-${index}`, stage }));

describe('the stage of a stored photo', () => {
  it('keeps the values of the database', () => {
    expect(photoStageOf('damage')).toBe(PhotoStage.Damage);
    expect(photoStageOf('repair')).toBe(PhotoStage.Repair);
  });

  it('reads a photo from before the stages as a damage photo', () => {
    expect(photoStageOf(undefined)).toBe(PhotoStage.Damage);
    expect(photoStageOf(null)).toBe(PhotoStage.Damage);
    expect(photoStageOf('other')).toBe(PhotoStage.Damage);
  });
});

describe('the photo limit of a mechanics ticket', () => {
  it('is 2 photos for the ticket, as before the kinds existed', () => {
    expect(MECHANICS_PHOTO_LIMIT).toBe(2);
    expect(photoLimit(TicketKind.Mechanics)).toBe(2);
    expect(photoLimit(undefined)).toBe(2);
  });

  it('has no groups', () => {
    expect(hasPhotoStages(TicketKind.Mechanics)).toBe(false);
    expect(hasPhotoStages(undefined)).toBe(false);
  });

  it('counts all the photos of the ticket together', () => {
    const photos: StagedPhoto[] = [...photosOf(PhotoStage.Damage, 1), ...photosOf(PhotoStage.Repair, 1)];

    expect(photosInGroup(photos, TicketKind.Mechanics, PhotoStage.Damage)).toHaveLength(2);
    expect(remainingPhotos(photos, TicketKind.Mechanics, PhotoStage.Damage)).toBe(0);
  });

  it('takes one more photo when it holds one', () => {
    expect(remainingPhotos(photosOf(PhotoStage.Damage, 1), TicketKind.Mechanics, PhotoStage.Damage)).toBe(1);
  });
});

describe('the photo limit of a body-shop ticket', () => {
  it('is 10 photos in each stage', () => {
    expect(BODY_SHOP_STAGE_PHOTO_LIMIT).toBe(10);
    expect(photoLimit(TicketKind.BodyShop)).toBe(10);
    expect(hasPhotoStages(TicketKind.BodyShop)).toBe(true);
  });

  it('counts each stage alone', () => {
    const photos: StagedPhoto[] = [...photosOf(PhotoStage.Damage, 10), ...photosOf(PhotoStage.Repair, 3)];

    expect(remainingPhotos(photos, TicketKind.BodyShop, PhotoStage.Damage)).toBe(0);
    expect(remainingPhotos(photos, TicketKind.BodyShop, PhotoStage.Repair)).toBe(7);
  });

  it('still takes 10 repair photos when the damage stage is full', () => {
    expect(remainingPhotos(photosOf(PhotoStage.Damage, 10), TicketKind.BodyShop, PhotoStage.Repair)).toBe(10);
  });

  it('counts the photos that are on their way up', () => {
    expect(remainingPhotos(photosOf(PhotoStage.Damage, 6), TicketKind.BodyShop, PhotoStage.Damage, 3)).toBe(1);
    expect(remainingPhotos(photosOf(PhotoStage.Damage, 6), TicketKind.BodyShop, PhotoStage.Damage, 4)).toBe(0);
  });

  it('is never below zero for a ticket that holds more than the limit', () => {
    expect(remainingPhotos(photosOf(PhotoStage.Damage, 12), TicketKind.BodyShop, PhotoStage.Damage)).toBe(0);
  });
});

describe('the size of an uploaded photo', () => {
  it('makes the long side 1600 pixels and keeps the shape', () => {
    expect(fitWithin({ width: 4000, height: 3000 })).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin({ width: 3000, height: 4000 })).toEqual({ width: 1200, height: 1600 });
  });

  it('leaves a small photo as it is', () => {
    expect(fitWithin({ width: 800, height: 600 })).toEqual({ width: 800, height: 600 });
    expect(fitWithin({ width: 1600, height: 900 })).toEqual({ width: 1600, height: 900 });
  });

  it('keeps each side at one pixel or more', () => {
    expect(fitWithin({ width: 16000, height: 2 })).toEqual({ width: 1600, height: 1 });
  });
});
