const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const FORBIDDEN_SCHEMES = new Set([
  'javascript',
  'data',
  'file',
  'vbscript',
  'blob',
  'about',
  'ws',
  'wss',
  'ftp',
  'mailto',
  'tel',
  'sms',
]);

/**
 * Redirect URIs a client may register: https; http on a loopback host (local tools, RFC 8252 §7.3); or a private-use
 * scheme of a native app (RFC 8252 §7.1, e.g. `cursor://…`). Never one with a fragment or user info.
 */
export function isAllowedRedirectUri(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw || raw.length > 2000) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  const scheme = url.protocol.slice(0, -1).toLowerCase();
  if (scheme === 'https') return !!url.hostname;
  if (scheme === 'http') return LOOPBACK_HOSTS.has(url.hostname);
  if (FORBIDDEN_SCHEMES.has(scheme)) return false;
  return /^[a-z][a-z0-9+.-]*$/.test(scheme);
}

/** The URI with these query parameters added (empty values are left out). */
export function withQuery(uri: string, params: Record<string, string | null | undefined>): string {
  const url = new URL(uri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') url.searchParams.set(key, value);
  }
  return url.toString();
}

/** `chatgpt.com` for `https://chatgpt.com/…` (null when it is not a URL). */
export function hostOf(uri: string | null | undefined): string | null {
  if (!uri) return null;
  try {
    return new URL(uri).host || null;
  } catch {
    return null;
  }
}
