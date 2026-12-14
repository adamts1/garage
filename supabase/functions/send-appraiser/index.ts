/**
 * send-appraiser - sends the appraiser link by email, from the server.
 *
 *   POST { ticket_key, appraiser_id }
 *
 * THE STEPS, IN THIS ORDER
 *
 *   1. The function counts the appraiser emails of the business in the last
 *      24 hours, through the session of the caller. Over the limit: refused.
 *   2. create_appraiser_share() makes the link, through the session of the
 *      caller. The database does the checks: a body-shop ticket of this
 *      business, an active appraiser that has an email, a damage photo.
 *   3. Resend sends the mail. The id of the link is the idempotency key.
 *   4. When Resend refuses the mail, the function deletes the link: nothing
 *      went out. When Resend gives no answer, the mail went out or it did
 *      not, so the function revokes the link and keeps the row. An appraiser
 *      that did get the mail then sees "cancelled" with the phone of the
 *      business, and not an unknown address. Thus an open link exists only
 *      for a mail that Resend accepted.
 *
 * The reply-to address is the login email of the caller, as in
 * send-bookkeeping. The answer of the appraiser goes to the business.
 */

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  APPRAISER_EMAIL_DAILY_LIMIT, appraiserCoverUrl, appraiserEmailHtml, appraiserEmailSubject, appraiserPageUrl,
  dailyWindowStart, DEFAULT_APPRAISER_EMAIL_FROM, hasReachedDailyLimit, type EmailCar,
} from '../_shared/appraiserEmail.ts';
import { DEFAULT_RESEND_API_URL, sendEmail, SendOutcome, type SendResult } from '../_shared/resend.ts';

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

/**
 * The codes that the apps read to select their own text.
 * The values are equal to ShareRefusal in packages/shared/src/appraisersDb.ts.
 */
enum RefusalCode {
  DailyLimit = 'daily_limit',
  NotSent = 'not_sent',
}

function jsonAnswer(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS,
      'Content-Type': 'application/json',
    },
  });
}

type Fields = Record<string, unknown>;

function fieldsOf(value: unknown): Fields {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Fields;
  }

  return {};
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function carOf(value: unknown): EmailCar {
  const fields: Fields = fieldsOf(value);

  return {
    plate: textOrNull(fields.plate),
    manufacturer: textOrNull(fields.manufacturer),
    model: textOrNull(fields.model),
    year: textOrNull(fields.year),
  };
}

/** How many appraiser emails the business of the caller sent in the last 24 hours. */
async function emailsInLastDay(userClient: SupabaseClient): Promise<number> {
  const { count, error } = await userClient
    .from('appraiser_shares')
    .select('id', { count: 'exact', head: true })
    .eq('channel', 'email')
    .gte('created_at', dailyWindowStart(new Date()));
  if (error) {
    throw new Error(error.message);
  }

  return count ?? 0;
}

/**
 * Closes the link of a mail that Resend did not accept.
 * A refused mail did not go out, so its link is deleted and leaves no row.
 * With no answer the mail is possibly on its way, so the link is revoked and the row stays.
 * A failure here is written to the log only: the caller gets the "not sent" answer in each case.
 */
