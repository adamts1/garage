/**
 * This file loads the Google tag (gtag.js) and sends the events of the campaign.
 * Only the marketing page imports it. The app does not load the tag.
 * Without a real VITE_GOOGLE_ADS_ID the tag does not load, and each event does nothing.
 */

/**
 * The names of the events that the Google Ads account can count as conversions.
 */
export enum TrackedEvent {
  WhatsappClick = 'whatsapp_click',
  PhoneClick = 'phone_click',
}

type Gtag = (...parameters: unknown[]) => void;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Gtag;
  }
}

/**
 * A Google Ads id is "AW-" and digits.
 * The placeholder "AW-XXXXXXXXX" does not agree, so it loads nothing.
 */
const ADS_ID_PATTERN = /^AW-\d+$/;

function adsId(): string | null {
  const id: string = (import.meta.env.VITE_GOOGLE_ADS_ID ?? '').trim();

  return ADS_ID_PATTERN.test(id) ? id : null;
}

function leadLabel(): string | null {
  const label: string = (import.meta.env.VITE_GOOGLE_ADS_LEAD_LABEL ?? '').trim();

  return label === '' ? null : label;
}

/**
 * Adds the tag script to the page and sends the first "config" command.
 * The prerender runs without a window, so the function then does nothing.
 */
export function loadGoogleTag(): void {
  const id: string | null = adsId();
  if (id === null || typeof window === 'undefined' || window.gtag !== undefined) {
    return;
  }

  window.dataLayer = window.dataLayer ?? [];

  /**
   * gtag.js reads only an "arguments" object from the data layer, and not an array.
   * Thus the function pushes "arguments" and not a rest parameter.
   */
  window.gtag = function gtag(): void {
    window.dataLayer?.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', id);

  const script: HTMLScriptElement = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(script);
}

export function trackEvent(event: TrackedEvent): void {
  if (adsId() === null) {
    return;
  }

  window.gtag?.('event', event);
}

/**
 * Sends the conversion of a demo request that the server accepted.
 * The transaction id lets Google count one conversion for one request.
 */
export function trackLeadConversion(transactionId: string): void {
  const id: string | null = adsId();
  const label: string | null = leadLabel();
  if (id === null || label === null) {
    return;
  }

  window.gtag?.('event', 'conversion', {
    send_to: `${id}/${label}`,
    transaction_id: transactionId,
  });
}
