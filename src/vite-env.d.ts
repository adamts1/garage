/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  /** Optional — error tracking stays off when unset. */
  readonly VITE_SENTRY_DSN?: string;
  /** Optional. The public address of the app for the appraiser link. The default is the address of the page. */
  readonly VITE_PUBLIC_APP_URL?: string;
  /** Optional. Replaces the Google Ads id of the campaign (src/pages/Landing/googleTag.ts). An empty value turns the tag off. */
  readonly VITE_GOOGLE_ADS_ID?: string;
  /** Optional. Replaces the label of the "demo request" conversion action. */
  readonly VITE_GOOGLE_ADS_LEAD_LABEL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
