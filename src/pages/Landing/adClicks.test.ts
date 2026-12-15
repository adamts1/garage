// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { rememberAdClickIds, storedAdClickIds } from './adClicks';

const DAY_MS: number = 24 * 60 * 60 * 1000;
const CLICK_TIME: number = Date.UTC(2026, 11, 15);

afterEach(() => {
  window.localStorage.clear();
});

describe('ad click ids', () => {
  it('keeps the gclid of an ad click for a later visit', () => {
    rememberAdClickIds('?gclid=abc_1&utm_source=google', CLICK_TIME);
    rememberAdClickIds('', CLICK_TIME + DAY_MS);

    expect(storedAdClickIds(CLICK_TIME + 10 * DAY_MS)).toEqual({ gclid: 'abc_1', gbraid: null, wbraid: null });
  });

  it('forgets the ids after 90 days', () => {
    rememberAdClickIds('?wbraid=w-1', CLICK_TIME);

    expect(storedAdClickIds(CLICK_TIME + 91 * DAY_MS).wbraid).toBeNull();
  });

  it('gives no ids when the visitor did not come from an ad', () => {
    expect(storedAdClickIds(CLICK_TIME)).toEqual({ gclid: null, gbraid: null, wbraid: null });
  });
});
