/**
 * marketing-lead - sends a demo request from the marketing page by email.
 *
 *   POST { name, garage, phone, language, adClickIds, requestId, website }
 *
 * The visitor has no account, so the function needs no session (config.toml).
 * The function writes nothing to the database. The email is the record of the lead.
 *
 * THE STEPS
 *
 *   1. readLead() checks the body. A filled trap field "website" means a program.
 *      The function then answers "sent", so the program does not try again.
 *   2. Resend sends the email to LEAD_EMAIL_TO. The reply-to address is not set,
 *      because the visitor gives a phone and no email.
 *   3. The page shows "thank you" only for the answer "sent". For each other
 *      answer it shows a WhatsApp link with the details.
 */

import {
  DEFAULT_LEAD_EMAIL_FROM, DEFAULT_LEAD_EMAIL_TO, LeadCheck, leadEmailHtml, leadEmailSubject, readLead,
  type LeadReading,
} from '../_shared/marketingLead.ts';
import { DEFAULT_RESEND_API_URL, sendEmail, SendOutcome, type SendResult } from '../_shared/resend.ts';

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

/**
 * The codes that the marketing page reads. The page shows the same text for each.
 */
enum LeadAnswer {
  Sent = 'sent',
  Invalid = 'invalid',
  NotConfigured = 'not_configured',
  NotSent = 'not_sent',
}

const FROM: string = Deno.env.get('LEAD_EMAIL_FROM') ?? DEFAULT_LEAD_EMAIL_FROM;
const TO: string = Deno.env.get('LEAD_EMAIL_TO') ?? DEFAULT_LEAD_EMAIL_TO;
const RESEND_API: string = Deno.env.get('RESEND_API_URL') ?? DEFAULT_RESEND_API_URL;

function jsonAnswer(answer: LeadAnswer, status: number): Response {
  return new Response(JSON.stringify({ answer }), {
    status,
    headers: {
      ...CORS,
      'Content-Type': 'application/json',
    },
  });
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: CORS });
  }
  if (request.method !== 'POST') {
    return new Response('method not allowed', { status: 405, headers: CORS });
  }

  const body: unknown = await request.json().catch((): unknown => null);
  const reading: LeadReading = readLead(body);

  if (reading.check === LeadCheck.Bot) {
    return jsonAnswer(LeadAnswer.Sent, 200);
  }
  if (reading.check === LeadCheck.Invalid) {
    return jsonAnswer(LeadAnswer.Invalid, 400);
  }

  const resendKey: string | undefined = Deno.env.get('RESEND_API_KEY');
  if (!resendKey) {
    console.error('marketing-lead: RESEND_API_KEY is not set');
    return jsonAnswer(LeadAnswer.NotConfigured, 500);
  }

  const result: SendResult = await sendEmail(
    { apiUrl: RESEND_API, apiKey: resendKey },
    {
      from: FROM,
      to: [TO],
      subject: leadEmailSubject(reading.lead),
      html: leadEmailHtml(reading.lead, new Date()),
      idempotencyKey: `lead-${reading.lead.requestId}`,
    },
  );

  /**
   * The log keeps no name and no phone of the visitor.
   * The request id and the result are sufficient to find the email in Resend.
   */
  console.log(`marketing-lead: ${reading.lead.requestId} ${result.outcome} ${result.detail}`);

  if (result.outcome !== SendOutcome.Sent) {
    return jsonAnswer(LeadAnswer.NotSent, 502);
  }

  return jsonAnswer(LeadAnswer.Sent, 200);
});
