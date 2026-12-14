import { describe, expect, it } from 'vitest';
import { sendEmail, SendOutcome, type OutgoingEmail, type ResendAccount } from './resend';

const ACCOUNT: ResendAccount = { apiUrl: 'https://resend.test', apiKey: 'key-1' };

const EMAIL: OutgoingEmail = {
  from: 'Garagiox <appraisers@garagiox.com>',
  to: ['avi@example.com'],
  replyTo: 'owner@example.com',
  subject: 'תמונות נזק',
  html: '<p>שלום</p>',
  idempotencyKey: 'share-1',
};

interface SeenRequest {
  url: string;
  init: RequestInit;
}

function answering(response: Response, seen: SeenRequest[] = []) {
  return async (url: string, init: RequestInit): Promise<Response> => {
    seen.push({ url, init });
    return response;
  };
}

describe('one email with Resend', () => {
  it('posts the email with the key and the idempotency key', async () => {
    const seen: SeenRequest[] = [];
    const result = await sendEmail(ACCOUNT, EMAIL, answering(Response.json({ id: 'mail-9' }), seen));

    expect(result).toEqual({ outcome: SendOutcome.Sent, providerId: 'mail-9', detail: '' });
    expect(seen[0].url).toBe('https://resend.test/emails');
    expect(seen[0].init.headers).toMatchObject({ Authorization: 'Bearer key-1', 'Idempotency-Key': 'share-1' });
    expect(JSON.parse(String(seen[0].init.body))).toEqual({
      from: EMAIL.from,
      to: EMAIL.to,
      reply_to: 'owner@example.com',
      subject: EMAIL.subject,
      html: EMAIL.html,
    });
  });

  it('sends the copy and the attachments only when the email has them', async () => {
    const seen: SeenRequest[] = [];
    const withFile: OutgoingEmail = {
      ...EMAIL,
      cc: ['owner@example.com'],
      attachments: [{ filename: 'a.zip', content: 'QUJD' }],
    };

    await sendEmail(ACCOUNT, withFile, answering(Response.json({ id: 'mail-9' }), seen));

    const body = JSON.parse(String(seen[0].init.body));
    expect(body.cc).toEqual(['owner@example.com']);
    expect(body.attachments).toEqual([{ filename: 'a.zip', content: 'QUJD' }]);
  });

  it('tells that Resend refused the email, with the reason', async () => {
    const refused: Response = Response.json({ message: 'domain is not verified' }, { status: 403 });

    expect(await sendEmail(ACCOUNT, EMAIL, answering(refused))).toEqual({
      outcome: SendOutcome.Refused,
      providerId: null,
      detail: 'domain is not verified',
    });
  });

  it('tells that there was no answer when the request fails', async () => {
    const failing = async (): Promise<Response> => {
      throw new Error('timed out');
    };

    expect(await sendEmail(ACCOUNT, EMAIL, failing)).toEqual({
      outcome: SendOutcome.NoAnswer,
      providerId: null,
      detail: 'timed out',
    });
  });
});
