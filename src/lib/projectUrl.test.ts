import { describe, expect, it } from 'vitest';
import { bareProjectUrl } from './projectUrl';

describe('the bare project address', () => {
  it.each([
    ['https://ref.supabase.co', 'https://ref.supabase.co'],
    ['https://ref.supabase.co/', 'https://ref.supabase.co'],
    [' https://ref.supabase.co/rest/v1/ ', 'https://ref.supabase.co'],
    ['https://ref.supabase.co/functions/v1', 'https://ref.supabase.co'],
    [undefined, ''],
  ])('gives "%s" as "%s"', (value: string | undefined, expected: string) => {
    expect(bareProjectUrl(value)).toBe(expected);
  });
});
