/**
 * This file loads the Google tag (gtag.js) and sends the events of the campaign.
 * Only the marketing page imports it. The app does not load the tag.
 * A built page uses the campaign account below. A Netlify variable can replace it, and an empty value turns it off.
 * Local development (npm run dev) loads no tag, so its visits do not go into the campaign.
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

/**
 * The Google Ads account of the campaign and its "demo request" conversion action.
 * The values are public: each visitor sees them in the page.
 */
const CAMPAIGN_ADS_ID = 'AW-18636216370';
const CAMPAIGN_LEAD_LABEL = 'qPeRCNux7cwdELKwuLZF';

/**
 * Google Ads needs a value for each conversion. All demo requests have the same value.
 */
const LEAD_VALUE = 1.0;
const LEAD_CURRENCY = 'ILS';

/**
 * A variable that the build sets wins, also when it is empty.
 * Without a variable, only a production build uses the campaign value.
 */
function configuredValue(variable: string | undefined, campaignValue: string): string {
  if (variable !== undefined) {
    return variable.trim();
  }

  return import.meta.env.PROD ? campaignValue : '';
}

function adsId(): string | null {
  const id: string = configuredValue(import.meta.env.VITE_GOOGLE_ADS_ID, CAMPAIGN_ADS_ID);

  return ADS_ID_PATTERN.test(id) ? id : null;
}

function leadLabel(): string | null {
  const label: string = configuredValue(import.meta.env.VITE_GOOGLE_ADS_LEAD_LABEL, CAMPAIGN_LEAD_LABEL);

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
    value: LEAD_VALUE,
    currency: LEAD_CURRENCY,
    transaction_id: transactionId,
  });
}
