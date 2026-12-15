/**
 * This file gives the bare address of the Supabase project from the value in the build.
 * Copying the REST endpoint from the dashboard is an easy mistake, so the function removes a service path.
 * The app and the marketing page both use it. The file imports nothing, so the marketing page stays small.
 */

const SERVICE_PATH = /\/(rest|auth|realtime|storage|functions)\/v1\/?$/;

export function bareProjectUrl(value: string | undefined): string {
  return (value ?? '').trim().replace(SERVICE_PATH, '').replace(/\/+$/, '');
}
