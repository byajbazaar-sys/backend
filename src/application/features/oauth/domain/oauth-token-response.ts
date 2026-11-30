/** RFC 6749 §5.1 token response. */
export interface OAuthTokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  /** Only for clients registered for the refresh_token grant. */
  refresh_token?: string;
  scope: string;
}
