/**
 * This file builds the public page that an appraiser opens from a link.
 * It is a pure builder with no imports: it gets data and gives a text.
 * The Netlify edge function in ../edge-functions/appraiser-page.ts is a thin wrapper around it.
 *
 * The page shows the car and the damage photos. It never shows the customer.
 * Each value that goes into the page is escaped, because a person typed it.
 */

/* ------------------------------------------------------------------ address */

/** The alphabet and the length of new_appraiser_share_code() in the database, exactly. */
const SHARE_CODE_PATTERN = /^[a-km-np-z2-9]{10}$/;

/** The first part of the path that this page lives on. */
export const PAGE_PATH = 'a';

export enum RouteKind {
  /** /a/<code>: the page. */
  Page = 'page',
  /** /a/<code>/cover: a redirect to the first damage photo. */
  Cover = 'cover',
  /** /a/<code>/photos.json: the data again, with new photo addresses. */
  Photos = 'photos',
}

export interface PageRoute {
  code: string;
  kind: RouteKind;
}

const COVER_SEGMENT = 'cover';
const PHOTOS_SEGMENT = 'photos.json';

/** Null for a path that is not one of the three addresses, and for a text that is not a code. */
export function routeOf(pathname: string): PageRoute | null {
  const segments: string[] = pathname.split('/').filter((segment: string): boolean => segment !== '');
  if (segments.length < 2 || segments.length > 3 || segments[0] !== PAGE_PATH) {
    return null;
  }

  const code: string = segments[1];
  if (!SHARE_CODE_PATTERN.test(code)) {
    return null;
  }

  if (segments.length === 2) {
    return { code, kind: RouteKind.Page };
  }
  if (segments[2] === COVER_SEGMENT) {
    return { code, kind: RouteKind.Cover };
  }
  if (segments[2] === PHOTOS_SEGMENT) {
    return { code, kind: RouteKind.Photos };
  }

  return null;
}

/* --------------------------------------------------------------------- data */

export enum PageState {
  Valid = 'valid',
  Expired = 'expired',
  Revoked = 'revoked',
}

export interface PageGarage {
  name: string;
  phone: string | null;
}

export interface PageCar {
  plate: string | null;
  manufacturer: string | null;
  model: string | null;
  year: string | null;
  vehicleCode: string | null;
}

/** A link that is expired or revoked. The page shows the business, and no car. */
export interface ClosedPageShare {
  state: PageState.Expired | PageState.Revoked;
  garage: PageGarage;
}

export interface OpenPageShare {
  state: PageState.Valid;
  garage: PageGarage;
  ticketKey: string;
  car: PageCar;
  /** ISO time of the first damage photo, or null. */
  photoDate: string | null;
  /** ISO time. */
  expiresAt: string;
  /** The signed addresses of the damage photos. */
  photoUrls: string[];
}

export type PageShare = ClosedPageShare | OpenPageShare;

type Fields = Record<string, unknown>;

function fieldsOf(value: unknown): Fields {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Fields;
  }

  return {};
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function garageOf(value: unknown): PageGarage {
  const fields: Fields = fieldsOf(value);

  return {
    name: textOrNull(fields.name) ?? '',
    phone: textOrNull(fields.phone),
  };
}

function carOf(value: unknown): PageCar {
  const fields: Fields = fieldsOf(value);

  return {
    plate: textOrNull(fields.plate),
    manufacturer: textOrNull(fields.manufacturer),
    model: textOrNull(fields.model),
    year: textOrNull(fields.year),
    vehicleCode: textOrNull(fields.vehicleCode),
  };
}

/** A photo address goes into the page only when it is a web address. */
function isWebAddress(value: string): boolean {
  return /^https?:\/\//.test(value);
}

function photoUrlsOf(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((photo: unknown): string | null => textOrNull(fieldsOf(photo).url))
    .filter((url: string | null): url is string => url !== null && isWebAddress(url));
}

