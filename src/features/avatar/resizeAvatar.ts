/**
 * This file makes the square photo of a worker in the browser: the largest
 * centred square of the picture, at the avatar size, as WebP. Safari before
 * 16 cannot encode WebP; it gives a JPEG, which the bucket takes too.
 */

import { AVATAR_QUALITY, AVATAR_SIZE, AvatarMime, centredSquare, type AvatarFile, type CropSquare } from '@garage/shared';
import { UnreadablePhotoError } from '../ticketPhotos/compressPhoto';

async function readBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new UnreadablePhotoError(file.name);
  }
}

function encode(canvas: HTMLCanvasElement, mime: AvatarMime, fileName: string): Promise<Blob> {
  return new Promise<Blob>((resolve, reject): void => {
    canvas.toBlob(
      (blob: Blob | null): void => {
        if (blob) {
          resolve(blob);
          return;
        }
        reject(new UnreadablePhotoError(fileName));
      },
      mime,
      AVATAR_QUALITY,
    );
  });
}

/** The square, drawn at the avatar size. */
function drawSquare(bitmap: ImageBitmap, fileName: string): HTMLCanvasElement {
  const crop: CropSquare = centredSquare(bitmap.width, bitmap.height);
  const canvas: HTMLCanvasElement = document.createElement('canvas');
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;

  const context: CanvasRenderingContext2D | null = canvas.getContext('2d');
  if (!context) {
    throw new UnreadablePhotoError(fileName);
  }
  context.drawImage(bitmap, crop.originX, crop.originY, crop.size, crop.size, 0, 0, AVATAR_SIZE, AVATAR_SIZE);

  return canvas;
}

/** The photo as a small square, ready for the upload. */
export async function resizeAvatar(file: File): Promise<AvatarFile> {
  const bitmap: ImageBitmap = await readBitmap(file);

  try {
    const canvas: HTMLCanvasElement = drawSquare(bitmap, file.name);
    const blob: Blob = await encode(canvas, AvatarMime.Webp, file.name);

    /**
     * A browser that cannot encode WebP gives PNG instead and does not say so.
     * The bucket takes WebP and JPEG only, so the square is encoded again.
     */
    if (blob.type === AvatarMime.Webp) {
      return { data: blob, mime: AvatarMime.Webp };
    }

    const jpeg: Blob = await encode(canvas, AvatarMime.Jpeg, file.name);
    return { data: jpeg, mime: AvatarMime.Jpeg };
  } finally {
    bitmap.close();
  }
}
