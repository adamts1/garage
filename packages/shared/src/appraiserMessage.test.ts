import { describe, expect, it } from 'vitest';
import { appraiserMessage, appraiserWaLink, carDescription, type ShareCar } from './appraiserMessage';
import { RLM } from './rtlText';

const LINK = 'https://garagiox.com/a/k3f9x2m7qb';

const car = (over: Partial<ShareCar> = {}): ShareCar => ({
  plate: '12-345-67',
  manufacturer: 'טויוטה',
  model: 'COROLLA',
  year: '2019',
  vehicleCode: '0123',
  ...over,
});

const linesOf = (message: string): string[] => message.split('\n');

describe('the message to an appraiser', () => {
  it('has the business, the car, the number of photos and the link', () => {
    const message: string = appraiserMessage({ garageName: 'פחחות הצפון', car: car(), damagePhotos: 6, link: LINK });

    expect(linesOf(message)).toEqual([
      `${RLM}פחחות הצפון`,
      `${RLM}רכב 12-345-67 · טויוטה COROLLA 2019`,
      `${RLM}6 תמונות נזק`,
      LINK,
    ]);
  });

  it('leaves out the model and the year that the ticket does not have', () => {
    const message: string = appraiserMessage({
      garageName: 'פחחות הצפון',
      car: car({ model: null, year: null }),
      damagePhotos: 3,
      link: LINK,
    });

    expect(linesOf(message)[1]).toBe(`${RLM}רכב 12-345-67 · טויוטה`);
  });

  it('shows only the plate when the ticket has no car details', () => {
    const message: string = appraiserMessage({
      garageName: 'פחחות הצפון',
      car: car({ manufacturer: null, model: null, year: ' ' }),
      damagePhotos: 3,
      link: LINK,
    });

    expect(linesOf(message)[1]).toBe(`${RLM}רכב 12-345-67`);
  });

  it('starts each line of text right to left, and leaves the link bare', () => {
    const message: string = appraiserMessage({
      garageName: 'North Body Shop',
      car: car({ manufacturer: 'Toyota' }),
      damagePhotos: 2,
      link: LINK,
    });
    const lines: string[] = linesOf(message);

    expect(lines.slice(0, 3).every((line: string): boolean => line.startsWith(RLM))).toBe(true);
    expect(lines[3]).toBe(LINK);
  });

  it('says one photo in the singular', () => {
    const message: string = appraiserMessage({ garageName: 'פחחות הצפון', car: car(), damagePhotos: 1, link: LINK });

    expect(linesOf(message)[2]).toBe(`${RLM}תמונת נזק אחת`);
  });

  it('has no customer in it', () => {
    expect(carDescription(car())).toBe('טויוטה COROLLA 2019');
  });
});

describe('the WhatsApp link to an appraiser', () => {
  it('uses the phone of the appraiser in the international form', () => {
    const link: string | null = appraiserWaLink('050-1234567', 'שלום');

    expect(link).toBe(`https://api.whatsapp.com/send?phone=972501234567&text=${encodeURIComponent('שלום')}`);
  });

  it('never uses wa.me', () => {
    expect(appraiserWaLink('050-1234567', 'שלום')).not.toContain('wa.me');
  });

  it('is null when the phone has no digits', () => {
    expect(appraiserWaLink('---', 'שלום')).toBeNull();
  });
});
