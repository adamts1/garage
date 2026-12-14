import { describe, expect, it } from 'vitest';
import {
  buildPage, contentSecurityPolicy, dateText, invalidPageHtml, pageOptionsOf, PageState, pageTitle, RouteKind,
  routeOf, shareOf, validPageHtml, zipBaseName, ZIP_SCRIPT_PATH,
  type OpenPageShare, type PageOptions, type PageShare,
} from './page';

const CODE = 'k3f9x2m7qb';
const OPTIONS: PageOptions = pageOptionsOf('https://garagiox.com', CODE, 'nonce-1');

/** The answer of the `appraiser` function for a valid link. */
const VALID_DATA = {
  state: 'valid',
  garage: { name: 'פחחות הצפון', phone: '04-123 4567' },
  ticketKey: 'GAR-48',
  car: { plate: '12-345-67', manufacturer: 'טויוטה', model: 'COROLLA', year: '2019', vehicleCode: '0123' },
  photoDate: '2026-12-13T08:00:00Z',
  expiresAt: '2026-12-27T10:00:00Z',
  photos: [
    { url: 'https://storage.test/one.jpg?token=a&x=1' },
    { url: 'https://storage.test/two.jpg?token=b' },
  ],
};

function openShare(data: unknown = VALID_DATA): OpenPageShare {
  const share: PageShare | null = shareOf(data);
  if (share === null || share.state !== PageState.Valid) {
    throw new Error('the test data is not a valid share');
  }

  return share;
}

describe('the addresses of the appraiser page', () => {
  it('knows the page, the cover and the photo data', () => {
    expect(routeOf(`/a/${CODE}`)).toEqual({ code: CODE, kind: RouteKind.Page });
    expect(routeOf(`/a/${CODE}/`)).toEqual({ code: CODE, kind: RouteKind.Page });
    expect(routeOf(`/a/${CODE}/cover`)).toEqual({ code: CODE, kind: RouteKind.Cover });
    expect(routeOf(`/a/${CODE}/photos.json`)).toEqual({ code: CODE, kind: RouteKind.Photos });
  });

  it('refuses a text that is not a code, and any other path', () => {
    expect(routeOf('/a')).toBeNull();
    expect(routeOf('/a/short')).toBeNull();
    expect(routeOf('/a/K3F9X2M7QB')).toBeNull();
    expect(routeOf(`/a/${CODE}/other`)).toBeNull();
    expect(routeOf(`/b/${CODE}`)).toBeNull();
    expect(routeOf(`/a/${CODE}/cover/more`)).toBeNull();
  });

  it('builds the addresses of one code on our own domain', () => {
    expect(OPTIONS).toEqual({
      pageUrl: `https://garagiox.com/a/${CODE}`,
      coverUrl: `https://garagiox.com/a/${CODE}/cover`,
      photosUrl: `/a/${CODE}/photos.json`,
      zipScriptUrl: ZIP_SCRIPT_PATH,
      scriptNonce: 'nonce-1',
    });
  });
});

