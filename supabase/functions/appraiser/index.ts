/**
 * appraiser - the data of the public page that an appraiser opens.
 *
 *   GET /functions/v1/appraiser/<code>        -> JSON: the business, the car, the damage photos
 *   GET /functions/v1/appraiser/<code>/cover  -> 302 to a signed address of the first damage photo
 *
 * This function runs with no session, as `photo` does: an appraiser has no
 * account. `verify_jwt = false` in config.toml permits that. Thus the code in
 * the address is the whole permission.
 *
 * It gives JSON and a redirect only, never a page. Supabase changes a page on
 * the project domain to plain text. The Netlify function in
 * netlify/edge-functions builds the page from this JSON, on our own domain.
 *
 * The database function appraiser_share_view() selects what a code shows. The
 * answer never holds the customer, the works, the prices, the notes or the
 * photos of the repair.
 */

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  isOpenView, photoPathsOf, publicShareOf, shareTargetOf, type ShareTarget,
} from '../_shared/appraiserView.ts';

const PHOTO_BUCKET = 'ticket-photos';

/**
 * The page stays open while the appraiser looks at the photos and writes the report.
 * One hour is enough for that. The page asks for new addresses before it builds the ZIP.
 */
const PAGE_URL_SECONDS = 3600;

/** The cover is opened at once by a chat preview or a mail app. A short life is enough. */
const COVER_URL_SECONDS = 300;

const NO_STORE: Record<string, string> = { 'Cache-Control': 'no-store' };

function jsonAnswer(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...NO_STORE,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

/** An unknown code and a wrong address get the same answer, with no details. */
function notFound(): Response {
  return jsonAnswer({ error: 'not found' }, 404);
}

async function signedUrlsOf(admin: SupabaseClient, paths: string[]): Promise<Map<string, string>> {
  const signed: Map<string, string> = new Map();
  if (paths.length === 0) {
    return signed;
  }

  const { data } = await admin.storage.from(PHOTO_BUCKET).createSignedUrls(paths, PAGE_URL_SECONDS);
  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl) {
      signed.set(entry.path, entry.signedUrl);
    }
  }

  return signed;
}

async function coverAnswer(admin: SupabaseClient, view: unknown): Promise<Response> {
  const [firstPath] = photoPathsOf(view);
  if (!isOpenView(view) || firstPath === undefined) {
    return notFound();
  }

  const { data, error } = await admin.storage.from(PHOTO_BUCKET).createSignedUrl(firstPath, COVER_URL_SECONDS);
  if (error || !data?.signedUrl) {
    return notFound();
  }

  /** 302 and not 301: the target changes on each request, and a browser must not keep it. */
  return new Response(null, {
    status: 302,
    headers: {
      ...NO_STORE,
      Location: data.signedUrl,
    },
  });
}

Deno.serve(async (request: Request): Promise<Response> => {
  /** A link in a chat is a GET. HEAD comes from the preview of the chat app. */
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('method not allowed', { status: 405 });
  }

  try {
    const target: ShareTarget | null = shareTargetOf(new URL(request.url).pathname);
    if (target === null) {
      return notFound();
    }

    /**
     * The service role, because the caller is nobody. The code is the only
     * input, and the database function uses it only to find one row.
     */
    const admin: SupabaseClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    const { data: view, error } = await admin.rpc('appraiser_share_view', { p_code: target.code });
    if (error || view === null) {
      return notFound();
    }

    if (target.isCover) {
      return await coverAnswer(admin, view);
    }

    const signedUrls: Map<string, string> = isOpenView(view)
      ? await signedUrlsOf(admin, photoPathsOf(view))
      : new Map();

    return jsonAnswer(publicShareOf(view, signedUrls), 200);
  } catch {
    return notFound();
  }
});
