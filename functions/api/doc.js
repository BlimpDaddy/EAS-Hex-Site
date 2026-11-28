/**
 * Conceptual Design link — GET /api/doc?t=DOC_TOKEN
 *
 * The link in the ask-nicely email. It ALWAYS redirects to the document, for
 * anyone, forever: forwarding or sharing it is fine (Toby, 2026-11-28 — the
 * point is half theatre, half data, not secrecy).
 *
 * What it records, per address:
 *   doc_opens       — every click, so a link being passed around shows up
 *   doc_opened_utc  — the first click
 *   verified = 1    — on the first click: the email demonstrably arrived.
 *                     With nl_consent already ticked, this completes the
 *                     newsletter double opt-in.
 * The first click also sends Toby an "opened" alert.
 *
 * An unknown or malformed token goes to the knowledge base instead — a
 * guessed URL gets no document. Recording never blocks the redirect.
 *
 * Bindings: DB, RESEND_API_KEY, GATE_DOC_URL (same Pages project secrets).
 */

const KB = 'https://electricairshipping.com/knowledgebase/';

// The form's address check allows < and & — never let them become markup.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

async function alertOpened(env, email, consent) {
  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from: 'EAS Newsletter <newsletter@electricairshipping.com>',
      to: ['contact@electricairshipping.com'],
      subject: `Opened: ${email}`,
      html:
        '<div style="font-family:Arial,sans-serif;max-width:34em;margin:0 auto;color:#222">' +
        '<h2 style="color:#c428a3">Electric Air Shipping</h2>' +
        '<p>The conceptual design link was opened for the first time.</p>' +
        `<p><b>${esc(email)}</b></p>` +
        `<p>The address is real: verified.<br>Newsletter: ${consent ? 'yes (ticked, now confirmed)' : 'not asked for'}.</p>` +
        '</div>',
    }),
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;   // waitUntil stays a method call on context
  const token = new URL(request.url).searchParams.get('t') ?? '';
  if (!env.GATE_DOC_URL || !/^[0-9a-f-]{36}$/.test(token)) {
    return Response.redirect(KB, 302);
  }

  let row = null;
  try {
    row = await env.DB
      .prepare('SELECT email, nl_consent, doc_opened_utc FROM newsletter WHERE doc_token = ?1')
      .bind(token)
      .first();
  } catch { /* fall through: unknown */ }
  if (!row) return Response.redirect(KB, 302);

  context.waitUntil((async () => {
    await env.DB
      .prepare("UPDATE newsletter SET doc_opens = doc_opens + 1, doc_opened_utc = COALESCE(doc_opened_utc, datetime('now')), verified = 1, confirmed_utc = COALESCE(confirmed_utc, datetime('now')) WHERE doc_token = ?1")
      .bind(token)
      .run();
    if (!row.doc_opened_utc && env.RESEND_API_KEY) await alertOpened(env, row.email, row.nl_consent);
  })().catch(() => { /* the visitor still gets the document */ }));

  return Response.redirect(env.GATE_DOC_URL, 302);
}
