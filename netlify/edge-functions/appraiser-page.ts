/**
 * The public appraiser page, on our own domain: /a/<code>.
 *
 *   GET /a/<code>              -> the page
 *   GET /a/<code>/cover        -> a redirect to the first damage photo
 *   GET /a/<code>/photos.json  -> the data again, with new photo addresses
 *
 * Supabase gives the data, and this function builds the page. A Supabase
 * function cannot serve a page: Supabase changes a page on the project domain
 * to plain text. An appraiser also trusts a link on our domain more than a
 * link on a domain that the appraiser does not know.
 *
 * This file is a thin wrapper. The page text is in ../appraiser-page/page.ts,
 * which has no imports and has unit tests.
 *
 * An edge function runs before the rules in public/_redirects. Thus /a/*
 * reaches this function and not the single-page-app rule.
 */

import {
  buildPage, contentSecurityPolicy, invalidPageHtml, pageOptionsOf, RouteKind, routeOf, shareOf,
  type BuiltPage, type PageRoute,
} from '../appraiser-page/page.ts';

/** The Netlify runtime gives this object. It is not in the type libraries of the project. */
declare const Netlify: {
  env: {
    get(name: string): string | undefined;
  };
};

/** The name of the Supabase function that gives the data. */
const DATA_FUNCTION = 'appraiser';

const NO_STORE = 'no-store';

/**
 * The Supabase project of this site. The web build of the same site reads the
 * same value, thus the staging site asks the staging project and production
 * asks the production project. SUPABASE_URL is an optional override.
 */
function projectUrl(): string {
  const value: string = Netlify.env.get('SUPABASE_URL') ?? Netlify.env.get('VITE_SUPABASE_URL') ?? '';

  return value.trim().replace(/\/(rest|auth|realtime|storage|functions)\/v1\/?$/, '').replace(/\/+$/, '');
}

function dataUrl(route: PageRoute): string {
  const base: string = `${projectUrl()}/functions/v1/${DATA_FUNCTION}/${route.code}`;

  return route.kind === RouteKind.Cover ? `${base}/cover` : base;
}

/** A HEAD request gets the same headers as a GET, and no body. The link preview of a chat app sends it. */
function answer(request: Request, body: string | null, status: number, headers: Record<string, string>): Response {
  return new Response(request.method === 'HEAD' ? null : body, { status, headers });
}

function pageAnswer(request: Request, page: BuiltPage, scriptNonce: string): Response {
  return answer(request, page.html, page.status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': NO_STORE,
    'Content-Security-Policy': contentSecurityPolicy(scriptNonce),
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
  });
}

function invalidPage(request: Request, status: number): Response {
  return pageAnswer(request, { status, html: invalidPageHtml(null) }, crypto.randomUUID());
}

/** Passes the redirect to the first damage photo on. Any other answer is "not found". */
async function coverAnswer(request: Request, route: PageRoute): Promise<Response> {
  const upstream: Response = await fetch(dataUrl(route), { redirect: 'manual' });
  const location: string | null = upstream.headers.get('Location');
  if (upstream.status !== 302 || location === null) {
    return answer(request, 'not found', 404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': NO_STORE });
  }

  return answer(request, null, 302, { Location: location, 'Cache-Control': NO_STORE });
}

/** Passes the data on as it is. The page asks for it before it builds the ZIP. */
async function photosAnswer(request: Request, route: PageRoute): Promise<Response> {
  const upstream: Response = await fetch(dataUrl(route));

  return answer(request, await upstream.text(), upstream.status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': NO_STORE,
    'X-Robots-Tag': 'noindex, nofollow',
  });
}

async function htmlAnswer(request: Request, route: PageRoute): Promise<Response> {
  const upstream: Response = await fetch(dataUrl(route));
  const data: unknown = upstream.ok ? await upstream.json().catch((): unknown => null) : null;
  const scriptNonce: string = crypto.randomUUID();
  const origin: string = new URL(request.url).origin;

  return pageAnswer(request, buildPage(shareOf(data), pageOptionsOf(origin, route.code, scriptNonce)), scriptNonce);
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('method not allowed', { status: 405 });
  }

  const route: PageRoute | null = routeOf(new URL(request.url).pathname);
  if (route === null || projectUrl() === '') {
    return invalidPage(request, 404);
  }

  try {
    if (route.kind === RouteKind.Cover) {
      return await coverAnswer(request, route);
    }
    if (route.kind === RouteKind.Photos) {
      return await photosAnswer(request, route);
    }

    return await htmlAnswer(request, route);
  } catch {
    /** The data function did not answer. The page says so in the same words as a link that is not valid. */
    return invalidPage(request, 502);
  }
}

export const config = { path: '/a/*' };
