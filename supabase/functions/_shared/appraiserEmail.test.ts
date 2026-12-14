import { describe, expect, it } from 'vitest';
import {
  APPRAISER_EMAIL_DAILY_LIMIT, appraiserCoverUrl, appraiserEmailHtml, appraiserEmailSubject, appraiserPageUrl,
  dailyWindowStart, expiryDateText, hasReachedDailyLimit,
  type AppraiserEmailInput, type EmailCar,
} from './appraiserEmail';

const CAR: EmailCar = { plate: '12-345-67', manufacturer: 'טויוטה', model: 'COROLLA', year: '2019' };

const INPUT: AppraiserEmailInput = {
  garageName: 'פחחות הצפון',
  appraiserName: 'אבי לוי',
  car: CAR,
  damagePhotos: 6,
  link: 'https://garagiox.com/a/k3f9x2m7qb',
  coverUrl: 'https://garagiox.com/a/k3f9x2m7qb/cover',
  expiresAt: '2026-12-27T10:00:00Z',
  sender: 'owner@example.com',
};

describe('the daily limit of appraiser emails', () => {
  it('is 50 emails for one business', () => {
    expect(APPRAISER_EMAIL_DAILY_LIMIT).toBe(50);
    expect(hasReachedDailyLimit(49)).toBe(false);
    expect(hasReachedDailyLimit(50)).toBe(true);
  });

  it('counts the last 24 hours', () => {
    expect(dailyWindowStart(new Date('2026-12-13T12:00:00Z'))).toBe('2026-12-12T12:00:00.000Z');
  });
});

describe('the addresses in the email', () => {
  it('are on our own domain', () => {
    expect(appraiserPageUrl('https://garagiox.com/', 'k3f9x2m7qb')).toBe('https://garagiox.com/a/k3f9x2m7qb');
    expect(appraiserCoverUrl('https://garagiox.com', 'k3f9x2m7qb')).toBe('https://garagiox.com/a/k3f9x2m7qb/cover');
  });
});

describe('the subject of the email', () => {
  it('names the plate and the business, with short hyphens', () => {
    expect(appraiserEmailSubject(CAR, 'פחחות הצפון')).toBe('תמונות נזק - רכב 12-345-67 - פחחות הצפון');
    expect(appraiserEmailSubject(CAR, 'פחחות הצפון')).not.toMatch(/[–—]/);
  });

  it('leaves out a plate that the ticket does not have', () => {
    expect(appraiserEmailSubject({ ...CAR, plate: null }, 'פחחות הצפון')).toBe('תמונות נזק - פחחות הצפון');
  });
});

describe('the body of the email', () => {
  const html: string = appraiserEmailHtml(INPUT);

  it('is right to left', () => {
    expect(html.startsWith('<div dir="rtl"')).toBe(true);
  });

  it('has the same details as the WhatsApp message', () => {
    expect(html).toContain('פחחות הצפון');
    expect(html).toContain('12-345-67');
    expect(html).toContain('טויוטה COROLLA 2019');
    expect(html).toContain('6 תמונות נזק');
  });

  it('has a clear button to the appraiser link, and the cover as the preview image', () => {
    expect(html).toContain('>צפייה בתמונות</a>');
    expect(html).toContain('href="https://garagiox.com/a/k3f9x2m7qb"');
    expect(html).toContain('src="https://garagiox.com/a/k3f9x2m7qb/cover"');
  });

  it('tells the last day of the link and who sent the mail', () => {
    expect(html).toContain('27.12.2026');
    expect(html).toContain('owner@example.com');
  });

  it('does not let a name break the page', () => {
    const risky: string = appraiserEmailHtml({ ...INPUT, garageName: '<script>alert(1)</script>', appraiserName: 'a"b' });

    expect(risky).not.toContain('<script>');
    expect(risky).toContain('&lt;script&gt;');
    expect(risky).toContain('a&quot;b');
  });

  it('says one photo in the singular, and has no sender line when the sender is not known', () => {
    const single: string = appraiserEmailHtml({ ...INPUT, damagePhotos: 1, sender: null });

    expect(single).toContain('תמונת נזק אחת');
    expect(single).not.toContain('תשובה למייל זה');
  });
});

describe('the last day of a link', () => {
  it('is the date in Israel, and not the date in UTC', () => {
    expect(expiryDateText('2026-12-27T23:30:00Z')).toBe('28.12.2026');
  });

  it('is empty for a text that is not a time', () => {
    expect(expiryDateText('soon')).toBe('');
  });
});
