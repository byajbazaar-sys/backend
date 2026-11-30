/**
 * The form used to compare resource / issuer URLs: lower-case scheme and host, default port dropped, no trailing
 * slash. Null when it is not an absolute http(s) URL or has a fragment.
 */
export function canonicalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.hash || url.username || url.password) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}${url.search}`;
}

/** A client_id that is a Client ID Metadata Document URL: https with a path (draft-ietf-oauth-client-id-metadata-document). */
export function isMetadataDocumentClientId(clientId: string): boolean {
  if (!clientId.startsWith('https://')) return false;
  try {
    const url = new URL(clientId);
    return url.protocol === 'https:' && url.pathname.length > 1 && !url.hash && !url.username && !url.password;
  } catch {
    return false;
  }
}
