import { afterEach, describe, expect, it } from 'vitest';
import {
  AppraiserField, appraiserByPhone, appraiserShareUrl, invalidAppraiserFields, pickerAppraisers, recentAppraisers,
  setPublicAppUrl, ShareState, shareStateOf, withStoredAppraiser, BLANK_APPRAISER,
  type Appraiser, type AppraiserInput, type AppraiserUse,
} from './appraisers';

const appraiser = (id: string, name: string, phone: string, isActive: boolean = true): Appraiser => ({
  id,
  name,
  phone,
  email: null,
  insuranceCompany: null,
  notes: null,
  isActive,
  createdAt: '2026-12-01T08:00:00Z',
});

const use = (appraiserId: string, day: number): AppraiserUse => ({
  appraiserId,
  createdAt: `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`,
});

const input = (over: Partial<AppraiserInput>): AppraiserInput => ({ ...BLANK_APPRAISER, ...over });

const AVI: Appraiser = appraiser('a', 'אבי לוי', '050-1111111');
const BENNY: Appraiser = appraiser('b', 'בני כהן', '052-2222222');
const GAD: Appraiser = appraiser('c', 'גד מזרחי', '054-3333333');
const DAN: Appraiser = appraiser('d', 'דן שמאות', '053-4444444', false);
const ALL: Appraiser[] = [GAD, AVI, DAN, BENNY];

const names = (list: Appraiser[]): string[] => list.map((item: Appraiser): string => item.name);

describe('the fields of an appraiser', () => {
  it('needs a name and a phone that WhatsApp can use', () => {
    expect(invalidAppraiserFields(input({}))).toEqual([AppraiserField.Name, AppraiserField.Phone]);
    expect(invalidAppraiserFields(input({ name: 'אבי', phone: '050' }))).toEqual([AppraiserField.Phone]);
    expect(invalidAppraiserFields(input({ name: 'אבי', phone: '050-1111111' }))).toEqual([]);
  });

  it('takes no email, and refuses an email that is not an address', () => {
    const valid: AppraiserInput = input({ name: 'אבי', phone: '050-1111111' });

    expect(invalidAppraiserFields({ ...valid, email: '  ' })).toEqual([]);
    expect(invalidAppraiserFields({ ...valid, email: 'avi@example.com' })).toEqual([]);
    expect(invalidAppraiserFields({ ...valid, email: 'avi@example' })).toEqual([AppraiserField.Email]);
    expect(invalidAppraiserFields({ ...valid, email: 'avi example@x.com' })).toEqual([AppraiserField.Email]);
  });
});

describe('one phone is one appraiser', () => {
  it('finds the appraiser that has the phone, however the phone is written', () => {
    expect(appraiserByPhone(ALL, '0501111111')).toBe(AVI);
    expect(appraiserByPhone(ALL, '050 111 1111')).toBe(AVI);
    expect(appraiserByPhone(ALL, '050-9999999')).toBeUndefined();
    expect(appraiserByPhone(ALL, '')).toBeUndefined();
  });

  it('finds an appraiser that is not active also, because the database refuses the phone', () => {
    expect(appraiserByPhone(ALL, '053-4444444')).toBe(DAN);
  });

  it('does not find the appraiser that the person edits now', () => {
    expect(appraiserByPhone(ALL, '050-1111111', AVI.id)).toBeUndefined();
  });
});

describe('the appraiser picker', () => {
  it('shows the recently used appraisers first, newest first, when there is no text', () => {
    const uses: AppraiserUse[] = [use('c', 3), use('a', 9), use('c', 5)];

    expect(names(pickerAppraisers(ALL, uses, ''))).toEqual(['אבי לוי', 'גד מזרחי', 'בני כהן']);
  });

  it('shows at most 5 recently used appraisers', () => {
    const many: Appraiser[] = Array.from({ length: 8 }, (_: unknown, index: number): Appraiser =>
      appraiser(`id-${index}`, `שמאי ${index}`, `050-000000${index}`));
    const uses: AppraiserUse[] = many.map((item: Appraiser, index: number): AppraiserUse => use(item.id, index + 1));

    expect(names(recentAppraisers(many, uses))).toEqual(['שמאי 7', 'שמאי 6', 'שמאי 5', 'שמאי 4', 'שמאי 3']);
  });

  it('shows all the active appraisers by name when the business sent no link yet', () => {
    expect(names(pickerAppraisers(ALL, [], ''))).toEqual(['אבי לוי', 'בני כהן', 'גד מזרחי']);
  });

  it('never shows an appraiser that is not active', () => {
    expect(names(pickerAppraisers(ALL, [use('d', 9)], ''))).not.toContain('דן שמאות');
    expect(pickerAppraisers(ALL, [], 'דן')).toEqual([]);
  });

  it('searches the full list by name or by phone', () => {
    expect(names(pickerAppraisers(ALL, [use('a', 9)], 'כהן'))).toEqual(['בני כהן']);
    expect(names(pickerAppraisers(ALL, [], '054-33'))).toEqual(['גד מזרחי']);
    expect(pickerAppraisers(ALL, [], 'אין כזה')).toEqual([]);
  });
});

describe('the state of a link', () => {
  const now: Date = new Date('2026-12-13T12:00:00Z');

  it('is valid until its last moment', () => {
    expect(shareStateOf({ expiresAt: '2026-12-27T12:00:00Z', revokedAt: null }, now)).toBe(ShareState.Valid);
  });

  it('is expired from its last moment', () => {
    expect(shareStateOf({ expiresAt: '2026-12-13T12:00:00Z', revokedAt: null }, now)).toBe(ShareState.Expired);
    expect(shareStateOf({ expiresAt: '2026-12-01T12:00:00Z', revokedAt: null }, now)).toBe(ShareState.Expired);
  });

  it('is revoked when a member ended it, also after its last day', () => {
    expect(shareStateOf({ expiresAt: '2026-12-27T12:00:00Z', revokedAt: '2026-12-13T09:00:00Z' }, now))
      .toBe(ShareState.Revoked);
    expect(shareStateOf({ expiresAt: '2026-12-01T12:00:00Z', revokedAt: '2026-11-30T09:00:00Z' }, now))
      .toBe(ShareState.Revoked);
  });
});

describe('the appraiser link', () => {
  afterEach((): void => {
    setPublicAppUrl('');
  });

  it('is on the public address of the app', () => {
    setPublicAppUrl('https://garagiox.com/');

    expect(appraiserShareUrl('k3f9x2m7qb')).toBe('https://garagiox.com/a/k3f9x2m7qb');
  });

  it('is empty when the app does not know its public address', () => {
    expect(appraiserShareUrl('k3f9x2m7qb')).toBe('');
  });
});


describe('a draft that follows the stored appraiser', () => {
  const draft = { note: 'פגוש קדמי', appraiserId: 'a' };

  it('takes the stored appraiser and keeps the other edits', () => {
    expect(withStoredAppraiser(draft, 'b')).toEqual({ note: 'פגוש קדמי', appraiserId: 'b' });
  });

  it('takes the removal of the appraiser', () => {
    expect(withStoredAppraiser(draft, null).appraiserId).toBeNull();
  });

  /** The same object back tells React that nothing changed, so the screen does not render again. */
  it('gives the same draft back when the appraiser is the same', () => {
    expect(withStoredAppraiser(draft, 'a')).toBe(draft);
  });

  it('reads a ticket from before the appraiser existed as a ticket with no appraiser', () => {
    const oldDraft: { note: string; appraiserId?: string | null } = { note: 'פגוש קדמי' };

    expect(withStoredAppraiser(oldDraft, undefined)).toBe(oldDraft);
  });
});
