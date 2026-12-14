/**
 * This file builds the email that a body shop sends to an appraiser, and holds its daily limit.
 * It has no imports, so the same text runs in the edge function and in the tests.
 *
 * The car line is the same as in packages/shared/src/appraiserMessage.ts.
 * The two runtimes do not share modules, thus the two copies are kept equal by hand.
 */

/**
 * A business can send this many appraiser emails in 24 hours.
 * A new appraiser can hold any address, and the mail goes out under our domain.
 * Thus one business must not be able to send without a limit.
 */
export const APPRAISER_EMAIL_DAILY_LIMIT = 50;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The sending address on the verified domain, when the environment gives no other. */
export const DEFAULT_APPRAISER_EMAIL_FROM = 'Garagiox <appraisers@garagiox.com>';

/** The start of the time that the limit counts, as an ISO time. */
export function dailyWindowStart(now: Date): string {
  return new Date(now.getTime() - DAY_MS).toISOString();
}

export function hasReachedDailyLimit(sentInWindow: number): boolean {
  return sentInWindow >= APPRAISER_EMAIL_DAILY_LIMIT;
}

export interface EmailCar {
  plate: string | null;
  manufacturer: string | null;
  model: string | null;
  year: string | null;
}

export interface AppraiserEmailInput {
  garageName: string;
  appraiserName: string;
  car: EmailCar;
  damagePhotos: number;
  /** The address of the public page. */
  link: string;
  /** The address that redirects to the first damage photo. It works as long as the link does. */
  coverUrl: string;
  /** ISO time. */
  expiresAt: string;
  /** The login email of the person who sends. An answer to the mail goes to this address. */
  sender: string | null;
}

/** The address of the public page of a code, on our own domain. */
export function appraiserPageUrl(publicAppUrl: string, code: string): string {
  return `${publicAppUrl.replace(/\/+$/, '')}/a/${code}`;
}

export function appraiserCoverUrl(publicAppUrl: string, code: string): string {
  return `${appraiserPageUrl(publicAppUrl, code)}/cover`;
}

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character: string): string => HTML_ENTITIES[character]);
}

function present(value: string | null): string {
  return (value ?? '').trim();
}

function carDescription(car: EmailCar): string {
  return [car.manufacturer, car.model, car.year]
    .map(present)
    .filter((part: string): boolean => part !== '')
    .join(' ');
}

function photosText(damagePhotos: number): string {
  if (damagePhotos === 1) {
    return 'תמונת נזק אחת';
  }

  return `${damagePhotos} תמונות נזק`;
}

/**
 * The subject uses the short hyphen. A long dash in a subject shows as a
 * broken character in some mail apps.
 */
export function appraiserEmailSubject(car: EmailCar, garageName: string): string {
  const plate: string = present(car.plate);
  const parts: string[] = ['תמונות נזק', plate === '' ? '' : `רכב ${plate}`, garageName.trim()];

  return parts.filter((part: string): boolean => part !== '').join(' - ');
}

/** The last day of the link, as a date in Israel. */
export function expiryDateText(expiresAt: string): string {
  const date: Date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return new Intl.DateTimeFormat('he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

function carRow(label: string, value: string, isLeftToRight: boolean): string {
  if (value === '') {
    return '';
  }

  const direction: string = isLeftToRight ? ' dir="ltr"' : '';
  return `<tr><td style="padding:2px 0 2px 16px;color:#6b7280">${label}</td>`
    + `<td style="padding:2px 0"><b${direction}>${escapeHtml(value)}</b></td></tr>`;
}

/**
 * The body is Hebrew, right to left. The photos are not attachments: the
 * button opens the page, and the page has the photos and the ZIP download.
 */
export function appraiserEmailHtml(input: AppraiserEmailInput): string {
  const link: string = escapeHtml(input.link);
  const expiry: string = expiryDateText(input.expiresAt);
  const greeting: string = input.appraiserName.trim() === '' ? 'שלום,' : `שלום ${escapeHtml(input.appraiserName.trim())},`;

  return `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#111827;max-width:520px">
  <p>${greeting}</p>
  <p><b>${escapeHtml(input.garageName.trim())}</b> שולח אליך ${photosText(input.damagePhotos)} של הרכב:</p>
  <table style="border-collapse:collapse;margin:0 0 14px">
    ${carRow('מספר רישוי', present(input.car.plate), true)}
    ${carRow('רכב', carDescription(input.car), false)}
  </table>
  <p style="margin:0 0 14px"><a href="${link}"><img src="${escapeHtml(input.coverUrl)}" alt="תמונת נזק" width="520" style="display:block;width:100%;max-width:520px;height:auto;border-radius:10px;border:0"></a></p>
  <p style="margin:0 0 14px"><a href="${link}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 28px;border-radius:8px">צפייה בתמונות</a></p>
  <p style="color:#6b7280;font-size:13px">בדף אפשר לראות את כל התמונות ולהוריד אותן כקובץ ZIP.${expiry === '' ? '' : ` הקישור בתוקף עד <span dir="ltr">${expiry}</span>.`}</p>
  ${input.sender === null ? '' : `<p style="color:#6b7280;font-size:13px">נשלח על ידי <span dir="ltr">${escapeHtml(input.sender)}</span>. תשובה למייל זה תגיע אליו.</p>`}
  <p style="color:#9ca3af;font-size:12px">נשלח ממערכת Garagiox</p>
</div>`;
}
