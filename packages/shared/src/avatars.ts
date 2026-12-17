/**
 * This file holds the rules of worker photos: where a photo lives, its size,
 * the upload, and the signed links the screens show.
 * The database has the same rules in 20261217100000_worker_avatars.sql, and it is the guard.
 */

import { getClient } from './client';
import type { Worker } from './types';

export const AVATAR_BUCKET = 'worker-avatars';

/** The side of the square that the client makes before the upload, in pixels. */
export const AVATAR_SIZE = 256;

/** The quality of the encoded square. A face at 256 px keeps its detail at this value. */
export const AVATAR_QUALITY = 0.85;

/**
 * How long a signed link lives. A link for a photo of a colleague is not a
 * secret the way a damage photo is, and a long life means one signing call
 * for a whole day of work.
 */
export const AVATAR_URL_TTL_SECONDS = 60 * 60 * 24 * 7;

/** The MIME types the bucket takes. WebP when the client can encode it, JPEG when it cannot. */
export enum AvatarMime {
  Webp = 'image/webp',
  Jpeg = 'image/jpeg',
}

/** The encoded square, ready for the upload. */
export interface AvatarFile {
  /** The bytes as the platform gives them: a Blob in the browser, base64 text on the phone. */
  data: Blob | Uint8Array;
  mime: AvatarMime;
}

/** The fixed object path. The database refuses any other path for this worker. */
export function avatarPathFor(garageId: string, workerId: string): string {
  return `${garageId}/${workerId}.webp`;
}

/**
 * The photo of a worker as the screens need it: the path, and the time of the
 * last change, which goes into the link so a replaced photo is not read from a cache.
 */
export interface AvatarRef {
  path: string;
  updatedAt: string | null;
}

export function avatarRefOf(worker: Pick<Worker, 'avatarPath' | 'avatarUpdatedAt'>): AvatarRef | null {
  if (!worker.avatarPath) {
    return null;
  }

  return { path: worker.avatarPath, updatedAt: worker.avatarUpdatedAt };
}

/** A link with the version at the end. The storage ignores the extra parameter. */
export function versionedUrl(signedUrl: string, updatedAt: string | null): string {
  if (!signedUrl || !updatedAt) {
    return signedUrl;
  }

  const separator: string = signedUrl.includes('?') ? '&' : '?';
  return `${signedUrl}${separator}v=${encodeURIComponent(updatedAt)}`;
}

/* ---------- the links ----------

   Signing is a network call. The board needs the links of the whole team at
   once, so this signs the paths it does not hold yet in one call and keeps
   each link until it is near its end. Keyed by path and version: a replaced
   photo has a new version and gets a new link. */

interface CachedLink {
  url: string;
  expiresAt: number;
}

const cache: Map<string, CachedLink> = new Map();

/** The margin before the end of a link at which it is signed again. */
const RENEW_MARGIN_MS = 60 * 60 * 1000;

function cacheKey(ref: AvatarRef): string {
  return `${ref.path}#${ref.updatedAt ?? ''}`;
}

function isFresh(link: CachedLink | undefined, now: number): link is CachedLink {
  return link !== undefined && link.expiresAt - RENEW_MARGIN_MS > now;
}

/** Forgets every link. For a sign-out, and for the tests. */
export function clearAvatarUrlCache(): void {
  cache.clear();
}

/**
 * The links of these photos, by path. A photo whose signing fails gets no
 * entry, and the screen shows the initials for it. One signing call for all
 * the paths that are not in the cache.
 */
export async function loadAvatarUrls(refs: readonly AvatarRef[]): Promise<Map<string, string>> {
  const now: number = Date.now();
  const out: Map<string, string> = new Map();
  const missing: AvatarRef[] = [];

  for (const ref of refs) {
    const cached: CachedLink | undefined = cache.get(cacheKey(ref));
    if (isFresh(cached, now)) {
      out.set(ref.path, cached.url);
    } else {
      missing.push(ref);
    }
  }

  if (missing.length === 0) {
    return out;
  }

  const paths: string[] = [...new Set(missing.map((ref: AvatarRef): string => ref.path))];
  const { data, error } = await getClient()
    .storage.from(AVATAR_BUCKET)
    .createSignedUrls(paths, AVATAR_URL_TTL_SECONDS);
  if (error) {
    throw error;
  }

  const signedByPath: Map<string, string> = new Map();
  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl) {
      signedByPath.set(entry.path, entry.signedUrl);
    }
  }

  const expiresAt: number = now + AVATAR_URL_TTL_SECONDS * 1000;
  for (const ref of missing) {
    const signed: string | undefined = signedByPath.get(ref.path);
    if (!signed) {
      continue;
    }
    const url: string = versionedUrl(signed, ref.updatedAt);
    cache.set(cacheKey(ref), { url, expiresAt });
    out.set(ref.path, url);
  }

  return out;
}

/* ---------- the writes ---------- */

/**
 * Puts the photo of a worker in place and writes the path on the row.
 * The caller made the square already. The storage policy and the RPC both
 * check who may write: an admin for each worker, a member for their own row.
 */
export async function uploadWorkerAvatar(
  worker: Pick<Worker, 'id'>,
  garageId: string,
  file: AvatarFile,
): Promise<AvatarRef> {
  const path: string = avatarPathFor(garageId, worker.id);

  const { error: uploadError } = await getClient()
    .storage.from(AVATAR_BUCKET)
    .upload(path, file.data, { contentType: file.mime, upsert: true });
  if (uploadError) {
    throw uploadError;
  }

  const { error: rowError } = await getClient().rpc('set_worker_avatar', {
    p_worker_id: worker.id,
    p_path: path,
  });
  if (rowError) {
    throw rowError;
  }

  /* The row holds the exact time. This value only has to differ from the last one. */
  return { path, updatedAt: new Date().toISOString() };
}

/** Takes the photo away: the object, then the path on the row. */
export async function removeWorkerAvatar(worker: Pick<Worker, 'id'>, garageId: string): Promise<void> {
  const path: string = avatarPathFor(garageId, worker.id);

  const { error: removeError } = await getClient().storage.from(AVATAR_BUCKET).remove([path]);
  if (removeError) {
    throw removeError;
  }

  const { error: rowError } = await getClient().rpc('set_worker_avatar', {
    p_worker_id: worker.id,
    p_path: null,
  });
  if (rowError) {
    throw rowError;
  }
}

/**
 * The square to cut out of a picture: the largest centred square.
 * Shared by the browser and the phone, so both crop the same way.
 */
export interface CropSquare {
  originX: number;
  originY: number;
  size: number;
}

export function centredSquare(width: number, height: number): CropSquare {
  const size: number = Math.min(width, height);

  return {
    originX: Math.floor((width - size) / 2),
    originY: Math.floor((height - size) / 2),
    size,
  };
}
