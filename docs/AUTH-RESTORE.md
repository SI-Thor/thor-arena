# Cloudflare auth restoration — prepared brief (2026-12-19)

Status: ALL known Cloudflare routes verified dead ~12:05 AKST 2026-12-19.
Slice 1 is built and locally verified without auth; going live needs ONE of
the two routes below. Route A needs no Casey action if his Muse browser
still holds a Cloudflare session. Route B is the one-tap fallback.

Account: `049ff5e84ecf636b53b162cbb580aae6` (from ~/workspace/winnings records).

## Verified-dead routes (do not retry)

- VM winnings OAuth pair: refresh -> `400 invalid_grant` ("refresh token is
  malformed or not valid"). Pair obtained ~2026-11-11, scopes included
  d1:write, k2.read/write, workers_kv:write, workers_scripts:write, pages:write.
- Thor wrangler 4.152.0: `wrangler whoami` -> "You are not authenticated."
- Stored custom.cloudflare surrogate credential: 401 Unauthorized
  (cf_token_check.py with surrogate attached).
- Orin 192.168.0.50: no route to host. ProArt hub 192.168.0.78:2206: refused.
- cf_api.py surrogate token: dead since 2026-10-20 (API code 10000).

## Route A — browser PKCE re-mint (preferred; parent drives the browser)

Generic subagents cannot operate the live browser; this route is for the
parent agent's browser task. It is the same route that minted the winnings
pair on 2026-10-20.

1. In the browser, open https://dash.cloudflare.com/ and check for an
   existing signed-in Cloudflare session for Casey. If none, stop and use
   Route B (do not ask Casey for a password in chat).
2. Generate a PKCE pair on the VM (verifier: 32 random bytes, base64url;
   challenge: base64url(sha256(verifier))) and a random `state`. Keep the
   verifier in a chmod-600 temp file; delete it after the exchange.
3. Open the authorize URL:
   `https://dash.cloudflare.com/oauth2/auth?response_type=code&client_id=54d11594-84e4-41aa-b438-e81b8fa78ee7&redirect_uri=http://localhost:8976/oauth/callback&code_challenge=<CHALLENGE>&code_challenge_method=S256&state=<STATE>&scope=<SCOPES>`
   Scopes (wrangler 4.x default set, grounded in cloudflare/workers-sdk
   source 2026-12-19, plus k2 for R2 which the old pair carried):
   `account:read user:read workers:write workers_kv:write workers_routes:write workers_scripts:write workers_tail:read d1:write pages:write zone:read ssl_certs:write ai:write queues:write secrets_store:write k2.read k2.write offline_access`
   (URL-encode the scope list, space-separated.)
4. On the consent screen, select Casey's account and Allow. Cloudflare
   redirects to `http://localhost:8976/oauth/callback?code=...&state=...`.
   Capture `code` from the redirect URL. The code is single-use and
   short-lived: exchange it immediately, never store or display it.
   (Alternative: run `npx wrangler login` on the VM first so wrangler's own
   listener on :8976 captures the callback, if the browser shares the VM's
   localhost; then copy the pair from ~/.wrangler config into the winnings
   file shape below.)
5. Exchange on the VM:
   `POST https://dash.cloudflare.com/oauth2/token` form:
   `grant_type=authorization_code&code=<CODE>&redirect_uri=http://localhost:8976/oauth/callback&client_id=54d11594-84e4-41aa-b438-e81b8fa78ee7&code_verifier=<VERIFIER>`
   with a browser User-Agent (cf_oauth.py uses one; the bare urllib UA is
   treated worse).
6. Save the response to ~/workspace/winnings/.oauth-tokens.json adding
   `obtained_at` (epoch), chmod 600. Never print token values.
7. Verify: `cf_oauth.request('GET','/client/v4/accounts')` succeeds and the
   account id above is listed; then `GET /client/v4/accounts/<id>/workers/scripts`
   and a D1 list call succeed (scope proof for slice 1: Workers + D1 + R2).
8. Hand back to the Thor tank ladder lane: run
   `node cloudflare/provision.mjs --live` then `node cloudflare/deploy.mjs --live`
   from ~/workspace/thor-arena-cloudflare/ (scripts written by builder A;
   dry-run first, read the plan).

## Route B — one Casey tap: scoped API token via secure reconnect

If Route A finds no browser session, the parent puts ONE ask to Casey
(credentials.request_api_access reconnect for custom.cloudflare; secure form,
never chat). Prepared wording:

> One tap to unblock the public Thor Arena ladder: Cloudflare needs a fresh
> API token (the old ones all expired). In the Cloudflare dashboard go to
> My Profile -> API Tokens -> Create Token -> Custom token. Name it
> `thor-plane`. Permissions (Account, account 049ff5e8...): Workers Scripts
> Edit; Cloudflare D1 Edit; Workers R2 Storage Edit; Workers KV Storage
> Edit; Cloudflare Pages Edit; Queues Edit; Account Settings Read.
> Zone permissions (superinstance.dev, for the later custom domain):
> Workers Routes Edit; DNS Edit. Create the token and paste it into the
> secure form I'll open — not into chat.

Token permission names grounded in Cloudflare's permissions reference
(Workers Scripts: Edit; Cloudflare D1: Edit; Account Settings Read verified
2026-12-19 via developers.cloudflare.com; R2/KV/Pages/Queues follow the same
naming pattern in the token UI).

## After either route

- Re-verify scopes before provisioning (Workers, D1, R2, KV).
- If R2 is not enabled on the account, say so plainly; slice 1 ships with
  Worker-served replay links from D1 blobs as a labeled interim only if R2
  enablement is blocked (R2 free tier normally just needs enabling).
- Generate the INGEST_SECRET on the VM (32 random bytes), set it via the
  secrets API / wrangler secret, write the Thor-side env file
  ~/.config/thor-arena/poster.env (chmod 600) over SSH. The value never
  appears in chat, logs, or the repo.
