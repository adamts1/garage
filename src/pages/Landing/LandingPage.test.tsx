// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LandingPage from './LandingPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('LandingPage', () => {
  it.each([
    ['he', 'Garagioxחוד החנית של מערכות הניהול למוסכים ולפחחות', 'العربية', '/marketing/ar/'],
    ['ar', 'Garagioxرأس الحربة في أنظمة إدارة الكراجات والسمكرة', 'עברית', '/marketing/'],
  ] as const)('renders in %s and links to the other language', (lang, heading, switchLabel, switchHref) => {
    render(<LandingPage lang={lang} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(heading);
    expect(screen.getByRole('link', { name: switchLabel }).getAttribute('href')).toBe(switchHref);
  });

  it('emails the demo request with the ad click id and thanks the visitor', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://project.supabase.test/rest/v1/');
    window.localStorage.setItem('garagiox-landing-ad-click', JSON.stringify({
      ids: { gclid: 'click-1', gbraid: null, wbraid: null },
      savedAt: Date.now(),
    }));
    const fetchMock = vi.fn(async (): Promise<Response> => Response.json({ answer: 'sent' }));
    vi.stubGlobal('fetch', fetchMock);

    render(<LandingPage lang="ar" />);
    fireEvent.change(screen.getByLabelText('الاسم الكامل'), { target: { value: 'سامي' } });
    fireEvent.change(screen.getByLabelText('الهاتف'), { target: { value: '0501234567' } });
    fireEvent.submit(screen.getByRole('button', { name: 'نسّقوا لي عرضًا' }));

    expect(await screen.findByText('شكرًا، وصلتنا تفاصيلكم!')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'نسّقوا لي عرضًا' })).toBeNull();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://project.supabase.test/functions/v1/marketing-lead');
    expect(JSON.parse(String(init.body))).toMatchObject({
      name: 'سامي',
      garage: '',
      phone: '0501234567',
      website: '',
      language: 'ar',
      adClickIds: { gclid: 'click-1' },
    });
  });

  it('offers the details in WhatsApp when the email does not go out', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://project.supabase.test');
    vi.stubGlobal('fetch', vi.fn(async (): Promise<Response> => Response.json({ answer: 'not_sent' }, { status: 502 })));

    render(<LandingPage lang="he" />);
    fireEvent.change(screen.getByLabelText('שם מלא'), { target: { value: 'דני' } });
    fireEvent.change(screen.getByLabelText('טלפון'), { target: { value: '0501234567' } });
    fireEvent.submit(screen.getByRole('button', { name: 'תאמו לי הדגמה' }));

    const link = await screen.findByRole('link', { name: 'שלחו אותם בוואטסאפ בלחיצה' });
    const url = new URL(link.getAttribute('href') ?? '');
    expect(url.origin + url.pathname).toBe('https://wa.me/972525600493');
    expect(url.searchParams.get('text')).toBe('היי, אשמח לתאם הדגמה של Garagiox\nשם: דני\nמוסך: -\nטלפון: 0501234567');
  });

  it('applies an accessibility setting to the page and keeps it for the next visit', () => {
    const { container } = render(<LandingPage lang="he" />);
    const page = container.firstElementChild;
    const toggle = screen.getByRole('button', { name: 'תפריט נגישות' });

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    const contrast = screen.getByRole('button', { name: 'ניגודיות גבוהה' });
    fireEvent.click(contrast);
    fireEvent.click(screen.getByRole('button', { name: 'הגדלת טקסט' }));

    expect(contrast.getAttribute('aria-pressed')).toBe('true');
    expect(page?.getAttribute('data-display')).toBe('high-contrast');
    expect(page?.getAttribute('data-text-size')).toBe('large');
    expect(window.localStorage.getItem('garagiox-landing-accessibility')).toContain('high-contrast');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('links the App Store button to the store page', () => {
    render(<LandingPage lang="he" />);
    expect(screen.getByRole('link', { name: /App Store/ }).getAttribute('href')).toContain('apps.apple.com');
  });

  it('opens a screenshot large and closes it back to the page', () => {
    render(<LandingPage lang="he" />);
    const opener = screen.getAllByRole('button', { name: /^הגדלת התמונה: לוח העבודות/ })[0];

    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: /לוח העבודות/ });
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe('/marketing/images/shot-board.webp');

    fireEvent.click(screen.getByRole('button', { name: 'חזרה לגודל רגיל' }));
    expect(screen.queryByRole('dialog', { name: /לוח העבודות/ })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

