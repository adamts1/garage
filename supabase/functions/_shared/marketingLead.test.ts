import { describe, expect, it } from 'vitest';
import {
  internationalPhone, LeadCheck, LeadLanguage, leadEmailHtml, leadEmailSubject, readLead,
  type LeadReading, type MarketingLead,
} from './marketingLead';

const BODY = {
  name: 'יוסי  כהן',
  garage: 'מוסך השרון',
  phone: '050-1234567',
  language: 'ar',
  adClickIds: { gclid: 'Cj0KCQ_abc-1', gbraid: null, wbraid: 'bad value!' },
  requestId: 'a1b2c3d4-0000-4000-8000-000000000001',
  website: '',
};

function validLead(body: unknown): MarketingLead {
  const reading: LeadReading = readLead(body);
  if (reading.check !== LeadCheck.Valid) {
    throw new Error(`expected a valid lead, got ${reading.check}`);
  }

  return reading.lead;
}

describe('reading a demo request', () => {
  it('keeps the details and drops a click id of an unknown form', () => {
    expect(validLead(BODY)).toEqual({
      name: 'יוסי כהן',
      garage: 'מוסך השרון',
      phone: '050-1234567',
      language: LeadLanguage.Arabic,
      adClickIds: { gclid: 'Cj0KCQ_abc-1', gbraid: null, wbraid: null },
      requestId: 'a1b2c3d4-0000-4000-8000-000000000001',
    });
  });

  it('treats a filled trap field as a program', () => {
    expect(readLead({ ...BODY, website: 'https://spam.example' }).check).toBe(LeadCheck.Bot);
  });

  it.each([
    ['no name', { name: '  ' }],
    ['a name that is too long', { name: 'א'.repeat(101) }],
    ['a short phone', { phone: '12345' }],
    ['letters in the phone', { phone: '050-CALL-ME' }],
    ['no request id', { requestId: '' }],
  ])('refuses %s', (_label: string, change: Record<string, unknown>) => {
    expect(readLead({ ...BODY, ...change }).check).toBe(LeadCheck.Invalid);
  });

  it('refuses a body that is not an object', () => {
    expect(readLead(null).check).toBe(LeadCheck.Invalid);
  });

  it('keeps a lead without a garage name', () => {
    expect(validLead({ ...BODY, garage: '' }).garage).toBeNull();
  });
});

describe('the lead email', () => {
  it('escapes the text of the visitor and links the phone to WhatsApp', () => {
    const lead: MarketingLead = validLead({ ...BODY, name: '<b>x</b>' });
    const html: string = leadEmailHtml(lead, new Date('2026-12-15T10:00:00Z'));

    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).not.toContain('<b>x</b>');
    expect(html).toContain('https://wa.me/972501234567');
    expect(html).toContain('Cj0KCQ_abc-1');
    expect(html).not.toContain('wbraid');
  });

  it('names the visitor and the garage in the subject', () => {
    expect(leadEmailSubject(validLead(BODY))).toBe('בקשת הדגמה מהאתר: יוסי כהן - מוסך השרון');
  });

  it('gives an Israeli phone the country code', () => {
    expect(internationalPhone('050-1234567')).toBe('972501234567');
    expect(internationalPhone('+972 50 1234567')).toBe('972501234567');
  });
});
