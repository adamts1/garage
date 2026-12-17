import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AVATAR_URL_TTL_SECONDS, avatarPathFor, avatarRefOf, centredSquare, clearAvatarUrlCache, loadAvatarUrls, versionedUrl,
} from './avatars';
import { setSupabaseClient } from './client';

describe('avatarPathFor', () => {
  it('is the fixed path the database checks', () => {
    expect(avatarPathFor('g1', 'w1')).toBe('g1/w1.webp');
  });
});

describe('avatarRefOf', () => {
  it('is null for a worker with no photo', () => {
    expect(avatarRefOf({ avatarPath: null, avatarUpdatedAt: null })).toBeNull();
  });

  it('carries the path and the version', () => {
    expect(avatarRefOf({ avatarPath: 'g/w.webp', avatarUpdatedAt: '2026-12-17T08:00:00Z' }))
      .toEqual({ path: 'g/w.webp', updatedAt: '2026-12-17T08:00:00Z' });
  });
});

describe('versionedUrl', () => {
  it('adds the version after the token', () => {
    expect(versionedUrl('https://x/sign/a.webp?token=t', '2026-12-17T08:00:00Z'))
      .toBe('https://x/sign/a.webp?token=t&v=2026-12-17T08%3A00%3A00Z');
  });

  it('leaves a link without a version alone', () => {
    expect(versionedUrl('https://x/a', null)).toBe('https://x/a');
  });
});

describe('centredSquare', () => {
  it('cuts the largest square out of the middle of a landscape picture', () => {
    expect(centredSquare(400, 300)).toEqual({ originX: 50, originY: 0, size: 300 });
  });

  it('cuts the largest square out of the middle of a portrait picture', () => {
    expect(centredSquare(300, 401)).toEqual({ originX: 0, originY: 50, size: 300 });
  });
});

describe('loadAvatarUrls', () => {
  const createSignedUrls = vi.fn();

  beforeEach(() => {
    clearAvatarUrlCache();
    createSignedUrls.mockReset();
    setSupabaseClient({
      storage: { from: () => ({ createSignedUrls }) },
    } as never);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('signs every path once and serves the second call from the cache', async () => {
    createSignedUrls.mockResolvedValue({
      data: [
        { path: 'g/a.webp', signedUrl: 'https://x/a?token=1' },
        { path: 'g/b.webp', signedUrl: 'https://x/b?token=2' },
      ],
      error: null,
    });
    const refs = [
      { path: 'g/a.webp', updatedAt: '2026-01-01T00:00:00Z' },
      { path: 'g/b.webp', updatedAt: null },
    ];

    const first = await loadAvatarUrls(refs);
    const second = await loadAvatarUrls(refs);

    expect(createSignedUrls).toHaveBeenCalledTimes(1);
    expect(createSignedUrls).toHaveBeenCalledWith(['g/a.webp', 'g/b.webp'], AVATAR_URL_TTL_SECONDS);
    expect(first.get('g/a.webp')).toBe('https://x/a?token=1&v=2026-01-01T00%3A00%3A00Z');
    expect(first.get('g/b.webp')).toBe('https://x/b?token=2');
    expect(second).toEqual(first);
  });

  it('signs again for a replaced photo', async () => {
    createSignedUrls.mockResolvedValue({ data: [{ path: 'g/a.webp', signedUrl: 'https://x/a?token=1' }], error: null });

    await loadAvatarUrls([{ path: 'g/a.webp', updatedAt: '2026-01-01T00:00:00Z' }]);
    await loadAvatarUrls([{ path: 'g/a.webp', updatedAt: '2026-02-01T00:00:00Z' }]);

    expect(createSignedUrls).toHaveBeenCalledTimes(2);
  });

  it('leaves out a path the storage did not sign', async () => {
    createSignedUrls.mockResolvedValue({ data: [{ path: 'g/a.webp', signedUrl: null, error: 'not found' }], error: null });

    const urls = await loadAvatarUrls([{ path: 'g/a.webp', updatedAt: null }]);

    expect(urls.has('g/a.webp')).toBe(false);
  });

  it('does not call the storage when there is nothing to sign', async () => {
    const urls = await loadAvatarUrls([]);

    expect(urls.size).toBe(0);
    expect(createSignedUrls).not.toHaveBeenCalled();
  });
});
