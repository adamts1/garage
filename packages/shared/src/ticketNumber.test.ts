import { describe, expect, it } from 'vitest';
import { ticketNumber } from './types';

describe('ticketNumber', () => {
  it('gives the number after the prefix of the key', () => {
    expect(ticketNumber('GAR-46')).toBe('46');
    expect(ticketNumber('RB-9')).toBe('9');
  });

  it('keeps a key that has no prefix', () => {
    expect(ticketNumber('46')).toBe('46');
  });
});
