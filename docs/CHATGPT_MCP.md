# ChatGPT plugin: MCP server + OAuth

> ByajBazaar as a ChatGPT plugin. A shopkeeper adds ByajBazaar in ChatGPT, signs in with their normal ByajBazaar
> login, picks the shop and the permissions, and then asks ChatGPT things like "aaj kiska byaj baaki hai?",
> "print labels for today's new items" or "add silver payal 12 g 70%". ChatGPT calls ByajBazaar AI's own tools over
> MCP — same rules, same previews, same audit — and nothing is saved until the person confirms it in the chat.

## 1. The flow in one picture

```
ChatGPT ──POST /api/v1/mcp (no token)──────────────────────► 401  WWW-Authenticate: Bearer resource_metadata=…
   │  GET /.well-known/oauth-protected-resource/api/v1/mcp   ► { resource, authorization_servers, scopes_supported }
   │  GET /.well-known/oauth-authorization-server            ► { issuer, authorize / token / register, S256, CIMD … }
   │
   │  browser: GET /api/v1/oauth/authorize?client_id=https://chatgpt.com/oauth/client.json&code_challenge=…&resource=…
   │    API fetches ChatGPT's client metadata document (CIMD), checks redirect URI + PKCE + resource
   │    302 ─► web app  /oauth/consent?request=<signed request>
   │              sign in (normal login) → choose shop + permissions → Allow
   │              POST /api/v1/oauth/consent/approve ─► redirect_uri?code=…&state=…&iss=…
   │
   │  POST /api/v1/oauth/token  (authorization_code + code_verifier)   ► access token (1 h) + refresh token (90 d)
   ▼
ChatGPT ──POST /api/v1/mcp  Authorization: Bearer bba_…───────► initialize · tools/list · tools/call
              token → grant (person, shop, scopes) → the person's CURRENT role in that shop ∩ scopes
              → ByajBazaar AI tool registry (same tools as the in-app assistant)
```

Two halves, both in this repo:

| Part | Code | What it is |
| --- | --- | --- |
| OAuth 2.1 authorization server | `src/application/features/oauth` (+ entities, repositories, `infrastructure/oauth`) | Discovery, authorize (PKCE S256), consent API, token (code + refresh with rotation), dynamic client registration, Client ID Metadata Documents, revocation, connections. Main database. |
| MCP server | `src/ai/mcp` (+ `infrastructure/adapters/byajbazaar-mcp-access.adapter.ts`) | Streamable HTTP at `/api/v1/mcp`, stateless, JSON responses (fits Lambda + API Gateway: no sessions, no streaming). Exposes the assistant's tools. |
| Web app | `fe-byajbazaar`: `app/oauth/consent`, `app/(protected)/account/connected-apps`, `components/oauth`, `components/shops/ShopLinkSwitcher.tsx` | The consent screen, "ChatGPT & connected apps", deep links that open in the right shop. |

## 2. Set it up

1. **Deploy the backend** — `yarn sls:deploy:production`. Post-deploy runs the migration
   `1795100000000-CreateOAuthForMcp` (tables `oauth_clients`, `oauth_grants`, `oauth_authorization_codes`,
   `oauth_tokens`). No new setting is required; see `.env.example` → "ChatGPT plugin" for the optional ones.
2. **Deploy the web app** (Vercel) — it has the consent screen and the label designer link support.
3. **Find the MCP server URL**: web app → Account → **ChatGPT & connected apps** shows it with a Copy button.
   Production today: `https://q79mhyho7d.execute-api.ap-south-1.amazonaws.com/api/v1/mcp`.
4. **Add it in ChatGPT**: <https://chatgpt.com/plugins> → **+** → **Add custom MCP server** → name `ByajBazaar`,
   description, the MCP server URL (with `/api/v1/mcp`) → authentication **OAuth** (ChatGPT discovers the endpoints
   itself; it uses CIMD, DCR also works) → **Create as a plugin**.
5. ChatGPT opens ByajBazaar: **sign in**, choose the **shop** and the **permissions** → **Allow**. Back in ChatGPT
   review the tools, then in a chat type `@` and pick ByajBazaar.

Optional branded URL: set `MCP_PUBLIC_URL=https://www.byajbazaar.com` on the API and use
`https://www.byajbazaar.com/api/v1/mcp` — the web app proxies `/api/v1/*` and the two `/.well-known/oauth-*`
documents (`next.config.ts`). Tokens are bound to the URL, so connections made with the other URL must reconnect.

## 3. Permissions (OAuth scopes)

