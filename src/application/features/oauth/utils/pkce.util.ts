import { createHash } from 'crypto';

import { safeEqual } from './oauth-crypto.util';

/** RFC 7636 §4.1: 43–128 characters of [A-Z] / [a-z] / [0-9] / "-" / "." / "_" / "~". */
const PKCE_VALUE = /^[A-Za-z0-9\-._~]{43,128}$/;

export const isPkceValue = (value: string | undefined): value is string => !!value && PKCE_VALUE.test(value);

/** S256 code challenge for a verifier: BASE64URL(SHA256(verifier)). */
export const pkceS256 = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url');

export const verifyPkce = (verifier: string, challenge: string): boolean =>
  isPkceValue(verifier) && safeEqual(pkceS256(verifier), challenge);
