/**
 * This file builds the WhatsApp message that a body shop sends to an appraiser.
 * The text is not in the translation files of the apps: it is written in the
 * language of the appraiser, and a change of a screen label must not change it.
 */

import { rtlLines } from './rtlText';
import { waLink, waNumber } from './waMessage';

/** The car of the ticket, as the database function ticket_car_details() gives it. */
export interface ShareCar {
  plate: string | null;
  manufacturer: string | null;
  model: string | null;
  year: string | null;
  vehicleCode: string | null;
}

export interface AppraiserMessageInput {
  garageName: string;
  car: ShareCar;
  /** How many damage photos the ticket holds at the time of the send. */
  damagePhotos: number;
  /** The link of the public page. */
  link: string;
}

/** Manufacturer, model and year in one text. A value that the ticket does not have is left out. */
export function carDescription(car: ShareCar): string {
  return [car.manufacturer, car.model, car.year]
    .map((part: string | null): string => (part ?? '').trim())
    .filter((part: string): boolean => part !== '')
    .join(' ');
}

function carLine(car: ShareCar): string {
  const plate: string = (car.plate ?? '').trim();
  const description: string = carDescription(car);
  const parts: string[] = [plate, description].filter((part: string): boolean => part !== '');

  if (parts.length === 0) {
    return 'רכב';
  }

  return `רכב ${parts.join(' · ')}`;
}

function photosLine(damagePhotos: number): string {
  if (damagePhotos === 1) {
    return 'תמונת נזק אחת';
  }

  return `${damagePhotos} תמונות נזק`;
}

/**
 * The message has four lines: the business, the car, the number of photos and the link.
 * Each line of text starts right to left, also when the model name is in Latin letters.
 * The link line stays bare, so the chat app sees a link.
 */
export function appraiserMessage({ garageName, car, damagePhotos, link }: AppraiserMessageInput): string {
  return rtlLines([garageName.trim(), carLine(car), photosLine(damagePhotos), link]);
}

/**
 * The link that opens WhatsApp to the appraiser with the message typed in.
 * Null when the phone has no digits. The number is in the international form.
 */
export function appraiserWaLink(phone: string, message: string): string | null {
  const number: string | null = waNumber(phone);
  if (number === null) {
    return null;
  }

  return waLink(number, message);
}
