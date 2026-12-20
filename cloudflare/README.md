# Thor Plane — Cloudflare slice 1 (Arena ladder read plane)

One Cloudflare Worker (`thor-plane`), two tenants routed by path prefix:
**arena** (Thor Arena tank ladder, live in slice 1) and **neon-brass**
(Neon Brass fleet league, registered but disabled until slice 1b).
The binding contract is [`../CONTRACT.md`](../CONTRACT.md); this directory
implements it exactly.

Slice 1 serves public Arena ladder pages from the Worker + D1, accepts
Thor-posted results (replay first, then match) behind a bearer secret with
SHA-256 verification, stores replays in R2, and publishes both
`replay_sha256` and `final_state_hash` on every match so standings are
verifiable by re-simulation. Ratings are computed by the Thor (Glicko-2,
single authority) and only stored/published here.

**Status (2026-12-20): LIVE.** Deployed to
https://thor-plane.casey-digennaro.workers.dev — D1 `thor-arena-db`,
R2 `si-thor-plane`, KV `THOR_PLANE_KV` provisioned; 252-match backlog
synced from the Thor; public standings cross-checked exact against
Thor `db.json`. Go-live record: `../docs/GOLIVE.md`. Ingest CPU
measured p99 6.6 ms — fits Workers Free ($0/mo) at current scale.

## Files

| File | What |
| --- | --- |
| `src/index.js` | The Worker. Single file, zero runtime deps. Tenant registry, ingest, HTML pages, JSON APIs, replay streaming. |
| `migrations/0001_init.sql` | Core schema (seasons, bots, bot_versions, matches, match_participants, ratings_history, replays, ingest_log) + `arena_bot_meta`. Seeds `arena-s0-smoke` and `arena-s1`. Idempotent-ish (`IF NOT EXISTS` / `INSERT OR IGNORE`). |
| `wrangler.toml` | Worker config + bindings. Two placeholders (below). |
| `test/smoke.mjs` | Self-contained local proof (miniflare D1/R2/KV via `wrangler dev --local`). Writes evidence to `../evidence/worker-local-test.*`. |
| `provision.mjs` | Creates D1/R2/KV, applies migrations via the D1 query API, sets the secret. Dry-run by default. |
| `deploy.mjs` | Multipart Worker upload with complete bindings. Dry-run by default. |
| `cf-lib.mjs` | Token resolution (env `CF_API_TOKEN` or the winnings OAuth pair) + CF API helpers. Never prints tokens. |

## Bindings

| Binding | Type | Resource | Notes |
| --- | --- | --- | --- |
| `ARENA_DB` | D1 | `thor-arena-db` | Per-game DB; Neon Brass gets `neon-brass-db` + `NEON_DB` in slice 1b. |
| `REPLAYS` | R2 | `si-thor-plane` | One bucket, tenant prefixes (`arena/replays/…`). Private; reads go through the Worker. |
| `THOR_PLANE_KV` | KV | namespace `THOR_PLANE_KV` | Keys prefixed `<game>:<season>:…` (rulesets/config; unused by slice-1 routes, wired for later slices). |
| `INGEST_SECRET` | secret_text | Workers secret | Bearer for ingest routes. Set via secrets API; never in this repo. |
| `ENVIRONMENT` | plain_text var | `production` | Displayed on pages / health. |

### Placeholders (filled at provision time)

In `wrangler.toml`:

- `[[d1_databases]] database_id = "REPLACE_AT_PROVISION"` → created D1 id
- `[[kv_namespaces]] id = "REPLACE_AT_PROVISION"` → created KV namespace id

`provision.mjs --live --write-config` patches both. Everything else in
`wrangler.toml` is final.

## HTTP surface (slice 1)

Auth on ingest routes: `Authorization: Bearer <INGEST_SECRET>`
(constant-time compare, 401 on mismatch, header never logged).

| Route | What |
| --- | --- |
| `POST /api/arena/ingest/replay/:match_id` | Raw JSONL body + `x-replay-sha256` header. Hash mismatch → 422; same id+hash → 200 `{dedup:true}`; same id, different hash → 409. Stores `arena/replays/<match_id>.jsonl` in R2. |
| `POST /api/arena/ingest/match` | Match JSON (see CONTRACT.md). 409 unless the replay is already stored with matching sha. Upserts bots/versions (+ `arena_bot_meta`), inserts match/participants/ratings_history, logs ingest. Idempotent on `match_id`. `smoke` is forced on for the smoke season / `smoke-fixture` source so fixtures can never pollute headline standings. |
| `GET /arena/` | Ladder page: headline standings (current non-smoke season), recent matches with replay links + both hashes, clearly-labeled smoke section. |
| `GET /arena/bots/:bot_id` | Bot page: versions, rating history, matches. |
| `GET /arena/matches/:match_id` | Match page: participants, verification hashes, replay download. |
| `GET /arena/replays/:match_id.jsonl` | Streams the R2 object, `application/x-ndjson`, `x-replay-sha256` header. |
| `GET /api/arena/ladder?season=` | JSON standings (default: current headline season; smoke excluded unless a smoke season is requested). |
| `GET /api/arena/matches/:match_id` | JSON match record incl. hashes + replay info. |
| `GET /api/arena/stats` | Row counts (bots, matches, replays, ingest ok/fail). |
| `GET /api/health` | `{ ok, tenants: [...] }` + D1 reachability. |
| `/neon-brass/*`, `/api/neon-brass/*` | 501 JSON `tenant_not_onboarded` with the slice-1b onboarding pointer. No fake data. |

