/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  /** Optional — error tracking stays off when unset. */
  readonly VITE_SENTRY_DSN?: string;
  /** Optional. The public address of the app for the appraiser link. The default is the address of the page. */
  readonly VITE_PUBLIC_APP_URL?: string;
  /** Optional. The Google Ads id ("AW-" and digits) for the marketing page. Without it the tag does not load. */
  readonly VITE_GOOGLE_ADS_ID?: string;
  /** Optional. The label of the "demo request" conversion action in Google Ads. */
  readonly VITE_GOOGLE_ADS_LEAD_LABEL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