A connection never gets more than the person's **role in that shop** allows (checked on every call, so removing a
member or changing their role takes effect at once). The consent screen only offers what the role allows, and
everything is still a preview until confirmed.

| Scope | Shop module | Allows |
| --- | --- | --- |
| `inventory:read` | inventory · view | Search stock, totals, **print labels** |
| `inventory:write` | inventory · edit | Previews of new items / item changes |
| `customers:read` | customers · view | Find customers (phones partly hidden) |
| `customers:write` | customers · edit | Previews of new customers |
| `loans:read` | loans · view | Loans, dues, deposits |
| `loans:write` | loans · edit | Previews of loans, payments, deposits |
| `billing:read` | billing · view | Find and open sales bills (print / PDF / WhatsApp links) |
| `billing:write` | billing · edit | Previews of new bills and bill changes |
| `marketing:read` | marketing · view | AI photos / reels, Instagram posts, music tracks, captions |
| `marketing:write` | marketing · edit | Previews of AI photoshoots / reels, scheduling and cancelling Instagram posts |
| `reports:read` | reports · view | Business overview |

A write scope includes reading. Tools the connection's scopes don't allow are not listed; calling one anyway
returns an OAuth challenge (`_meta["mcp/www_authenticate"]`, `error="insufficient_scope"`) so ChatGPT can ask to
connect again with that permission. What the role forbids is refused without a challenge.

## 4. Tools

The in-app assistant's tools (`src/ai/application/tools`), opted in by `src/ai/mcp/domain/mcp-tool-catalog.ts`
(a new assistant tool is not exposed until it is listed there):