describe('the page of a valid link', () => {
  const html: string = validPageHtml(openShare(), OPTIONS);

  it('is a Hebrew page, right to left, that search engines do not list', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<html lang="he" dir="rtl">');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
  });

  it('shows the business, the ticket number and a call button', () => {
    expect(html).toContain('<div class="garage">פחחות הצפון</div>');
    expect(html).toContain('GAR-48');
    expect(html).toContain('href="tel:041234567"');
  });

  it('shows the plate, the manufacturer, the model, the degem, the year and the photo date', () => {
    for (const value of ['12-345-67', 'טויוטה', 'COROLLA', '0123', '2019', '13.12.2026']) {
      expect(html).toContain(value);
    }
    expect(html).toContain('<dt>קוד דגם</dt>');
    expect(html).toContain('<dt>תאריך צילום</dt>');
  });

  it('shows each damage photo in the grid and in the full-screen viewer', () => {
    expect(html.split('src="https://storage.test/one.jpg?token=a&amp;x=1"')).toHaveLength(3);
    expect(html.split('src="https://storage.test/two.jpg?token=b"')).toHaveLength(3);
    expect(html).toContain('data-index="1"');
  });

  it('has the ZIP button, and loads JSZip from our own domain in a fixed version', () => {
    expect(html).toContain('הורדת כל התמונות (ZIP)');
    expect(html).toContain('<script src="/vendor/jszip-3.10.1.min.js" defer></script>');
    expect(html).not.toMatch(/<script[^>]+src="https?:/);
  });

  it('keeps a link to the ZIP on the page, for a browser that does not start the download by itself', () => {
    expect(html).toContain("link.textContent = 'לחצו כאן לשמירת הקובץ'");
  });

  /**
   * A page cannot select the folder of a download. On an iPhone each browser
   * has its own place in the Files app, so the page says where the file is.
   */
  it('tells a person on an iPhone where the browser puts the file', () => {
    expect(html).toContain('בכרום באייפון הקובץ נשמר באפליקציית ״קבצים״, בתיקייה Chrome.');
    expect(html).toContain('באייפון הקובץ נשמר באפליקציית ״קבצים״, בתיקיית ״הורדות״.');
  });

  /**
   * The script is text inside a template of the page file, where a backslash is lost.
   * A script with a backslash reaches the browser broken, and the whole page script then stops.
   */
  it('holds a page script with no backslash', () => {
    const script: string = html.slice(html.lastIndexOf('<script nonce='));

    expect(script).not.toContain('\\');
  });

  it('gives the script the address of new photo data and the name of the ZIP', () => {
    expect(html).toContain(`"photosUrl":"/a/${CODE}/photos.json"`);
    expect(html).toContain('"zipName":"12-345-67_2026-12-13"');
  });

  it('tells the last day of the link', () => {
    expect(html).toContain('הקישור בתוקף עד <span dir="ltr">27.12.2026</span>');
  });

  it('has the preview tags, with the cover address as the image', () => {
    expect(html).toContain('<meta property="og:title" content="תמונות נזק - רכב 12-345-67 - פחחות הצפון">');
    expect(html).toContain(`<meta property="og:image" content="https://garagiox.com/a/${CODE}/cover">`);
    expect(html).toContain(`<meta property="og:url" content="https://garagiox.com/a/${CODE}">`);
    expect(html).toContain('2 תמונות נזק');
  });

  it('runs its script only with the nonce of the answer', () => {
    expect(html).toContain('<script nonce="nonce-1">');
    expect(contentSecurityPolicy('nonce-1')).toContain("script-src 'self' 'nonce-nonce-1'");
    expect(contentSecurityPolicy('nonce-1')).toContain("default-src 'none'");
  });
});

describe('what the page of a valid link does not show', () => {
  it('has no call button when the business has no phone', () => {
    const html: string = validPageHtml(openShare({ ...VALID_DATA, garage: { name: 'פחחות הצפון', phone: null } }), OPTIONS);

    expect(html).not.toContain('href="tel:');
    expect(html).not.toContain('התקשרו');
  });

  it('never shows a field that the data function does not name', () => {
    const leaky = {
      ...VALID_DATA,
      customer: 'דנה כהן',
      customerPhone: '050-7654321',
      notes: 'הערה פנימית',
      car: { ...VALID_DATA.car, km: '987654' },
    };
    const html: string = validPageHtml(openShare(leaky), OPTIONS);

    for (const secret of ['דנה כהן', '050-7654321', 'הערה פנימית', '987654']) {
      expect(html).not.toContain(secret);
    }
  });

  it('escapes each value that a person typed', () => {
    const risky = {
      ...VALID_DATA,
      garage: { name: '<img src=x onerror=alert(1)>', phone: '04-1234567"><script>' },
      car: { ...VALID_DATA.car, manufacturer: '</script><script>alert(1)</script>', plate: '12"34' },
    };
    const html: string = validPageHtml(openShare(risky), OPTIONS);

    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('href="tel:041234567"');
  });

  it('leaves out a photo address that is not a web address', () => {
    const data = { ...VALID_DATA, photos: [{ url: 'javascript:alert(1)' }, { url: 'https://storage.test/ok.jpg' }] };

    expect(openShare(data).photoUrls).toEqual(['https://storage.test/ok.jpg']);
  });

  it('calls the car "רכב" when the ticket holds one text for the manufacturer and the model', () => {
    const data = { ...VALID_DATA, car: { ...VALID_DATA.car, manufacturer: 'טויוטה קורולה', model: null } };
    const html: string = validPageHtml(openShare(data), OPTIONS);

    expect(html).toContain('<dt>רכב</dt>');
    expect(html).not.toContain('<dt>יצרן</dt>');
  });

  it('has no ZIP button and no preview image when the ticket has no damage photo now', () => {
    const html: string = validPageHtml(openShare({ ...VALID_DATA, photos: [] }), OPTIONS);

    expect(html).toContain('אין כרגע תמונות נזק בכרטיס.');
    expect(html).not.toContain('id="zip"');
    expect(html).not.toContain('og:image');
  });
});

