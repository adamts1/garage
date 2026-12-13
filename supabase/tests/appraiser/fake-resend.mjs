#!/usr/bin/env node
/**
 * A stand-in for Resend in supabase/tests/appraiser/appraiser-link.mjs.
 * It keeps each mail that it accepts, and its mode selects how it answers.
 * Never point a hosted project at it.
 *
 *   POST /emails      the call that the Edge Function makes
 *   POST /__mode      { mode: 'ok' | 'refuse' | 'drop' }, and it forgets the mails
 *   GET  /__emails    the mails that it accepted
 */
import http from 'node:http';

const PORT = 8788;

const Mode = {
  /** The mail is accepted. */
  Ok: 'ok',
  /** Resend answers and refuses the mail. */
  Refuse: 'refuse',
  /** The connection closes with no answer, as a timeout does. */
  Drop: 'drop',
};

let mode = Mode.Ok;
let nextId = 1;
const emails = [];

const send = (response, status, body) => {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
};

const onEmail = (request, response, body) => {
  if (mode === Mode.Drop) {
    request.socket.destroy();
    return;
  }

  if (mode === Mode.Refuse) {
    send(response, 422, { name: 'validation_error', message: 'refused by the fake' });
    return;
  }

  const id = `fake-email-${nextId}`;
  nextId += 1;
  emails.push({
    id,
    idempotencyKey: request.headers['idempotency-key'] ?? null,
    ...JSON.parse(body),
  });
  send(response, 200, { id });
};

http.createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => {
    body += chunk;
  });

  request.on('end', () => {
    if (request.url === '/__mode') {
      mode = JSON.parse(body).mode;
      emails.length = 0;
      send(response, 200, { ok: true });
      return;
    }

    if (request.url === '/__emails') {
      send(response, 200, emails);
      return;
    }

    if (request.url === '/emails' && request.method === 'POST') {
      onEmail(request, response, body);
      return;
    }

    send(response, 404, { message: 'not found' });
  });
}).listen(PORT, () => console.log(`fake Resend on ${PORT}`));