| Tool | Scope | Notes |
| --- | --- | --- |
| `inventory_search`, `inventory_get`, `inventory_summary` | inventory:read | |
| `labels_print` | inventory:read | Returns `printUrl` (see §5). |
| `inventory_create`, `inventory_update` | inventory:write | Preview only. |
| `customers_search` / `customers_create` | customers:read / write | create = preview. |
| `loans_search`, `dues_list`, `deposits_search` | loans:read | |
| `loans_create`, `payments_record`, `deposits_add` | loans:write | Preview only, with duplicate-payment warnings. |
| `reports_overview` | reports:read | |
| `app_navigate` | any | A link to a web app screen (the web app applies the role). |
| `knowledge_search` | any | Only when the knowledge index is set up. |
| `confirm_action`, `cancel_action` | the write scope of the preview | MCP only. The **only** tool that saves anything. |
| `account_profile` | any | Which shop and person (ChatGPT's `openai/profile` tool). |
| `bills_search`, `bills_get` | billing:read | MCP only. Bills by customer / mobile / number / dates; one bill with lines, totals and `url`, `printUrl`, `pdfUrl`, `whatsappUrl` (the bill screen's `?print=1`, `?download=1`, `?whatsapp=1`). |
| `bills_create` | billing:write | MCP only, preview. Stock items priced like the POS: net weight × the rate per gram the user gives + the item's making charge by its mode (fixed, % of metal value, per piece, per gram), or a given / tag price. Never guesses a rate or payment mode (asks). GST and totals by `sales-bills/utils/bill-totals.util.ts`, the billing service's own rules. Saving marks the items sold. |
| `bills_update` | billing:write | MCP only, preview. Customer details, payment mode, amount received, discount, a line's price / rate / quantity; total recalculated. No adding / removing lines, no cancel / delete (that restores stock — done in the app). Bill history channel `chatgpt`. |
| `marketing_library`, `marketing_posts`, `marketing_music_tracks`, `marketing_caption_write` | marketing:read | MCP only. Finished photos / reels with the `ref` to schedule, posts + Instagram status, tracks, AI captions (nothing saved). |
| `marketing_photoshoot_create`, `marketing_reel_create` | marketing:write | MCP only, preview. Start from stock items (id or SKU, 1–5). |
| `marketing_post_schedule` | marketing:write | MCP only, preview. 1–10 posts at their own times (or one carousel), optional `music` (every post becomes a reel). Checked again on confirm (media, track, Instagram connection). |
| `marketing_post_cancel` | marketing:write | MCP only, preview. Scheduled posts only. |

**MCP-only tools.** The Marketing tools (`src/ai/application/tools/marketing`, `mcpOnly: true`) are never offered to
the in-app assistant (the app has its own Marketing screens). They reach Marketing through
`infrastructure/adapters/byajbazaar-marketing.adapter.ts`, which looks Marketing's services up on first use
(`ModuleRef`, like the voice GPU adapter) — the AI module doesn't import the Marketing module.

**Annotations.** Previews are `readOnlyHint: true`. `confirm_action` is `readOnlyHint: false`,
`destructiveHint: true` (it can update items or cancel a scheduled post) and `openWorldHint: true` (scheduled
Instagram posts go out publicly).

**Changes are two steps.** A write tool stores a pending action — the assistant's own lifecycle
(`ai_pending_actions`, 15-minute expiry, payload hash, one execution, permission re-checked at confirmation) — and
returns `{ actionId, payloadHash, preview }`. ChatGPT shows the preview; only after the person agrees does it call
`confirm_action`. Previews are marked `readOnlyHint: true` (they save nothing); `confirm_action` is the write.
Executions land in ByajBazaar's activity log with channel `mcp`, and in `ai_audit_logs`.

Results come as `structuredContent` (the same JSON as text in `content`). Links (`url`, `links[].url`, `printUrl`)
are absolute web app URLs with `?shop=<id>`, so they open in the connected shop (`ShopLinkSwitcher` switches).

## 5. Printing labels with ByajBazaar AI

New tool `labels.print` (`src/ai/application/tools/inventory/labels.tools.ts`), for the in-app assistant (web, the
✨ bar, voice) and for ChatGPT: "print labels for today's new items", "AB-0012 ke 3 label", "silver payal ke tag".

- Finds items by ids from earlier results, SKUs, name / metal / purity / category, added today or between dates
  (India time), or the latest N — at most 50 items (the label preview API's limit), `copies` labels each.
- Read-only (inventory · view): no confirmation needed, nothing changes.
- Returns the label designer link `/inventory/label-designer?ids=…&qty=…&template=…&print=1`. The designer opens
  with those items selected and the copies set, and starts printing with the shop's usual label stock (or the one
  asked for: `template` = `batch` 50×100 tags / `roll` 50×25). Without those parameters the designer works as before.
- In the app it is a `label_print` card with a **Print labels** button (web). ChatGPT gets `printUrl`. The mobile app
  ignores the new card type (no button there yet).

## 6. OAuth details

| Endpoint | |
| --- | --- |
| `GET /.well-known/oauth-protected-resource[/api/v1/mcp]` | RFC 9728. `resource` = the MCP URL. |
| `GET /.well-known/oauth-authorization-server` | RFC 8414. `code_challenge_methods_supported: [S256]`, `client_id_metadata_document_supported: true`, `authorization_response_iss_parameter_supported: true`, auth methods `none`, `client_secret_basic`, `client_secret_post`. |
| `GET /api/v1/oauth/authorize` | Code flow, PKCE S256 required, `resource` must be the MCP URL (RFC 8707). Unknown client / redirect URI → an error page (never a redirect). |
| `GET /api/v1/oauth/consent`, `POST …/approve`, `POST …/deny` | The consent screen's API (login session required; not API keys). |
| `POST /api/v1/oauth/token` | `authorization_code` (+ `code_verifier`), `refresh_token`. Form or JSON. |
| `POST /api/v1/oauth/register` | RFC 7591 dynamic client registration (MCP Inspector, Claude, Cursor …). 20/min per IP. |
| `POST /api/v1/oauth/revoke` | RFC 7009. A refresh token ends the whole connection. |
| `GET /api/v1/oauth/connections`, `DELETE …/:id` | "ChatGPT & connected apps". |

- **Clients.** ChatGPT identifies itself with a Client ID Metadata Document (`client_id` =
  `https://chatgpt.com/oauth/client.json`), fetched by the API (https only, public addresses only — checked when the
  socket connects —, no redirects, 64 KB, 5 s) and cached per its `Cache-Control` (5 min–24 h). Because the server
  returns `iss` on every authorization response (RFC 9207), ChatGPT uses its stable redirect URI
  `https://chatgpt.com/connector_platform_oauth_redirect`. CIMD clients are public (`none` + PKCE); `private_key_jwt`
  is not supported.
- **Tokens.** Opaque (`bba_…` access, `bbr_…` refresh, `bbc_…` codes); only SHA-256 hashes are stored. Access
  tokens: 1 hour, audience = the MCP URL, accepted nowhere else (the REST API refuses them). Refresh tokens: 90 days,
  rotated on every use; a rotated one presented again more than 60 s later ends the connection (theft). A replayed
  code ends the connection too. Codes: 5 minutes, single use.
- **Consent request.** `authorize` hands the consent screen a signed request (HS256, key derived from
  `TOKEN_SECRET`, own audience, 15 minutes) — the redirect URI and PKCE challenge can't be changed on the way.
- **Paywall.** Connecting is not paywalled (staff may connect to the owner's shop); every MCP tool call checks the
  shop's plan like the API does and explains when it has ended.

## 7. Operating it

| Task | How |
| --- | --- |
| Turn it all off | `MCP_ENABLED=false` (MCP answers 404, OAuth refuses); redeploy. |
| Someone lost a phone / left | Account → ChatGPT & connected apps → Disconnect; or remove the member from the shop (MCP access stops at once). |
| See what ChatGPT did | Activity log (category AI, channel `mcp`); `ai_audit_logs` (`data.channel = 'mcp'`, `grantId`). |
| Rate limits | MCP: 120 requests/min per connection (per token, not per IP — every ChatGPT user shares OpenAI's IPs). |
| Old rows | Expired codes / tokens are harmless; clean up with `DELETE FROM oauth_tokens WHERE expires_at < now() - interval '30 days'` (same for `oauth_authorization_codes`). |

## 8. Testing

- Unit / flow tests: `test/oauth/oauth.test.ts` (the whole ChatGPT flow, rotation, replay, DCR, errors),
  `test/ai/mcp.test.ts` (tools, scopes, previews → confirm, step-up, JSON-RPC through the SDK transport),
  `test/ai/labels.test.ts`. `yarn test`.
- By hand: `npx @modelcontextprotocol/inspector@latest` → Streamable HTTP → the MCP URL → Connect (it registers itself
  with DCR and opens the consent screen).
- Quick checks: `curl -i -X POST <MCP URL>` → 401 with `WWW-Authenticate: Bearer resource_metadata="…"`;
  `curl <base>/.well-known/oauth-authorization-server`.

## 9. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| ChatGPT: "can't connect" right away | The 401 / metadata must come from the same base URL as the MCP URL. With `MCP_PUBLIC_URL` set, use that URL. |
| Consent screen: "This connection request has expired" | More than 15 minutes on the screen — connect again from ChatGPT. |
| After Google sign-in you land on the dashboard | The screen comes back by itself (`PendingOAuthConsentResumer`); otherwise connect again — you're signed in now. |
| Tool says "This needs the … permission" | That permission was unticked; reconnect (ChatGPT offers it) and allow it. |
| Tool says the role doesn't allow it | The person's role in that shop — the owner can change it in Team. |
| Tool says the plan has ended | The shop owner renews in Plan & billing. |
| Label link opens the wrong shop | It carries `?shop=`; the web app switches unless photo uploads are still running (finish them, open the link again). |

## 10. Listing the plugin in the ChatGPT plugin directory

The package is in `chatgpt-plugin/byajbazaar/` (Agent Plugins format: `plugin.json`, `mcp.json`, `skills/`, `assets/`).
Build the upload ZIPs with `python3 chatgpt-plugin/build-zip.py` → `chatgpt-plugin/dist/`:

- `byajbazaar-plugin-<version>.zip` — upload this one. `mcp.json` declares OAuth (`client.mode: cimd`, DCR fallback)
  and the default scopes under `extensions["com.openai"].auth`, as OpenAI's docs describe.
- `byajbazaar-plugin-<version>-plain.zip` — `mcp.json` with only `type` + `url` (the strict Agent Plugins schema; auth
  is then found by OAuth discovery). Only if the portal rejects the first.

The script checks OpenAI's listing limits (name ≤ 30, subtitle ≤ 30, description ≤ 4000, three prompts ≤ 128, the four
HTTPS URLs, icons, 5 positive + 3 negative review cases, skill frontmatter). Bump `version` in `plugin.json` for every
new upload; tool changes on the server don't need a new ZIP (the portal rescans).

Before connecting the MCP server in the portal:

1. **Branded MCP URL.** The package uses `https://www.byajbazaar.com/api/v1/mcp` (domain verification can't be done on
   the API Gateway host). Set `MCP_PUBLIC_URL=https://www.byajbazaar.com` on the API and redeploy, then check
   `https://www.byajbazaar.com/.well-known/oauth-protected-resource/api/v1/mcp` shows that URL as `resource`.
   Existing ChatGPT connections made with the old URL must reconnect.
2. **Domain verification.** The portal shows a token: set it as `OPENAI_APPS_CHALLENGE` on the web app (Vercel) and
   redeploy; `https://www.byajbazaar.com/.well-known/openai-apps-challenge` then returns it (web app
   `app/.well-known/openai-apps-challenge/route.ts`).
3. **Review details.** In the portal enter a demo shop login (no OTP / MFA) with sample stock, loans, finished
   marketing photos and a connected test Instagram account, and a video walkthrough URL. Credentials never go in the
   ZIP.
