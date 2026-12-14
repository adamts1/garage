/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  /** Optional — error tracking stays off when unset. */
  readonly VITE_SENTRY_DSN?: string;
  /** Optional. The public address of the app for the appraiser link. The default is the address of the page. */
  readonly VITE_PUBLIC_APP_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
