/**
 * Result of GET /oauth/authorize: a redirect (to the consent page, or back to the client with an error), or an error
 * page when the client or its redirect address can't be trusted (RFC 6749 §4.1.2.1: never redirect then).
 */
export type OAuthAuthorizeOutcome = { redirect: string } | { errorPage: { title: string; message: string } };