/**
 * Reads the answer of the `appraiser` function.
 * Null when the answer is not a share: the code is not known, or the server failed.
 */
export function shareOf(value: unknown): PageShare | null {
  const fields: Fields = fieldsOf(value);
  const garage: PageGarage = garageOf(fields.garage);

  if (fields.state === PageState.Expired || fields.state === PageState.Revoked) {
    return { state: fields.state, garage };
  }
  if (fields.state !== PageState.Valid) {
    return null;
  }

  return {
    state: PageState.Valid,
    garage,
    ticketKey: textOrNull(fields.ticketKey) ?? '',
    car: carOf(fields.car),
    photoDate: textOrNull(fields.photoDate),
    expiresAt: textOrNull(fields.expiresAt) ?? '',
    photoUrls: photoUrlsOf(fields.photos),
  };
}

/* --------------------------------------------------------------------- text */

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

/** JSON that is safe inside a script element: no text in it can end the element. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

const ISRAEL_TIME = 'Asia/Jerusalem';

function israelDateParts(isoTime: string): Record<string, string> | null {
  const date: Date = new Date(isoTime);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const parts: Record<string, string> = {};
  const formatter: Intl.DateTimeFormat = new Intl.DateTimeFormat('en-GB', {
    timeZone: ISRAEL_TIME,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  for (const part of formatter.formatToParts(date)) {
    parts[part.type] = part.value;
  }

  return parts;
}

/** A date as a person in Israel reads it: 27.12.2026. Empty for a text that is not a time. */
export function dateText(isoTime: string | null): string {
  const parts: Record<string, string> | null = isoTime === null ? null : israelDateParts(isoTime);
  if (parts === null) {
    return '';
  }

  return `${parts.day}.${parts.month}.${parts.year}`;
}

