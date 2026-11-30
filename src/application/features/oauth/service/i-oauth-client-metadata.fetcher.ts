export const OAUTH_CLIENT_METADATA_FETCHER = 'OAUTH_CLIENT_METADATA_FETCHER';

/**
 * Reads a Client ID Metadata Document — the JSON a client such as ChatGPT publishes at its client_id URL. Only https,
 * only public addresses, no redirects, small and quick. Throws when the document can't be read.
 */
export interface IOAuthClientMetadataFetcher {
  fetch(url: string): Promise<{ document: Record<string, unknown>; maxAgeSeconds: number | null }>;
}
