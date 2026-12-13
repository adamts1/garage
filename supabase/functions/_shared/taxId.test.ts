import { describe, expect, it } from 'vitest';
import { validTaxId } from './taxId';

describe('validTaxId', () => {
  it('accepts a valid nine-digit number', () => {
    expect(validTaxId('123456782')).toBe('123456782');
    expect(validTaxId('516179157')).toBe('516179157');
  });

  it('adds the leading zeros to a short number', () => {
    expect(validTaxId('12345674')).toBe('012345674');
  });

  it('removes spaces and hyphens', () => {
    expect(validTaxId(' 12345678-2 ')).toBe('123456782');
  });

  it('refuses a number with a wrong check digit', () => {
    expect(validTaxId('123456789')).toBeNull();
  });

  it('refuses text, an empty value, zeros and wrong lengths', () => {
    expect(validTaxId('abc')).toBeNull();
    expect(validTaxId('')).toBeNull();
    expect(validTaxId(null)).toBeNull();
    expect(validTaxId(undefined)).toBeNull();
    expect(validTaxId('000000000')).toBeNull();
    expect(validTaxId('1234')).toBeNull();
    expect(validTaxId('1234567890')).toBeNull();
  });
});
