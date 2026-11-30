/**
 * One connection: a person allowed a client to work in one shop with some scopes. Every token belongs to a grant;
 * revoking the grant (disconnecting) ends all of them.
 */
export interface OAuthGrant {
  id: string;
  /** oauth_clients.id */
  clientRowId: string;
  /** Client name when the person approved it (shown in "Connected apps"). */
  clientName: string | null;
  /** The signed-in person who approved it. */
  actorUserId: string;
  /** The shop the connection works in (users.id). */
  shopId: string;
  scopes: string[];
  /** The MCP server URL the tokens are for (their audience). */
  resource: string;
  /** Set when the first token was issued — grants never activated (abandoned approvals) are not listed. */
  activatedAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}
