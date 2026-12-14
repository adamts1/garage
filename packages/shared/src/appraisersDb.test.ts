import { describe, expect, it } from 'vitest';
import { ShareChannel } from './appraisers';
import { isDuplicateAppraiserPhone, sentShareOf, ShareRefusal, shareRefusalOf } from './appraisersDb';

/** The answer of create_appraiser_share(), as the database test prints it. */
const ANSWER = {
  id: 'share-1',
  code: 'k3f9x2m7qb',
  channel: 'email',
  sent_to: 'avi@appraiser.test',
  created_at: '2026-12-13T10:00:00Z',
  expires_at: '2026-12-27T10:00:00Z',
  ticket_key: 'GAR-48',
  garage_name: 'פחחות הצפון',
  appraiser_name: 'אבי לוי',
  damage_photos: 6,
  car: { plate: '12-345-67', manufacturer: 'טויוטה', model: 'COROLLA', year: '2019', vehicle_code: '0123' },
};

describe('the answer of a new appraiser link', () => {
  it('holds the link and what the message needs', () => {
    expect(sentShareOf(ANSWER, 'appraiser-1')).toEqual({
      id: 'share-1',
      appraiserId: 'appraiser-1',
      code: 'k3f9x2m7qb',
      channel: ShareChannel.Email,
      sentTo: 'avi@appraiser.test',
      createdAt: '2026-12-13T10:00:00Z',
      expiresAt: '2026-12-27T10:00:00Z',
      revokedAt: null,
      ticketKey: 'GAR-48',
      appraiserName: 'אבי לוי',
      damagePhotos: 6,
      car: { plate: '12-345-67', manufacturer: 'טויוטה', model: 'COROLLA', year: '2019', vehicleCode: '0123' },
    });
  });

  it('reads a car with no details as empty values', () => {
    const share = sentShareOf({ ...ANSWER, car: { plate: null, manufacturer: '  ', model: null } }, 'appraiser-1');

    expect(share.car).toEqual({ plate: null, manufacturer: null, model: null, year: null, vehicleCode: null });
  });

  it('refuses an answer with no code', () => {
    expect(() => sentShareOf(null, 'appraiser-1')).toThrow('did not return an appraiser link');
    expect(() => sentShareOf({ id: 'share-1' }, 'appraiser-1')).toThrow('did not return an appraiser link');
  });
});

describe('why a send did not happen', () => {
  it('knows the refusals of the database', () => {
    expect(shareRefusalOf({ message: 'the ticket has no damage photos' })).toBe(ShareRefusal.NoDamagePhotos);
    expect(shareRefusalOf({ message: 'the appraiser is not active' })).toBe(ShareRefusal.InactiveAppraiser);
    expect(shareRefusalOf(new Error('the appraiser has no email'))).toBe(ShareRefusal.NoEmail);
  });

  it('knows the refusals of the email function', () => {
    expect(shareRefusalOf(new Error('appraiser email daily limit reached (50 in 24 hours)'))).toBe(ShareRefusal.DailyLimit);
    expect(shareRefusalOf(new Error('the email was not sent: domain is not verified'))).toBe(ShareRefusal.NotSent);
  });

  it('is null for any other error', () => {
    expect(shareRefusalOf(new Error('network request failed'))).toBeNull();
    expect(shareRefusalOf(null)).toBeNull();
  });
});

describe('the phone of an appraiser that is in the list already', () => {
  it('is found by the name of the unique index', () => {
    const refused = {
      code: '23505',
      message: 'duplicate key value violates unique constraint "appraisers_garage_phone_key"',
    };

    expect(isDuplicateAppraiserPhone(refused)).toBe(true);
    expect(isDuplicateAppraiserPhone({ code: '23505', message: 'customers_garage_name_phone_key' })).toBe(false);
    expect(isDuplicateAppraiserPhone(new Error('other'))).toBe(false);
  });
});
