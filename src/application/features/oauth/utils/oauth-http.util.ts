import type { Response } from 'express';

/**
 * OAuth and discovery answers are plain JSON documents (RFC 6749 §5, RFC 8414, RFC 9728) — never wrapped in the
 * API's `{ statusCode, message, data }` envelope — and tokens are never cached.
 */
export function sendOAuthJson(res: Response, status: number, body: unknown, cache = 'no-store'): void {
  res.status(status);
  res.setHeader('Cache-Control', cache);
  if (cache === 'no-store') res.setHeader('Pragma', 'no-cache');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.send(JSON.stringify(body));
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** A minimal page for authorization errors that must not be sent back to the app (unknown client or address). */
export function sendOAuthErrorPage(res: Response, title: string, message: string): void {
  res.status(400);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  res.setHeader('X-Frame-Options', 'DENY');
  res.send(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ByajBazaar</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#050616;color:#f4f4f5;font:16px/1.5 system-ui,sans-serif}
main{max-width:28rem;margin:1.5rem;padding:1.75rem;border:1px solid #ffffff1f;border-radius:1rem;background:#ffffff08}
h1{font-size:1.15rem;margin:0 0 .5rem;color:#ffad33}p{margin:0;color:#d4d4d8}</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body>
</html>`);
}