async function closeUnsentShare(
  userClient: SupabaseClient,
  admin: SupabaseClient,
  shareId: string,
  outcome: SendOutcome,
): Promise<void> {
  if (outcome === SendOutcome.Refused) {
    const { error } = await admin.from('appraiser_shares').delete().eq('id', shareId);
    if (error) {
      console.error('send-appraiser: the link of a refused mail was not deleted', shareId, error.message);
    }
    return;
  }

  const { error } = await userClient.rpc('revoke_appraiser_share', { p_share: shareId });
  if (error) {
    console.error('send-appraiser: the link of a mail with no answer was not revoked', shareId, error.message);
  }
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS });
  }

  try {
    const authHeader: string = request.headers.get('Authorization') ?? '';
    if (authHeader === '') {
      return jsonAnswer({ error: 'unauthorized' }, 401);
    }

    const resendKey: string | undefined = Deno.env.get('RESEND_API_KEY');
    if (!resendKey) {
      return jsonAnswer({ error: 'email sending is not configured on this server (RESEND_API_KEY)' }, 500);
    }

    /** The link in the mail is on our own domain. The server cannot guess this address. */
    const publicAppUrl: string = (Deno.env.get('PUBLIC_APP_URL') ?? '').trim();
    if (publicAppUrl === '') {
      return jsonAnswer({ error: 'the public address of the app is not configured on this server (PUBLIC_APP_URL)' }, 500);
    }

    const projectUrl: string = Deno.env.get('SUPABASE_URL')!;
    const userClient: SupabaseClient = createClient(projectUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });
    const admin: SupabaseClient = createClient(projectUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    const { data: { user } } = await userClient.auth.getUser();
    if (!user) {
      return jsonAnswer({ error: 'unauthorized' }, 401);
    }

    const body: Fields = fieldsOf(await request.json().catch((): unknown => ({})));
    const ticketKey: string = textOf(body.ticket_key);
    const appraiserId: string = textOf(body.appraiser_id);
    if (ticketKey === '' || appraiserId === '') {
      return jsonAnswer({ error: 'ticket_key and appraiser_id are required' }, 400);
    }

    /** 1. The limit, before a link exists. */
    if (hasReachedDailyLimit(await emailsInLastDay(userClient))) {
      return jsonAnswer({
        error: `appraiser email daily limit reached (${APPRAISER_EMAIL_DAILY_LIMIT} in 24 hours)`,
        code: RefusalCode.DailyLimit,
      }, 429);
    }

    /** 2. The link. The session of the caller makes it, thus it is in the business of the caller or it is refused. */
    const { data: share, error: shareError } = await userClient.rpc('create_appraiser_share', {
      p_ticket_key: ticketKey,
      p_appraiser: appraiserId,
      p_channel: 'email',
    });
    if (shareError || share === null) {
      return jsonAnswer({ error: shareError?.message ?? 'the link was not made' }, 400);
    }

    const made: Fields = fieldsOf(share);
    const shareId: string = textOf(made.id);
    const code: string = textOf(made.code);
    const car: EmailCar = carOf(made.car);
    const garageName: string = textOf(made.garage_name);
    const sender: string | null = user.email ?? null;

    /** 3. The mail. */
    const result: SendResult = await sendEmail(
      {
        apiUrl: Deno.env.get('RESEND_API_URL') ?? DEFAULT_RESEND_API_URL,
        apiKey: resendKey,
      },
      {
        from: Deno.env.get('APPRAISER_EMAIL_FROM') ?? DEFAULT_APPRAISER_EMAIL_FROM,
        to: [textOf(made.sent_to)],
        ...(sender !== null && { replyTo: sender }),
        subject: appraiserEmailSubject(car, garageName),
        html: appraiserEmailHtml({
          garageName,
          appraiserName: textOf(made.appraiser_name),
          car,
          damagePhotos: typeof made.damage_photos === 'number' ? made.damage_photos : 0,
          link: appraiserPageUrl(publicAppUrl, code),
          coverUrl: appraiserCoverUrl(publicAppUrl, code),
          expiresAt: textOf(made.expires_at),
          sender,
        }),
        idempotencyKey: shareId,
      },
    );

    /**
     * 4. No accepted mail, no open link. The app tells the person to send
     * again, and the new send makes a new link.
     */
    if (result.outcome !== SendOutcome.Sent) {
      await closeUnsentShare(userClient, admin, shareId, result.outcome);

      /**
       * The detail of a network failure names addresses of the server.
       * It goes to the log, and the app gets a plain answer with the code.
       */
      console.error('send-appraiser: the mail was not sent', shareId, result.outcome, result.detail);

      return jsonAnswer({
        error: 'the email was not sent',
        code: RefusalCode.NotSent,
      }, 502);
    }

    return jsonAnswer({ sent: true, share });
  } catch (error) {
    return jsonAnswer({ error: error instanceof Error ? error.message : String(error) }, 500);
  }
});
