// Stands in for iCount in supabase/tests/billing/race.mjs. Never point a hosted project at it.
// A stand-in for iCount: counts doc/create calls; its mode decides how it answers.
import http from 'node:http';
let mode = 'ok', delayMs = 0, docnum = 5000;
const creates = [];
const made = new Set();

/**
 * The account of a token. Real iCount finds the account from the token only.
 * A test token has the form "<account>:<version>": two versions of one account
 * are one account, as after a token rotation.
 */
function accountOf(authorization) {
  const token = String(authorization ?? '').replace(/^Bearer /, '');

  return `account-${token.split(':')[0]}`;
}
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', async () => {
    const send = (code, obj, raw) => { res.writeHead(code, { 'Content-Type': raw ? 'text/html' : 'application/json' }); res.end(raw ?? JSON.stringify(obj)); };
    if (req.url === '/__mode') { ({ mode, delayMs = 0 } = JSON.parse(body)); creates.length = 0; return send(200, { ok: true }); }
    if (req.url === '/__creates') return send(200, creates);
    /**
     * Sets the number before the next document. A new account starts its
     * numbers again, and this is how a test gets the same number two times.
     */
    if (req.url === '/__next') {
      docnum = Number(JSON.parse(body).docnum);
      return send(200, { ok: true });
    }
    const path = req.url.replace(/^\/api\/v3\.php\//, '');
    if (path === 'doc/info') {
      /* Every document this fake ever created, across modes — so a lookup can
         find one whose answer was lost. Anything else: iCount's "no such". */
      const { docnum: asked } = JSON.parse(body || '{}');
      if (!asked || !made.has(String(asked))) return send(200, { status: false, reason: 'doc not found' });
      return send(200, { status: true, doc_info: { doc_id: `id-${asked}`, issue_date: new Date().toISOString().slice(0, 10) } });
    }
    if (path === 'auth/info') {
      if (mode === 'no_account') {
        return send(200, { status: false, reason: 'no account by fake' });
      }
      return send(200, { status: true, cid: accountOf(req.headers.authorization) });
    }
    if (path !== 'doc/create') return send(200, { status: true });
    const parsed = JSON.parse(body);
    if (mode === 'refuse') return send(200, { status: false, reason: 'refused by fake' });
    if (mode === 'refuse_vat_id' && parsed.vat_id) return send(200, { status: false, reason: 'vat_id refused by fake' });
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    if (mode === 'html_nothing_created') return send(502, null, '<html>bad gateway</html>');   // failed before creating: what 2026-11-30 turned out to be
    const n = String(++docnum);
    made.add(n);
    creates.push({ docnum: n, doctype: parsed.doctype, cc: parsed.cc ?? null, cash: parsed.cash ?? null, vat_id: parsed.vat_id ?? null, custom_client_id: parsed.custom_client_id ?? null });
    if (mode === 'created_then_html') return send(502, null, '<html>bad gateway</html>');   // created, but the answer is lost
    /* Real iCount returns the allocation number in this reply when the tax authority gave one. */
    const allocation = parsed.vat_id ? { invoice_reference_number: `ALLOC-${n}` } : {};
    return send(200, { status: true, docnum: n, doc_url: `https://fake/${n}.pdf`, ...allocation });
  });
}).listen(8787, () => console.log('fake iCount on 8787'));
