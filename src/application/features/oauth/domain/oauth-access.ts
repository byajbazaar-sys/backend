/** What a valid access token lets the resource server (the MCP endpoint) know about the caller. */
export interface OAuthAccess {
  grantId: string;
  /** oauth_clients.id of the app that holds the token. */
  clientRowId: string;
  clientName: string | null;
  actorUserId: string;
  shopId: string;
  scopes: string[];
  resource: string;
}
