/**
 * This file checks a demo request from the marketing page and makes its email.
 * The marketing-lead function uses it. The code is pure and has tests.
 */

export const DEFAULT_LEAD_EMAIL_FROM = 'Garagiox <leads@garagiox.com>';

/**
 * The public contact address of the business, as on the privacy page.
 * The secret LEAD_EMAIL_TO replaces it.
 */
export const DEFAULT_LEAD_EMAIL_TO = 'tsityat.ai.agency@gmail.com';

/**
 * The values are equal to the language of the page, as in src/pages/Landing/languages.ts.
 */
export enum LeadLanguage {
  Hebrew = 'he',
  Arabic = 'ar',
}

/**
 * The ids that Google Ads adds to the address of the page after a click on an ad.
 * An iPhone click can carry gbraid or wbraid in place of gclid.
 */
export interface AdClickIds {
  gclid: string | null;
  gbraid: string | null;
  wbraid: string | null;
}

export interface MarketingLead {
  name: string;
  garage: string | null;
  phone: string;
  language: LeadLanguage;
  adClickIds: AdClickIds;
  /** The page makes one id for each attempt. Resend sends one email for one id. */
  requestId: string;
}

export enum LeadCheck {
  Valid = 'valid',
  /** A program filled the hidden field. A person does not see that field. */
  Bot = 'bot',
  Invalid = 'invalid',
}

export type LeadReading =
  | { check: LeadCheck.Valid; lead: MarketingLead }
  | { check: LeadCheck.Bot }
  | { check: LeadCheck.Invalid };

const MAX_NAME_LENGTH = 100;
const MIN_PHONE_DIGITS = 9;
const MAX_PHONE_DIGITS = 15;
const PHONE_PATTERN = /^\+?[\d\s()-]+$/;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
const AD_CLICK_ID_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;

type Fields = Record<string, unknown>;

function fieldsOf(value: unknown): Fields {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Fields;
  }

  return {};
}

/**
 * The function removes line breaks and repeated spaces.
 * A line break in the name must not change the subject of the email.
 */
function singleLine(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }

  return value.replace(/\s+/g, ' ').trim();
}

function isValidPhone(phone: string): boolean {
  const digitCount: number = phone.replace(/\D/g, '').length;

  return PHONE_PATTERN.test(phone) && digitCount >= MIN_PHONE_DIGITS && digitCount <= MAX_PHONE_DIGITS;
}

function languageOf(value: unknown): LeadLanguage {
  return value === LeadLanguage.Arabic ? LeadLanguage.Arabic : LeadLanguage.Hebrew;
}

/**
 * A click id that has an unknown form is not useful for the campaign.
 * Thus the function drops it and keeps the lead.
 */
function adClickIdOf(value: unknown): string | null {
  return typeof value === 'string' && AD_CLICK_ID_PATTERN.test(value) ? value : null;
}

function adClickIdsOf(value: unknown): AdClickIds {
  const fields: Fields = fieldsOf(value);

  return {
    gclid: adClickIdOf(fields.gclid),
    gbraid: adClickIdOf(fields.gbraid),
    wbraid: adClickIdOf(fields.wbraid),
  };
}

/**
 * Reads the body of the request. The field "website" is the hidden trap field.
 */
export function readLead(body: unknown): LeadReading {
  const fields: Fields = fieldsOf(body);

  if (singleLine(fields.website) !== '') {
    return { check: LeadCheck.Bot };
  }

  const name: string = singleLine(fields.name);
  const garage: string = singleLine(fields.garage);
  const phone: string = singleLine(fields.phone);
  const requestId: string = singleLine(fields.requestId);

  const isNameValid: boolean = name !== '' && name.length <= MAX_NAME_LENGTH;
  const isGarageValid: boolean = garage.length <= MAX_NAME_LENGTH;
  if (!isNameValid || !isGarageValid || !isValidPhone(phone) || !REQUEST_ID_PATTERN.test(requestId)) {
    return { check: LeadCheck.Invalid };
  }

  return {
    check: LeadCheck.Valid,
    lead: {
      name,
      garage: garage === '' ? null : garage,
      phone,
      language: languageOf(fields.language),
      adClickIds: adClickIdsOf(fields.adClickIds),
      requestId,
    },
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Gives the phone in international form without "+", for a WhatsApp link.
 * An Israeli number that starts with 0 gets the code 972.
 */
export function internationalPhone(phone: string): string {
  const digits: string = phone.replace(/\D/g, '');

  if (digits.startsWith('0')) {
    return `972${digits.slice(1)}`;
  }

  return digits;
}

export function leadEmailSubject(lead: MarketingLead): string {
  const garagePart: string = lead.garage === null ? '' : ` - ${lead.garage}`;

  return `בקשת הדגמה מהאתר: ${lead.name}${garagePart}`;
}

function tableRow(label: string, valueHtml: string): string {
  return `<tr><td style="padding:6px 12px;color:#5b6577">${label}</td>`
    + `<td style="padding:6px 12px;font-weight:600">${valueHtml}</td></tr>`;
}

function campaignRows(adClickIds: AdClickIds): string[] {
  const entries: [string, string | null][] = [
    ['gclid', adClickIds.gclid],
    ['gbraid', adClickIds.gbraid],
    ['wbraid', adClickIds.wbraid],
  ];

  return entries
    .filter((entry: [string, string | null]): entry is [string, string] => entry[1] !== null)
    .map(([label, value]: [string, string]) => tableRow(label, `<code dir="ltr">${escapeHtml(value)}</code>`));
}

/**
 * The email goes to the business, so it is in Hebrew for each page language.
 * The WhatsApp link lets the business answer from the phone with one tap.
 */
export function leadEmailHtml(lead: MarketingLead, receivedAt: Date): string {
  const phone: string = escapeHtml(lead.phone);
  const whatsappLink: string = `https://wa.me/${internationalPhone(lead.phone)}`;
  const languageName: string = lead.language === LeadLanguage.Arabic ? 'ערבית' : 'עברית';
  const timeText: string = receivedAt.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' });

  const rows: string[] = [
    tableRow('שם', escapeHtml(lead.name)),
    tableRow('מוסך', lead.garage === null ? '-' : escapeHtml(lead.garage)),
    tableRow('טלפון', `<a href="tel:${phone}" dir="ltr">${phone}</a> | <a href="${whatsappLink}">וואטסאפ</a>`),
    tableRow('שפת הדף', languageName),
    tableRow('התקבל', escapeHtml(timeText)),
    ...campaignRows(lead.adClickIds),
  ];

  return `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;color:#1b2740">`
    + `<p>בקשת הדגמה חדשה מדף השיווק של Garagiox.</p>`
    + `<table style="border-collapse:collapse">${rows.join('')}</table>`
    + `</div>`;
}
