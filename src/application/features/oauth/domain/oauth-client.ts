import { OAuthClientAuthMethod } from './oauth-client-auth-method';
import { OAuthClientKind } from './oauth-client-kind';

/** An app that may ask people for access (ChatGPT, or another MCP client). */
export interface OAuthClient {
  id: string;
  /** The public client_id: generated for registered clients, the metadata URL for CIMD clients. */
  clientId: string;
  kind: OAuthClientKind;
  /** SHA-256 of the client secret (registered confidential clients only). */
  clientSecretHash: string | null;
  tokenEndpointAuthMethod: OAuthClientAuthMethod;
  clientName: string | null;
  clientUri: string | null;
  logoUri: string | null;
  redirectUris: string[];
  grantTypes: string[];
  softwareId: string | null;
  softwareVersion: string | null;
  /** CIMD: the cached metadata document is fetched again after this. */
  metadataExpiresAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
}