/** A date for a file name: 2026-12-27. Empty for a text that is not a time. */
function fileDate(isoTime: string | null): string {
  const parts: Record<string, string> | null = isoTime === null ? null : israelDateParts(isoTime);
  if (parts === null) {
    return '';
  }

  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Only letters, digits and the hyphen stay. A file name must be safe on each computer. */
function fileSafe(text: string): string {
  return text.replace(/[^0-9A-Za-z֐-׿-]+/g, '-').replace(/^-+|-+$/g, '');
}

/** The name of the ZIP file, without its ending: <plate>_<date>. */
export function zipBaseName(share: OpenPageShare): string {
  const plate: string = fileSafe(share.car.plate ?? '');
  const date: string = fileDate(share.photoDate);
  const parts: string[] = [plate === '' ? 'photos' : plate, date].filter((part: string): boolean => part !== '');

  return parts.join('_');
}

function carDescription(car: PageCar): string {
  return [car.manufacturer, car.model, car.year]
    .filter((part: string | null): part is string => part !== null)
    .join(' ');
}

function photosText(count: number): string {
  if (count === 1) {
    return 'תמונת נזק אחת';
  }

  return `${count} תמונות נזק`;
}

/** The digits of a phone, with the plus sign of the international form. */
function phoneLink(phone: string): string {
  return `tel:${phone.replace(/[^0-9+]/g, '')}`;
}

/* ------------------------------------------------------------------- pieces */

/** The addresses that the page names. The edge function builds them from the request. */
export interface PageOptions {
  /** The address of the page itself. */
  pageUrl: string;
  /** The address that redirects to the first damage photo. The link preview uses it. */
  coverUrl: string;
  /** The address that gives the data again, with new photo addresses. */
  photosUrl: string;
  /** The address of the JSZip file on our own domain. */
  zipScriptUrl: string;
  /** The inline script runs only with this value. The edge function makes a new one for each request. */
  scriptNonce: string;
}

/** A fixed version, so a change of the library never reaches this page by itself. */
export const ZIP_SCRIPT_PATH = '/vendor/jszip-3.10.1.min.js';

export function pageOptionsOf(origin: string, code: string, scriptNonce: string): PageOptions {
  const pageUrl: string = `${origin.replace(/\/+$/, '')}/${PAGE_PATH}/${code}`;

  return {
    pageUrl,
    coverUrl: `${pageUrl}/${COVER_SEGMENT}`,
    photosUrl: `/${PAGE_PATH}/${code}/${PHOTOS_SEGMENT}`,
    zipScriptUrl: ZIP_SCRIPT_PATH,
    scriptNonce,
  };
}

const STYLES = `
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#eae7dd;color:#0d1321;font-family:Rubik,"Noto Sans Hebrew",system-ui,-apple-system,"Segoe UI",Arial,sans-serif;font-size:16px;line-height:1.5}
body.locked{overflow:hidden}
.top{background:#1d2d44;color:#fff;padding:16px 0}
.top-in,.main{max-width:760px;margin:0 auto}
.top-in{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 16px}
.garage{font-size:20px;font-weight:700}
.ticket{color:#c9d3e0;font-size:14px}
.call{display:inline-flex;align-items:center;gap:8px;flex:none;background:#f0ebd8;color:#1d2d44;text-decoration:none;font-weight:700;padding:10px 16px;border-radius:999px}
.main{padding:16px}
.card{background:#fff;border:1px solid #e0dccf;border-radius:14px;padding:16px;margin-bottom:16px}
.title{margin:0 0 12px;font-size:18px}
.facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 16px;margin:0}
.facts div{min-width:0}
.facts dt{color:#52708f;font-size:13px}
.facts dd{margin:0;font-weight:700;overflow-wrap:anywhere}
.zip{display:flex;width:100%;align-items:center;justify-content:center;gap:10px;background:#3e5c76;color:#fff;border:0;border-radius:12px;padding:14px 16px;font:inherit;font-weight:700;cursor:pointer}
.zip:disabled{opacity:.6;cursor:default}
.status{min-height:24px;margin:8px 0 12px;text-align:center;color:#52708f;font-size:14px}
.status a{color:#1d2d44;font-weight:700}
.status small{display:block;font-size:13px}
.other{margin:0 0 12px;text-align:center}
.other button{background:none;border:0;padding:8px;color:#3e5c76;font:inherit;font-size:14px;text-decoration:underline;cursor:pointer}
.other button:disabled{opacity:.6;cursor:default}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-bottom:16px}
.photo{display:block;padding:0;border:0;border-radius:10px;overflow:hidden;background:#d9d5c8;aspect-ratio:4/3;cursor:zoom-in}
.photo img{display:block;width:100%;height:100%;object-fit:cover}
.note{text-align:center;color:#52708f;font-size:14px;margin:0 0 8px}
.foot{text-align:center;color:#748cab;font-size:12px;padding:8px 16px 24px}
.viewer{position:fixed;inset:0;z-index:10;background:#0d1321;display:flex;flex-direction:column}
.viewer[hidden]{display:none}
.viewer-bar{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;color:#fff}
.viewer-button{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;border:0;border-radius:999px;background:rgba(255,255,255,.14);color:#fff;font:inherit;font-size:22px;cursor:pointer}
.track{flex:1;display:flex;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;scrollbar-width:none}
.track::-webkit-scrollbar{display:none}
.slide{flex:none;width:100%;height:100%;display:flex;align-items:center;justify-content:center;scroll-snap-align:center}
.slide img{max-width:100%;max-height:100%;object-fit:contain}
.arrow{position:absolute;top:50%;margin-top:-22px;display:none}
.arrow.previous{left:12px}
.arrow.next{right:12px}
.invalid{max-width:420px;margin:12vh auto 0;padding:0 16px;text-align:center}
.invalid h1{font-size:24px;margin:0 0 8px}
.invalid p{color:#52708f;margin:0 0 20px}
.invalid .call{background:#1d2d44;color:#fff}
@media (min-width:640px){.grid{grid-template-columns:repeat(3,minmax(0,1fr))}.facts{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (hover:hover){.arrow{display:inline-flex}}
`;

const PHONE_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>';

const DOWNLOAD_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>';

/** No call button when the business has no phone. */
function callButton(garage: PageGarage): string {
  if (garage.phone === null) {
    return '';
  }

  return `<a class="call" href="${escapeHtml(phoneLink(garage.phone))}">${PHONE_ICON}<span>התקשרו</span></a>`;
}

function fact(label: string, value: string | null, isLeftToRight: boolean = false): string {
  if (value === null || value === '') {
    return '';
  }

  const direction: string = isLeftToRight ? ' dir="ltr"' : '';
  return `<div><dt>${label}</dt><dd><span${direction}>${escapeHtml(value)}</span></dd></div>`;
}

/**
 * The car record holds the manufacturer and the model as two values. A ticket
 * with no car record holds one text for the two, and the page calls it "רכב".
 */
function carFacts(share: OpenPageShare): string {
  const { car } = share;
  const makeFacts: string = car.model === null
    ? fact('רכב', car.manufacturer)
    : fact('יצרן', car.manufacturer) + fact('דגם', car.model);

  return [
    fact('מספר רישוי', car.plate, true),
    makeFacts,
    fact('קוד דגם', car.vehicleCode, true),
    fact('שנת ייצור', car.year, true),
    fact('תאריך צילום', dateText(share.photoDate), true),
  ].join('');
}

function gridPhoto(url: string, index: number): string {
  return `<button class="photo" type="button" data-index="${index}" aria-label="תמונה ${index + 1}">`
    + `<img src="${escapeHtml(url)}" alt="תמונת נזק ${index + 1}" loading="lazy" decoding="async"></button>`;
}

function viewerSlide(url: string, index: number): string {
  return `<div class="slide"><img src="${escapeHtml(url)}" alt="תמונת נזק ${index + 1}" loading="lazy" decoding="async"></div>`;
}

/**
 * The script of the page: the full-screen viewer and the two ways to get all the photos.
 * The viewer is a row of photos that the browser scrolls and snaps, thus a
 * swipe needs no code.
 *
 * On a computer the button downloads one ZIP. The ZIP is built in the browser:
 * the server does no ZIP work.
 *
 * On an iPhone or an iPad a download goes to the Files app, in a folder that
 * depends on the browser, and a person does not find it. Thus the button
 * opens the share sheet of the phone with the photo files. The sheet saves
 * them to the Photos app, or sends them on. The ZIP stays as the second choice.
 */
const PAGE_SCRIPT = `
(function () {
  var data = JSON.parse(document.getElementById('share-data').textContent);
  var viewer = document.getElementById('viewer');
  var track = document.getElementById('viewer-track');
  var count = document.getElementById('viewer-count');
  var zipButton = document.getElementById('zip');
  var zipLabel = document.getElementById('zip-label');
  var zipStatus = document.getElementById('zip-status');
  var zipOther = document.getElementById('zip-other');
  var zipSecond = document.getElementById('zip-second');

  function shownIndex() {
    return Math.round(track.scrollLeft / track.clientWidth);
  }
  function showCount() {
    count.textContent = (shownIndex() + 1) + ' / ' + track.children.length;
  }
  function openViewer(index) {
    viewer.hidden = false;
    document.body.classList.add('locked');
    track.scrollLeft = index * track.clientWidth;
    showCount();
    document.getElementById('viewer-close').focus();
  }
  function closeViewer() {
    viewer.hidden = true;
    document.body.classList.remove('locked');
  }
  function move(step) {
    track.scrollBy({ left: step * track.clientWidth, behavior: 'smooth' });
  }

  document.querySelectorAll('.photo').forEach(function (button) {
    button.addEventListener('click', function () {
      openViewer(Number(button.getAttribute('data-index')));
    });
  });
  track.addEventListener('scroll', showCount);
  document.getElementById('viewer-close').addEventListener('click', closeViewer);
  document.getElementById('viewer-previous').addEventListener('click', function () { move(-1); });
  document.getElementById('viewer-next').addEventListener('click', function () { move(1); });
  document.addEventListener('keydown', function (event) {
    if (viewer.hidden) { return; }
    if (event.key === 'Escape') { closeViewer(); }
    if (event.key === 'ArrowLeft') { move(-1); }
    if (event.key === 'ArrowRight') { move(1); }
  });

  /* A page that stayed open for hours holds photo addresses that are dead.
     Thus the download asks for new addresses first. */
  async function freshPhotoUrls() {
    var response = await fetch(data.photosUrl, { cache: 'no-store' });
    var share = response.ok ? await response.json() : null;
    if (!share || share.state !== 'valid' || !Array.isArray(share.photos) || share.photos.length === 0) {
      throw new Error('link');
    }
    return share.photos.map(function (photo) { return photo.url; });
  }
  function fileName(index) {
    return data.zipName + '_' + String(index + 1).padStart(2, '0') + '.jpg';
  }
  function setBusy(isBusy) {
    zipButton.disabled = isBusy;
    zipSecond.disabled = isBusy;
  }
  function failureText(error) {
    return error && error.message === 'link' ? 'הקישור כבר אינו בתוקף.' : 'ההורדה נכשלה. נסו שוב.';
  }
  async function photoBlobs() {
    var urls = await freshPhotoUrls();
    var blobs = [];
    for (var index = 0; index < urls.length; index += 1) {
      zipStatus.textContent = 'מוריד תמונה ' + (index + 1) + ' מתוך ' + urls.length + '…';
      var photo = await fetch(urls[index]);
      if (!photo.ok) { throw new Error('photo'); }
      blobs.push(await photo.blob());
    }
    return blobs;
  }

  /* An iPad says that it is a Mac. Only its touch screen tells the two apart. */
  var isApplePhone = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function canShareFiles() {
    try {
      return typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
        && navigator.canShare({ files: [new File([''], 'photo.jpg', { type: 'image/jpeg' })] });
    } catch (error) {
      return false;
    }
  }

  /* The address of the last ZIP. It lives while its link is on the page, and no longer. */
  var zipAddress = '';
  /* The browser gets the first try. Some browsers refuse a download that
     starts seconds after the press. Thus the link stays for the person to press. */
  function offerZip(blob) {
    if (zipAddress !== '') { URL.revokeObjectURL(zipAddress); }
    zipAddress = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = zipAddress;
    link.download = data.zipName + '.zip';
    link.textContent = 'לחצו כאן לשמירת הקובץ';
    zipStatus.textContent = 'הקובץ מוכן. ההורדה לא התחילה? ';
    zipStatus.appendChild(link);
    if (isApplePhone) {
      var hint = document.createElement('small');
      hint.textContent = 'באייפון הקובץ נשמר באפליקציית ״קבצים״.';
      zipStatus.appendChild(hint);
    }
    link.click();
  }
  async function downloadZip() {
    if (typeof JSZip === 'undefined') {
      zipStatus.textContent = 'ההורדה לא זמינה כרגע. אפשר לשמור כל תמונה בנפרד.';
      return;
    }
    setBusy(true);
    try {
      var blobs = await photoBlobs();
      var zip = new JSZip();
      blobs.forEach(function (blob, index) { zip.file(fileName(index), blob); });
      zipStatus.textContent = 'מכין את הקובץ…';
      offerZip(await zip.generateAsync({ type: 'blob' }));
    } catch (error) {
      zipStatus.textContent = failureText(error);
    } finally {
      setBusy(false);
    }
  }

  /* The photo files that wait for the share sheet, and when they were read.
     The link is live, thus files that are some minutes old are read again. */
  var readyFiles = null;
  var readyAt = 0;
  var READY_FOR_MS = 5 * 60 * 1000;
  async function sharePhotos() {
    setBusy(true);
    try {
      /* With files that are ready there is no wait before the share call.
         The phone opens the sheet only in the same step as a press. */
      if (readyFiles === null || Date.now() - readyAt > READY_FOR_MS) {
        readyFiles = null;
        var blobs = await photoBlobs();
        readyFiles = blobs.map(function (blob, index) {
          return new File([blob], fileName(index), { type: 'image/jpeg' });
        });
        readyAt = Date.now();
      }
      await navigator.share({ files: readyFiles });
      readyFiles = null;
      zipStatus.textContent = '';
    } catch (error) {
      if (error && error.name === 'AbortError') {
        /* The person closed the sheet. The files stay ready for the next press. */
        zipStatus.textContent = '';
      } else if (error && error.name === 'NotAllowedError' && readyFiles !== null) {
        /* The photos took longer to read than the phone waits after a press. */
        zipLabel.textContent = 'שמירת התמונות';
        zipStatus.textContent = 'התמונות מוכנות. לחצו שוב על הכפתור כדי לשמור אותן.';
      } else {
        readyFiles = null;
        zipStatus.textContent = failureText(error);
      }
    } finally {
      setBusy(false);
    }
  }

  if (zipButton) {
    var sharesPhotos = isApplePhone && canShareFiles();
    if (sharesPhotos) {
      zipLabel.textContent = 'שמירת כל התמונות';
      zipOther.hidden = false;
    }
    zipButton.addEventListener('click', sharesPhotos ? sharePhotos : downloadZip);
    zipSecond.addEventListener('click', downloadZip);
  }
})();
`;

function documentHtml(head: string, body: string): string {
  return `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="format-detection" content="telephone=no">
${head}
<style>${STYLES}</style>
</head>
<body>
${body}
</body>
</html>`;
}

/* -------------------------------------------------------------------- pages */

/** The title of the page and of the link preview. It uses the short hyphen. */
export function pageTitle(share: OpenPageShare): string {
  const plate: string = share.car.plate === null ? '' : `רכב ${share.car.plate}`;

  return ['תמונות נזק', plate, share.garage.name].filter((part: string): boolean => part !== '').join(' - ');
}

function previewDescription(share: OpenPageShare): string {
  return [share.garage.name, carDescription(share.car), photosText(share.photoUrls.length)]
    .filter((part: string): boolean => part !== '')
    .join(' · ');
}

/** The Open Graph tags give WhatsApp its preview. The image is the cover address, which never dies while the link lives. */
function previewTags(share: OpenPageShare, options: PageOptions): string {
  const title: string = escapeHtml(pageTitle(share));
  const description: string = escapeHtml(previewDescription(share));
  const image: string = share.photoUrls.length === 0
    ? ''
    : `<meta property="og:image" content="${escapeHtml(options.coverUrl)}">\n<meta name="twitter:card" content="summary_large_image">`;

  return `<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:locale" content="he_IL">
<meta property="og:site_name" content="Garagiox">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${escapeHtml(options.pageUrl)}">
${image}`;
}

function photosPart(share: OpenPageShare): string {
  if (share.photoUrls.length === 0) {
    return '<p class="note">אין כרגע תמונות נזק בכרטיס.</p>';
  }

  /**
   * The page comes with the ZIP button, which is right for a computer.
   * On an iPhone the script changes the label, and shows the ZIP as the second choice.
   */
  return `<button class="zip" id="zip" type="button">${DOWNLOAD_ICON}<span id="zip-label">הורדת כל התמונות (ZIP)</span></button>
<p class="status" id="zip-status" role="status" aria-live="polite"></p>
<p class="other" id="zip-other" hidden><button id="zip-second" type="button">הורדה כקובץ ZIP</button></p>
<section class="grid" aria-label="תמונות נזק">${share.photoUrls.map(gridPhoto).join('')}</section>`;
}

function viewerPart(share: OpenPageShare): string {
  return `<div class="viewer" id="viewer" role="dialog" aria-modal="true" aria-label="תמונות נזק" hidden>
<div class="viewer-bar">
<button class="viewer-button" id="viewer-close" type="button" aria-label="סגירה">&times;</button>
<span id="viewer-count" dir="ltr"></span>
</div>
<div class="track" id="viewer-track" dir="ltr">${share.photoUrls.map(viewerSlide).join('')}</div>
<button class="viewer-button arrow previous" id="viewer-previous" type="button" aria-label="התמונה הקודמת">&#8249;</button>
<button class="viewer-button arrow next" id="viewer-next" type="button" aria-label="התמונה הבאה">&#8250;</button>
</div>`;
}

/** The page of a valid link. */
export function validPageHtml(share: OpenPageShare, options: PageOptions): string {
  const expiry: string = dateText(share.expiresAt);
  const scriptData: string = scriptJson({
    photosUrl: options.photosUrl,
    zipName: zipBaseName(share),
  });
  const ticketLine: string = share.ticketKey === '' ? '' : `<div class="ticket">כרטיס <span dir="ltr">${escapeHtml(share.ticketKey)}</span></div>`;
  const nonce: string = escapeHtml(options.scriptNonce);

  const body: string = `<header class="top"><div class="top-in">
<div><div class="garage">${escapeHtml(share.garage.name)}</div>${ticketLine}</div>
${callButton(share.garage)}
</div></header>
<main class="main">
<section class="card">
<h1 class="title">פרטי הרכב</h1>
<dl class="facts">${carFacts(share)}</dl>
</section>
${photosPart(share)}
${expiry === '' ? '' : `<p class="note">הקישור בתוקף עד <span dir="ltr">${expiry}</span></p>`}
</main>
<footer class="foot">נשלח באמצעות Garagiox</footer>
${viewerPart(share)}
<script id="share-data" type="application/json">${scriptData}</script>
<script src="${escapeHtml(options.zipScriptUrl)}" defer></script>
<script nonce="${nonce}">${PAGE_SCRIPT}</script>`;

  return documentHtml(previewTags(share, options), body);
}

/**
 * The page of a link that does not show a car.
 * garage is null when the code was never real. A code that was real shows
 * the business and a call button, so the appraiser can ask for a new link.
 */
export function invalidPageHtml(garage: PageGarage | null): string {
  const business: string = garage === null || garage.name === ''
    ? '<p>אפשר לבקש קישור חדש מבית העסק ששלח אותו.</p>'
    : `<p>אפשר לבקש קישור חדש מ<b>${escapeHtml(garage.name)}</b>.</p>${callButton(garage)}`;

  return documentHtml(
    '<title>הקישור אינו בתוקף</title>',
    `<main class="invalid"><h1>הקישור אינו בתוקף</h1>${business}</main>`,
  );
}

export interface BuiltPage {
  status: number;
  html: string;
}

const STATUS_OK = 200;
const STATUS_NOT_FOUND = 404;
const STATUS_GONE = 410;

/** The page for the answer of the data function. null is a code that is not known. */
export function buildPage(share: PageShare | null, options: PageOptions): BuiltPage {
  if (share === null) {
    return { status: STATUS_NOT_FOUND, html: invalidPageHtml(null) };
  }
  if (share.state !== PageState.Valid) {
    return { status: STATUS_GONE, html: invalidPageHtml(share.garage) };
  }

  return { status: STATUS_OK, html: validPageHtml(share, options) };
}

/**
 * The security policy of the page. Scripts run only from our own domain or
 * with the nonce of this answer. The photos come from the storage, thus an
 * image from any address is permitted, and the ZIP download fetches them.
 * http is in the list for a local stack only. A real page is on https, where
 * a browser refuses an http photo before this policy is read.
 */
export function contentSecurityPolicy(scriptNonce: string): string {
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `script-src 'self' 'nonce-${scriptNonce}'`,
    'img-src https: http: data: blob:',
    "connect-src 'self' https: http:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}
