/**
 * This file tells the public address of the web app to the shared code.
 * The link that a body shop sends to an appraiser is on this address.
 */

import { isProductionDb } from './supabase';

const PRODUCTION_APP_URL = 'https://garagiox.com';
const STAGING_APP_URL = 'https://garage-staging.netlify.app';

/**
 * The page of a link reads the database of its own site. Thus the address
 * follows the database that this build really talks to, and not the name of
 * the build profile: a link made in the production database must open on the
 * production site. EXPO_PUBLIC_APP_URL is an override, for example for a local database.
 */
export const publicAppUrl: string =
  (process.env.EXPO_PUBLIC_APP_URL ?? '').trim() || (isProductionDb ? PRODUCTION_APP_URL : STAGING_APP_URL);
