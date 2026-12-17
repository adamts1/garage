// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Worker } from '@garage/shared';

/**
 * The Avatar shows the photo when the provider has a link for its path, and
 * the initials in every other case: no path, no provider, or a link that is
 * not signed yet.
 */

const loadAvatarUrls = vi.fn();

vi.mock('@garage/shared', async (importActual) => {
  const actual = await importActual<typeof import('@garage/shared')>();
  return {
    ...actual,
    loadAvatarUrls: (...args: unknown[]) => loadAvatarUrls(...args),
  };
});

const { Avatar, AvatarUrlsProvider } = await import('./index');

const worker = (over: Partial<Worker>): Worker => ({
  id: 'w1', code: 'dani', name: 'דני כהן', initials: 'דכ', color: '#3e5c76', position: 1, active: true,
  userId: 'u1', avatarPath: null, avatarUpdatedAt: null, ...over,
});

beforeEach(() => {
  loadAvatarUrls.mockReset();
});

afterEach(cleanup);

describe('Avatar', () => {
  it('shows the initials without a provider', () => {
    render(<Avatar initials="דכ" color="#3e5c76" avatarPath="g/w1.webp" />);

    expect(screen.getByText('דכ')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('shows the photo once the provider has signed its link', async () => {
    loadAvatarUrls.mockResolvedValue(new Map([['g/w1.webp', 'https://x/w1?token=t']]));
    const team = [worker({ avatarPath: 'g/w1.webp', avatarUpdatedAt: '2026-12-17T08:00:00Z' })];

    render(
      <AvatarUrlsProvider workers={team}>
        <Avatar initials="דכ" color="#3e5c76" avatarPath="g/w1.webp" label="דני כהן" />
      </AvatarUrlsProvider>,
    );
    await act(async () => { await Promise.resolve(); });

    const image = screen.getByRole('img', { name: 'דני כהן' }) as HTMLImageElement;
    expect(image.src).toBe('https://x/w1?token=t');
    expect(loadAvatarUrls).toHaveBeenCalledWith([{ path: 'g/w1.webp', updatedAt: '2026-12-17T08:00:00Z' }]);
  });

  it('keeps the initials for a worker with no photo, and does not sign anything', async () => {
    render(
      <AvatarUrlsProvider workers={[worker({})]}>
        <Avatar initials="דכ" color="#3e5c76" avatarPath={null} />
      </AvatarUrlsProvider>,
    );
    await act(async () => { await Promise.resolve(); });

    expect(screen.getByText('דכ')).toBeTruthy();
    expect(loadAvatarUrls).not.toHaveBeenCalled();
  });
});
