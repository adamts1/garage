import { describe, expect, it } from 'vitest';
import type { TicketPrefill } from '@garage/shared';
import { parseTime, prefillToTicketForm } from './appointmentParts';

describe('a typed time', () => {
  it('reads the full form', () => {
    expect(parseTime('09:30')).toBe('09:30');
    expect(parseTime(' 14:05 ')).toBe('14:05');
  });

  it('reads the short forms of a number pad', () => {
    expect(parseTime('9')).toBe('09:00');
    expect(parseTime('14')).toBe('14:00');
    expect(parseTime('930')).toBe('09:30');
    expect(parseTime('1405')).toBe('14:05');
    expect(parseTime('9.30')).toBe('09:30');
    expect(parseTime('9:30')).toBe('09:30');
  });

  it('is empty while the text is not a time of the day', () => {
    for (const typed of ['', 'abc', '24:00', '9:60', '9:3', '12345', '25']) {
      expect(parseTime(typed)).toBe('');
    }
  });
});

describe('a new ticket from an appointment', () => {
  const prefill: TicketPrefill = {
    appointmentId: 'a1',
    customerId: 'c1',
    customerName: 'דנה כהן',
    customerPhone: '050-1234567',
    plate: '12-345-67',
    details: 'טיפול 30,000',
    workerCode: 'dk',
  };

  it('puts the customer, the plate and the description in the form', () => {
    expect(prefillToTicketForm(prefill)).toEqual({
      customerId: 'c1',
      customerName: 'דנה כהן',
      customerPhone: '050-1234567',
      licensePlate: '12-345-67',
      details: 'טיפול 30,000',
    });
  });
});
