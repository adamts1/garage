// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadGoogleTag, trackEvent, trackLeadConversion, TrackedEvent } from './googleTag';

function tagScripts(): HTMLScriptElement[] {
  return Array.from(document.head.querySelectorAll<HTMLScriptElement>('script[src*="googletagmanager"]'));
}

afterEach(() => {
  vi.unstubAllEnvs();
  tagScripts().forEach((script: HTMLScriptElement) => script.remove());
  delete window.gtag;
  delete window.dataLayer;
});

describe('the Google tag', () => {
  it.each(['', 'AW-XXXXXXXXX'])('does not load for the id "%s"', (id: string) => {
    vi.stubEnv('VITE_GOOGLE_ADS_ID', id);
    loadGoogleTag();
    trackEvent(TrackedEvent.WhatsappClick);

    expect(tagScripts()).toHaveLength(0);
    expect(window.dataLayer).toBeUndefined();
  });

  it('loads once for a real id and sends the events', () => {
    vi.stubEnv('VITE_GOOGLE_ADS_ID', 'AW-123456789');
    vi.stubEnv('VITE_GOOGLE_ADS_LEAD_LABEL', 'LeadLabel1');
    loadGoogleTag();
    loadGoogleTag();
    trackEvent(TrackedEvent.WhatsappClick);
    trackLeadConversion('request-1');

    expect(tagScripts().map((script: HTMLScriptElement) => script.src))
      .toEqual(['https://www.googletagmanager.com/gtag/js?id=AW-123456789']);

    const commands: unknown[][] = (window.dataLayer ?? []).map((entry: unknown) => Array.from(entry as ArrayLike<unknown>));
    expect(commands[1]).toEqual(['config', 'AW-123456789']);
    expect(commands[2]).toEqual(['event', 'whatsapp_click']);
    expect(commands[3]).toEqual(['event', 'conversion', {
      send_to: 'AW-123456789/LeadLabel1',
      value: 1,
      currency: 'ILS',
      transaction_id: 'request-1',
    }]);
  });

  it('uses the campaign account in a production build without variables', () => {
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_GOOGLE_ADS_ID', undefined);
    vi.stubEnv('VITE_GOOGLE_ADS_LEAD_LABEL', undefined);
    loadGoogleTag();
    trackLeadConversion('request-2');

    expect(tagScripts().map((script: HTMLScriptElement) => script.src))
      .toEqual(['https://www.googletagmanager.com/gtag/js?id=AW-18636216370']);
    expect(Array.from((window.dataLayer ?? [])[2] as ArrayLike<unknown>)).toEqual(['event', 'conversion', {
      send_to: 'AW-18636216370/qPeRCNux7cwdELKwuLZF',
      value: 1,
      currency: 'ILS',
      transaction_id: 'request-2',
    }]);
  });

  it('loads no tag in development without variables', () => {
    vi.stubEnv('PROD', false);
    vi.stubEnv('VITE_GOOGLE_ADS_ID', undefined);
    loadGoogleTag();

    expect(tagScripts()).toHaveLength(0);
  });
});
