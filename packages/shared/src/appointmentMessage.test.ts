import { describe, expect, it } from 'vitest';
import { appointmentReminder } from './appointmentMessage';
import { waLink } from './waMessage';

const RLM = '‏';

const appointment = {
  customerName: 'דנה כהן',
  /** Tuesday 8 December 2026, 09:30 in Israel. */
  startsAt: '2026-12-08T07:30:00.000Z',
  plate: '12-345-67',
};

/** The message as the customer reads it. The direction marks are not visible. */
function read(text: string): string[] {
  return text.replaceAll(RLM, '').split('\n');
}

describe('the reminder of an appointment', () => {
  it('names the customer, the garage, the day, the time, the car and the address', () => {
    const text: string = appointmentReminder({ appointment, garageName: 'מוסך הצפון', address: 'הרצל 5, חיפה' });

    expect(read(text)).toEqual([
      'שלום דנה כהן,',
      'תזכורת לתור שלך - מוסך הצפון',
      '',
      'מועד: יום שלישי, 8.12.2026 בשעה 09:30',
      'רכב: 12-345-67',
      'כתובת: הרצל 5, חיפה',
      '',
      'נשמח לראותך.',
    ]);
  });

  it('shows the time in Israel in the summer too', () => {
    const summer = { ...appointment, startsAt: '2026-07-01T07:30:00.000Z' };
    expect(read(appointmentReminder({ appointment: summer, garageName: 'מוסך' }))[3])
      .toBe('מועד: יום רביעי, 1.7.2026 בשעה 10:30');
  });

  it('names Saturday without the word day', () => {
    const saturday = { ...appointment, startsAt: '2026-12-12T08:00:00.000Z' };
    expect(read(appointmentReminder({ appointment: saturday, garageName: 'מוסך' }))[3])
      .toBe('מועד: שבת, 12.12.2026 בשעה 10:00');
  });

  it('leaves out the car and the address when there is none', () => {
    const text: string = appointmentReminder({
      appointment: { ...appointment, plate: null },
      garageName: 'מוסך הצפון',
      address: '  ',
    });

    expect(read(text).some((line: string): boolean => line.startsWith('רכב') || line.startsWith('כתובת'))).toBe(false);
  });

  it('marks each line that has text as right to left', () => {
    const lines: string[] = appointmentReminder({ appointment, garageName: 'BMW Center', address: 'x' }).split('\n');

    for (const line of lines) {
      expect(line === '' || line.startsWith(RLM)).toBe(true);
    }
  });

  it('uses a hyphen and never a long dash, and has no emoji', () => {
    const text: string = appointmentReminder({ appointment, garageName: 'מוסך הצפון', address: 'הרצל 5' });

    expect(text).not.toMatch(/[–—]/);
    expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('goes into a WhatsApp link whole', () => {
    const text: string = appointmentReminder({ appointment, garageName: 'מוסך הצפון' });
    const link: string = waLink('972501234567', text);

    expect(link.startsWith('https://api.whatsapp.com/send?phone=972501234567&text=')).toBe(true);
    expect(decodeURIComponent(link.split('&text=')[1])).toBe(text);
  });
});
