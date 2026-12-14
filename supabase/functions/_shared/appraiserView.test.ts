import { describe, expect, it } from 'vitest';
import {
  isOpenView, photoPathsOf, publicShareOf, PublicShareState, shareTargetOf,
} from './appraiserView';

const CODE = 'k3f9x2m7qb';

const VALID_VIEW = {
  state: 'valid',
  garage: { name: 'פחחות הצפון', phone: '04-1234567' },
  ticket_key: 'GAR-48',
  car: { plate: '12-345-67', manufacturer: 'טויוטה', model: 'COROLLA', year: '2019', vehicle_code: '0123' },
  expires_at: '2026-12-27T10:00:00Z',
  photos: [
    { path: 'g/t/one.jpg', created_at: '2026-12-13T08:00:00Z' },
    { path: 'g/t/two.jpg', created_at: '2026-12-13T08:05:00Z' },
  ],
};

const SIGNED: ReadonlyMap<string, string> = new Map([
  ['g/t/one.jpg', 'https://storage.test/one?token=1'],
  ['g/t/two.jpg', 'https://storage.test/two?token=2'],
]);

describe('the address of the appraiser data', () => {
  it('reads the code after the function name', () => {
    expect(shareTargetOf(`/appraiser/${CODE}`)).toEqual({ code: CODE, isCover: false });
    expect(shareTargetOf(`/functions/v1/appraiser/${CODE}`)).toEqual({ code: CODE, isCover: false });
  });

  it('reads the request for the first photo', () => {
    expect(shareTargetOf(`/functions/v1/appraiser/${CODE}/cover`)).toEqual({ code: CODE, isCover: true });
  });

  it('refuses a text that is not a code we ever made', () => {
    expect(shareTargetOf('/appraiser/SHORT')).toBeNull();
    expect(shareTargetOf('/appraiser/k3f9x2m7q1')).toBeNull();
    expect(shareTargetOf('/appraiser/k3f9x2m7qb0')).toBeNull();
    expect(shareTargetOf("/appraiser/'; drop --")).toBeNull();
  });

  it('refuses any other path', () => {
    expect(shareTargetOf('/appraiser')).toBeNull();
    expect(shareTargetOf(`/photo/${CODE}`)).toBeNull();
    expect(shareTargetOf(`/appraiser/${CODE}/photos`)).toBeNull();
    expect(shareTargetOf(`/appraiser/${CODE}/cover/more`)).toBeNull();
  });
});

describe('the public answer of a valid link', () => {
  it('holds the business, the ticket number, the car and the signed photos', () => {
    expect(publicShareOf(VALID_VIEW, SIGNED)).toEqual({
      state: PublicShareState.Valid,
      garage: { name: 'פחחות הצפון', phone: '04-1234567' },
      ticketKey: 'GAR-48',
      car: { plate: '12-345-67', manufacturer: 'טויוטה', model: 'COROLLA', year: '2019', vehicleCode: '0123' },
      photoDate: '2026-12-13T08:00:00Z',
      expiresAt: '2026-12-27T10:00:00Z',
      photos: [{ url: 'https://storage.test/one?token=1' }, { url: 'https://storage.test/two?token=2' }],
    });
  });

  it('never passes on a field that it does not name', () => {
    const leaky = {
      ...VALID_VIEW,
      customer_name: 'דנה כהן',
      phone: '050-1234567',
      notes: 'הערה פנימית',
      works: [{ name: 'פח', price: 900 }],
      car: { ...VALID_VIEW.car, km: '120000' },
      garage: { ...VALID_VIEW.garage, tax_id: '514000000' },
    };
    const answer: string = JSON.stringify(publicShareOf(leaky, SIGNED));

    for (const secret of ['דנה כהן', '050-1234567', 'הערה פנימית', '900', '120000', '514000000']) {
      expect(answer).not.toContain(secret);
    }
  });

  it('never passes on a storage path', () => {
    expect(JSON.stringify(publicShareOf(VALID_VIEW, SIGNED))).not.toContain('g/t/one.jpg');
  });

  it('leaves out a photo that the storage could not sign', () => {
    const answer = publicShareOf(VALID_VIEW, new Map([['g/t/two.jpg', 'https://storage.test/two?token=2']]));

    expect(answer.state === PublicShareState.Valid && answer.photos).toEqual([
      { url: 'https://storage.test/two?token=2' },
    ]);
  });

  it('has no photo date when the ticket lost its damage photos', () => {
    const answer = publicShareOf({ ...VALID_VIEW, photos: [] }, SIGNED);

    expect(answer.state === PublicShareState.Valid && answer.photoDate).toBeNull();
  });
});

describe('the public answer of a link that is not valid', () => {
  it('holds the state and the business only', () => {
    const expired = { state: 'expired', garage: { name: 'פחחות הצפון', phone: null } };

    expect(publicShareOf(expired, SIGNED)).toEqual({
      state: PublicShareState.Expired,
      garage: { name: 'פחחות הצפון', phone: null },
    });
  });

  it('gives no car and no photos, also when the view holds them by mistake', () => {
    const revoked = { ...VALID_VIEW, state: 'revoked' };

    expect(publicShareOf(revoked, SIGNED)).toEqual({
      state: PublicShareState.Revoked,
      garage: { name: 'פחחות הצפון', phone: '04-1234567' },
    });
  });

  it('is closed for a state that it does not know', () => {
    expect(isOpenView({ state: 'something' })).toBe(false);
    expect(publicShareOf({ state: 'something', garage: {} }, SIGNED).state).toBe(PublicShareState.Expired);
  });
});

describe('the photo paths of a view', () => {
  it('keeps the order of the database', () => {
    expect(photoPathsOf(VALID_VIEW)).toEqual(['g/t/one.jpg', 'g/t/two.jpg']);
  });

  it('is empty for a view with no photos', () => {
    expect(photoPathsOf({ state: 'expired' })).toEqual([]);
    expect(photoPathsOf(null)).toEqual([]);
  });
});