describe('the page of a link that is not valid', () => {
  it('says that the link is not valid, with no business, for a code that was never real', () => {
    const page = buildPage(null, OPTIONS);

    expect(page.status).toBe(404);
    expect(page.html).toContain('<h1>הקישור אינו בתוקף</h1>');
    expect(page.html).not.toContain('href="tel:');
  });

  it('shows the business and a call button for an expired link, and no car', () => {
    const page = buildPage(shareOf({ ...VALID_DATA, state: 'expired' }), OPTIONS);

    expect(page.status).toBe(410);
    expect(page.html).toContain('<h1>הקישור אינו בתוקף</h1>');
    expect(page.html).toContain('פחחות הצפון');
    expect(page.html).toContain('href="tel:041234567"');
    expect(page.html).not.toContain('12-345-67');
    expect(page.html).not.toContain('storage.test');
  });

  it('shows the same for a revoked link', () => {
    const page = buildPage(shareOf({ state: 'revoked', garage: { name: 'פחחות הצפון', phone: null } }), OPTIONS);

    expect(page.status).toBe(410);
    expect(page.html).toContain('פחחות הצפון');
    expect(page.html).not.toContain('href="tel:');
  });

  it('has no script', () => {
    expect(invalidPageHtml({ name: 'פחחות הצפון', phone: '04-1234567' })).not.toContain('<script');
  });

  it('reads an answer that is not a share as a code that is not known', () => {
    expect(shareOf({ error: 'not found' })).toBeNull();
    expect(shareOf(null)).toBeNull();
    expect(shareOf('text')).toBeNull();
  });
});

describe('the page for a valid answer', () => {
  it('is the valid page with status 200', () => {
    const page = buildPage(shareOf(VALID_DATA), OPTIONS);

    expect(page.status).toBe(200);
    expect(page.html).toContain('פרטי הרכב');
  });
});

describe('the names on the page', () => {
  it('names the ZIP by the plate and the photo date in Israel', () => {
    expect(zipBaseName(openShare())).toBe('12-345-67_2026-12-13');
    expect(zipBaseName(openShare({ ...VALID_DATA, photoDate: '2026-12-13T23:30:00Z' }))).toBe('12-345-67_2026-12-14');
  });

  it('names the ZIP "photos" when the ticket has no plate', () => {
    const data = { ...VALID_DATA, car: { ...VALID_DATA.car, plate: null }, photoDate: null };

    expect(zipBaseName(openShare(data))).toBe('photos');
  });

  it('uses the short hyphen in the title, and leaves out a plate that the ticket does not have', () => {
    const data = { ...VALID_DATA, car: { ...VALID_DATA.car, plate: null } };

    expect(pageTitle(openShare(data))).toBe('תמונות נזק - פחחות הצפון');
    expect(pageTitle(openShare())).not.toMatch(/[–—]/);
  });

  it('writes a date as a person in Israel reads it', () => {
    expect(dateText('2026-12-27T10:00:00Z')).toBe('27.12.2026');
    expect(dateText('not a time')).toBe('');
    expect(dateText(null)).toBe('');
  });
});
