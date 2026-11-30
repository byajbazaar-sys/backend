/** How a client authenticates at the token endpoint. Public clients (ChatGPT via CIMD) use `none` + PKCE. */
export type OAuthClientAuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';
