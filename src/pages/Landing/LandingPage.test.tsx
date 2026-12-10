// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LandingPage from './LandingPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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

  it('sends the demo request as a WhatsApp message in the page language', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<LandingPage lang="ar" />);
    fireEvent.change(screen.getByLabelText('الاسم الكامل'), { target: { value: 'سامي' } });
    fireEvent.change(screen.getByLabelText('الهاتف'), { target: { value: '0501234567' } });
    fireEvent.submit(screen.getByRole('button', { name: 'نسّقوا لي عرضًا' }));

    const url = new URL(open.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe('https://wa.me/972525600493');
    expect(url.searchParams.get('text')).toBe(
      'مرحبًا، أودّ تنسيق عرض تجريبي لـ Garagiox\nالاسم: سامي\nالكراج: -\nالهاتف: 0501234567',
    );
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

