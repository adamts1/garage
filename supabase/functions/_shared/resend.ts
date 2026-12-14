/**
 * This file sends one email with Resend.
 * Each function that sends mail uses it, so there is one copy of the request.
 * It reads no environment value: the caller gives the address and the key.
 */

export enum SendOutcome {
  /** Resend accepted the email. */
  Sent = 'sent',
  /** Resend answered and refused the email. Nothing went out. */
  Refused = 'refused',
  /** A timeout or a dropped connection. The email went out, or it did not. */
  NoAnswer = 'no_answer',
}

export interface EmailAttachment {
  filename: string;
  /** The file as base64. */
  content: string;
}

export interface OutgoingEmail {
  from: string;
  to: string[];
  cc?: string[];
  replyTo?: string;
  subject: string;
  html: string;
  attachments?: EmailAttachment[];
  /** Resend sends one email for one key, also when the request is repeated. */
  idempotencyKey: string;
}

export interface ResendAccount {
  /** The base address of the Resend API. A test gives the address of a local server. */
  apiUrl: string;
  apiKey: string;
}

export interface SendResult {
  outcome: SendOutcome;
  /** The id that Resend gave to the email. Null when the email was not accepted. */
  providerId: string | null;
  /** Why the email was not accepted. Empty when it was. */
  detail: string;
}

export const DEFAULT_RESEND_API_URL = 'https://api.resend.com';

const SEND_TIMEOUT_MS = 30_000;

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

function requestBody(email: OutgoingEmail): string {
  return JSON.stringify({
    from: email.from,
    to: email.to,
    ...(email.cc !== undefined && { cc: email.cc }),
    ...(email.replyTo !== undefined && { reply_to: email.replyTo }),
    subject: email.subject,
    html: email.html,
    ...(email.attachments !== undefined && { attachments: email.attachments }),
  });
}

function textOf(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}

function refusalDetail(answer: unknown, status: number): string {
  if (typeof answer === 'object' && answer !== null) {
    const fields: Record<string, unknown> = answer as Record<string, unknown>;
    if (typeof fields.message === 'string') {
      return fields.message;
    }
    if (typeof fields.name === 'string') {
      return fields.name;
    }
  }

  return String(status);
}

function providerIdOf(answer: unknown): string | null {
  if (typeof answer === 'object' && answer !== null) {
    const id: unknown = (answer as Record<string, unknown>).id;
    return typeof id === 'string' ? id : null;
  }

  return null;
}

/**
 * Sends the email and tells what happened. It does not throw.
 * A caller must treat NoAnswer as "not known", and not as "not sent".
 */
export async function sendEmail(
  account: ResendAccount,
  email: OutgoingEmail,
  fetcher: Fetcher = fetch,
): Promise<SendResult> {
  let response: Response;

  try {
    response = await fetcher(`${account.apiUrl}/emails`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${account.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': email.idempotencyKey,
      },
      body: requestBody(email),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (error) {
    return { outcome: SendOutcome.NoAnswer, providerId: null, detail: textOf(error) };
  }

  const answer: unknown = await response.json().catch((): unknown => ({}));
  if (!response.ok) {
    return { outcome: SendOutcome.Refused, providerId: null, detail: refusalDetail(answer, response.status) };
  }

  return { outcome: SendOutcome.Sent, providerId: providerIdOf(answer), detail: '' };
}
