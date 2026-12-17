/**
 * The signed links of the team's photos, for every Avatar on the screen.
 *
 * The shell holds the list of workers and keeps it live. This provider signs
 * the links of all the photos in that list in one call, and signs again when
 * a photo changes. Each Avatar asks for its own path. Without a provider,
 * as in a test, an Avatar shows the initials.
 */

import { avatarRefOf, loadAvatarUrls, type AvatarRef, type Worker } from '@garage/shared';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

type UrlsByPath = ReadonlyMap<string, string>;

const EMPTY: UrlsByPath = new Map();

const AvatarUrlsContext = createContext<UrlsByPath>(EMPTY);

export function AvatarUrlsProvider({ workers, children }: { workers: readonly Worker[]; children: ReactNode }) {
  const [urls, setUrls] = useState<UrlsByPath>(EMPTY);

  /* The list changes often (a position, a colour). The links only have to be
     read again when a photo is added, replaced or removed. */
  const refs: AvatarRef[] = useMemo(
    (): AvatarRef[] => workers
      .map((worker: Worker): AvatarRef | null => avatarRefOf(worker))
      .filter((ref: AvatarRef | null): ref is AvatarRef => ref !== null),
    [workers],
  );
  const refsKey: string = refs.map((ref: AvatarRef): string => `${ref.path}#${ref.updatedAt ?? ''}`).join('|');

  useEffect((): (() => void) => {
    let isLive = true;

    if (refs.length === 0) {
      setUrls(EMPTY);
      return (): void => { isLive = false; };
    }

    loadAvatarUrls(refs)
      .then((loaded: Map<string, string>): void => {
        if (isLive) {
          setUrls(loaded);
        }
      })
      .catch((): void => {
        /* The initials are the fallback. A failed signing is not worth a toast on every screen. */
      });

    return (): void => { isLive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refsKey stands for refs; a new array with the same content must not sign again
  }, [refsKey]);

  return <AvatarUrlsContext.Provider value={urls}>{children}</AvatarUrlsContext.Provider>;
}

/** The link of one photo, or null when there is no photo or no link yet. */
export function useAvatarUrl(avatarPath: string | null): string | null {
  const urls: UrlsByPath = useContext(AvatarUrlsContext);
  if (!avatarPath) {
    return null;
  }

  return urls.get(avatarPath) ?? null;
}