Headline season = most recently started arena season whose id does not
contain `smoke` and that has not ended (`arena-s1` today).

## Run locally

Requires Node ≥ 20 (developed on v24) and the installed wrangler 4.x.

```sh
cd cloudflare
npm install

# One-command proof (recommended): temp secret, local migrations,
# wrangler dev --local on a free port, 17 assertions, evidence written
# to ../evidence/worker-local-test.log + worker-local-test-summary.json
npm test

# Or poke it by hand:
printf 'INGEST_SECRET=%s\n' "\$INGEST_SECRET" > .dev.vars
npx wrangler d1 migrations apply ARENA_DB --local
npx wrangler dev --local                                # http://127.0.0.1:8787/arena/
```

Local mode uses miniflare-backed D1/R2/KV under `.wrangler/state` (or
`--persist-to <dir>`); the `REPLACE_AT_PROVISION` ids are fine locally.

## Provision + deploy (once Cloudflare auth is restored)

Token: env `CF_API_TOKEN`, or the winnings OAuth pair at
`~/workspace/winnings/.oauth-tokens.json` (refreshed like `cf_oauth.py`).
Optional env `CF_ACCOUNT_ID` pins the account; otherwise the first account
from `GET /accounts` is used. Tokens and secrets are never printed.

```sh
cd cloudflare

# 1. Dry-runs first (no CF calls): review the plan + exact upload metadata
node provision.mjs
node deploy.mjs

# 2. Provision: create D1 thor-arena-db, R2 si-thor-plane, KV THOR_PLANE_KV,
#    apply migrations via the D1 query API, patch wrangler.toml placeholders.
#    (The secret step warns on first run: the Worker does not exist yet.)
INGEST_SECRET='<choose-a-long-random-secret>' node provision.mjs --live --write-config

# 3. First deploy, bootstrapping the secret into the upload:
INGEST_SECRET='<same-secret>' node deploy.mjs --live --with-secret

# 4. Verify:
curl https://thor-plane.<account-subdomain>.workers.dev/api/health
curl https://thor-plane.<account-subdomain>.workers.dev/arena/

# Later deploys (secret_text by name preserves the stored secret):
node deploy.mjs --live

# Secret rotation:
INGEST_SECRET='<new-secret>' node provision.mjs --live --only-secret
```

Then point the Thor poster at the Worker (`ARENA_CF_URL`, `ARENA_INGEST_SECRET`
in `~/.config/thor-arena/poster.env`, chmod 600 — see CONTRACT.md "Thor
poster contract").

### Deploy traps (obeyed in `deploy.mjs`)

- Uploads without full bindings in metadata wipe non-secret bindings —
  every upload sends D1 + R2 + KV + `secret_text` + `ENVIRONMENT`.
- Module parts use `application/javascript+module` only
  (`application/javascript` / `-module` fail with 10021/10162). Multipart
  shape copied from the proven gitpp spec + `cf_oauth.py` `multipart_put`.
- `secret_text` is re-declared by name only so redeploys keep the stored
  secret; only `--with-secret` sends the value (bootstrap/rotation).

## Neon Brass onboarding (slice 1b, no Worker rewrite)

1. Create `neon-brass-db` from `migrations/0001_init.sql` (swap
   `arena_bot_meta` for `neon_pmar_traits`).
2. Add a `[[d1_databases]]` block (`NEON_DB`) to `wrangler.toml` and to the
   deploy metadata bindings.
3. Flip `TENANTS["neon-brass"].enabled` to `true` in `src/index.js`
   (handlers already route by tenant: DB binding, R2 prefix, ingest log).
4. POST round results to `/api/neon-brass/ingest/replay/:match_id` then
   `/api/neon-brass/ingest/match` (same shapes; `map_or_scenario` = scenario
   name, participants carry PM-AR version refs).

## Evidence

Local proof transcript + machine-readable summary (regenerated by
`npm test`):

- `../evidence/worker-local-test.log`
- `../evidence/worker-local-test-summary.json` — `{ pass, assertions: [{ name, ok, detail }] }`
