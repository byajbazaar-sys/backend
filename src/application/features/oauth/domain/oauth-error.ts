import { OAuthErrorCode } from './oauth-error-code';

/** An OAuth error, sent to the client as `{ error, error_description }` (never wrapped like other API answers). */
export class OAuthError extends Error {
  constructor(
    readonly code: OAuthErrorCode,
    readonly description: string,
    readonly status = 400,
  ) {
    super(description);
    this.name = 'OAuthError';
  }

  toJSON(): { error: OAuthErrorCode; error_description: string } {
    return { error: this.code, error_description: this.description };
  }
}
