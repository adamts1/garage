/**
 * This file makes a photo small enough for an upload, in the browser.
 * A photo from a phone camera is 2 to 4 megabytes. A ticket needs about a tenth of that.
 * The size and the quality are in @garage/shared (photoRules.ts), the same as on the phone.
 */

import { fitWithin, PHOTO_JPEG_QUALITY, type PhotoFileBlob, type PixelSize } from '@garage/shared';

/**
 * The browser cannot read the file as an image.
 * For example, Chrome does not read the HEIC files of an iPhone.
 */
export class UnreadablePhotoError extends Error {
  readonly fileName: string;

  constructor(fileName: string) {
    super(`the browser cannot read ${fileName} as an image`);
    this.name = 'UnreadablePhotoError';
    this.fileName = fileName;
  }
}

/**
 * Reads the pixels of the file. The option turns the photo as its EXIF data says.
 * Without it, a photo that was taken with the phone on its side arrives on its side.
 */
async function readBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new UnreadablePhotoError(file.name);
  }
}

function drawToJpeg(bitmap: ImageBitmap, size: PixelSize, fileName: string): Promise<Blob> {
  const canvas: HTMLCanvasElement = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;

  const context: CanvasRenderingContext2D | null = canvas.getContext('2d');
  if (!context) {
    throw new UnreadablePhotoError(fileName);
  }
  context.drawImage(bitmap, 0, 0, size.width, size.height);

  return new Promise<Blob>((resolve, reject): void => {
    canvas.toBlob(
      (blob: Blob | null): void => {
        if (blob) {
          resolve(blob);
          return;
        }
        reject(new UnreadablePhotoError(fileName));
      },
      'image/jpeg',
      PHOTO_JPEG_QUALITY,
    );
  });
}

/** The photo as a JPEG with its longest side at the upload size or below it. */
export async function compressPhoto(file: File): Promise<PhotoFileBlob> {
  const bitmap: ImageBitmap = await readBitmap(file);

  try {
    const size: PixelSize = fitWithin({ width: bitmap.width, height: bitmap.height });
    const blob: Blob = await drawToJpeg(bitmap, size, file.name);

    return { blob, mime: 'image/jpeg', ext: 'jpg' };
  } finally {
    /** The bitmap holds the full-size pixels in memory until it is closed. */
    bitmap.close();
  }
}
