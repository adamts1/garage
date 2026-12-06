import { describe, expect, it } from 'vitest';
import { plateFilter } from './db';

/* The previous-system tab finds a car by its plate whatever punctuation the
   plate was stored or typed with. The pattern goes to Postgres as ~* (imatch);
   for this alphabet a JS RegExp with the i flag reads it the same way. */
const matches = (typed: string, stored: string) => {
  const [filter] = plateFilter(typed);
  if (!filter) return false;
  return new RegExp(filter.replace(/^plate\.imatch\./, ''), 'i').test(stored);
};

describe('plateFilter', () => {
  it('finds a stored "83-406-64" from the plate typed either way', () => {
    expect(matches('83-406-64', '83-406-64')).toBe(true);
    expect(matches('8340664', '83-406-64')).toBe(true);
    expect(matches('83 406 64', '83-406-64')).toBe(true);
  });

  it('finds a stored plate without hyphens from one typed with them', () => {
    expect(matches('83-406-64', '8340664')).toBe(true);
  });

  it('finds part of a plate', () => {
    expect(matches('406-64', '83-406-64')).toBe(true);
    expect(matches('40664', '83-406-64')).toBe(true);
  });

  it('does not find another plate', () => {
    expect(matches('8340665', '83-406-64')).toBe(false);
  });

  /* Only letters and digits reach the pattern, so nothing typed is syntax. */
  it('lets nothing through but letters and digits', () => {
    expect(plateFilter('1.*(2)')).toEqual([`plate.imatch.1[^0-9a-zא-ת]*2`]);
    expect(plateFilter('--')).toEqual([]);
  });
});
