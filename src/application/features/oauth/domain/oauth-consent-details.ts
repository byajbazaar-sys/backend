import { OAuthScope } from './oauth-scope';

/** What the consent screen shows about an authorization request. */
export interface OAuthConsentDetails {
  client: {
    name: string;
    uri: string | null;
    logoUri: string | null;
    /**
     * True when the app's identity was checked: its client_id is a metadata document URL this server fetched over
     * https (ChatGPT: chatgpt.com). A dynamically registered app only claims its name — the screen warns then.
     */
    verified: boolean;
    /** The verified host (the client_id URL's), or null for an unverified app. */
    host: string | null;
  };
  /** Where the person returns after deciding. */
  redirectHost: string;
  /** Requested scopes, in catalog order. */
  scopes: OAuthScope[];
  expiresAt: Date;
}
