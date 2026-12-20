# Thor Plane — Cloudflare read plane (slices 1 + 1b)

One Cloudflare Worker (`thor-plane`), two tenants routed by path prefix:
**arena** (Thor Arena tank ladder, slice 1) and **neon-brass**
(Neon Brass fleet league, slice 1b). The binding contract is
[`../docs/PLANE-CONTRACT.md`](../docs/PLANE-CONTRACT.md); this directory
implements it exactly.

The plane serves public ladder pages from the Worker + per-game D1,
accepts Thor-posted results (replay first, then match) behind
**per-tenant bearer secrets** with SHA-256 verification, stores replays
in R2, and publishes both `replay_sha256` and `final_state_hash` on every
match so standings are verifiable by re-simulation. Ratings are computed
by the Thor (Glicko-2, single authority) and only stored/published here.

**Status (2026-12-20): LIVE, both tenants.** Deployed to
https://thor-plane.casey-digennaro.workers.dev — D1 `thor-arena-db` +
`neon-brass-db`, R2 `si-thor-plane`, KV `THOR_PLANE_KV` provisioned;
252-match Arena backlog synced, public standings cross-checked exact
against Thor `db.json`; Neon Brass tenant enabled with proven ingest
(smoke fixture segregated; headline fills when the NB exporter posts).
Records: `../docs/GOLIVE.md`, `../docs/SLICE1B.md`. Ingest CPU
measured p99 6.6 ms — fits Workers Free ($0/mo) at current scale.

## Files

| File | What |
| --- | --- |
| `src/index.js` | The Worker. Single file, zero runtime deps. Tenant registry, per-tenant ingest auth, HTML pages, JSON APIs, replay streaming. |
| `migrations/0001_init.sql` | Arena schema: core tables + `arena_bot_meta`. Seeds `arena-s0-smoke` and `arena-s1`. Idempotent-ish (`IF NOT EXISTS` / `INSERT OR IGNORE`). |
| `migrations-neon/0001_init.sql` | Neon Brass schema: same core tables + `neon_pmar_traits`. Seeds `neon-s0-smoke` and `neon-s1`. |
| `wrangler.toml` | Worker config + bindings. |
| `test/smoke.mjs` | Self-contained local proof, both tenants (miniflare D1/R2/KV via `wrangler dev --local`). Writes evidence to `../evidence/worker-local-test.*` (summary copied to `../docs/evidence/`). |
| `provision.mjs` | Creates both D1s + R2/KV, applies per-tenant migrations via the D1 query API, sets both secrets. Dry-run by default. |
| `deploy.mjs` | Multipart Worker upload with complete bindings. Dry-run by default. |
| `cf-lib.mjs` | Token resolution (env `CF_API_TOKEN` or the winnings OAuth pair) + CF API helpers. Never prints tokens. |

## Bindings

| Binding | Type | Resource | Notes |
| --- | --- | --- | --- |
| `ARENA_DB` | D1 | `thor-arena-db` | Per-game DB (slice 1). |
| `NEON_DB` | D1 | `neon-brass-db` | Per-game DB (slice 1b); carries `neon_pmar_traits`. |
| `REPLAYS` | R2 | `si-thor-plane` | One bucket, tenant prefixes (`arena/replays/…`, `neon-brass/replays/…`). Private; reads go through the Worker. |
| `THOR_PLANE_KV` | KV | namespace `THOR_PLANE_KV` | Keys prefixed `<game>:<season>:…` (rulesets/config; unused by current routes, wired for later slices). |
| `INGEST_SECRET` | secret_text | Workers secret | Arena ingest bearer. Per-tenant since 1b; set via secrets API; never in this repo. |
| `INGEST_SECRET_NEON_BRASS` | secret_text | Workers secret | Neon Brass ingest bearer. Thor copy: `~/.config/thor-plane/neon-brass-ingest-secret` (600). |
| `ENVIRONMENT` | plain_text var | `production` | Displayed on pages / health. |

### Placeholders (filled at provision time)

In `wrangler.toml`, each `[[d1_databases]]` block's
`database_id = "REPLACE_AT_PROVISION"` and the KV `id` placeholder are
patched by `provision.mjs --live --write-config` (block-scoped patching —
a cross-block regex once stamped the arena id into the NEON_DB block;
caught pre-deploy, see `../docs/SLICE1B.md`). All ids are filled in the
live config.

## HTTP surface (slices 1 + 1b)

Auth on ingest routes: `Authorization: Bearer <tenant secret>` —
per-tenant since 1b (`INGEST_SECRET` for arena,
`INGEST_SECRET_NEON_BRASS` for neon-brass; constant-time compare, 401 on
mismatch — including the other tenant's secret — header never logged).
Routes below are shown for arena; neon-brass mirrors them under
`/neon-brass/…` and `/api/neon-brass/…` with the same shapes
(`map_family` = scenario name, participants carry PM-AR version refs and
optional `trait_hypotheses(_json)` / `mixture_weights(_json)`).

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
| `GET /api/health` | `{ ok, tenants: [...] }` with per-tenant `db` + `ingest_secret_configured`, plus `arena_db` / `neon_db`. |
| `/neon-brass/*`, `/api/neon-brass/*` | Same surface as arena (ladder, bots w/ PM-AR traits, matches, replays, stats, ingest). Live since slice 1b. |

Headline season (per tenant) = most recently started season of that game
whose id does not contain `smoke` and that has not ended (`arena-s1`,
`neon-s1` today).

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
printf 'INGEST_SECRET=%s\nINGEST_SECRET_NEON_BRASS=%s\n' "\$INGEST_SECRET" "\$INGEST_SECRET_NEON_BRASS" > .dev.vars
npx wrangler d1 migrations apply ARENA_DB --local
npx wrangler d1 migrations apply NEON_DB --local
npx wrangler dev --local                                # http://127.0.0.1:8787/arena/ and /neon-brass/
```

Local mode uses miniflare-backed D1/R2/KV under `.wrangler/state` (or
`--persist-to <dir>`); the `REPLACE_AT_PROVISION` ids are fine locally.

## Provision + deploy

Token: env `CF_API_TOKEN`, or the winnings OAuth pair at
`~/workspace/winnings/.oauth-tokens.json` (refreshed like `cf_oauth.py`).
Optional env `CF_ACCOUNT_ID` pins the account; otherwise the first account
from `GET /accounts` is used. Tokens and secrets are never printed.

```sh
cd cloudflare

# 1. Dry-runs first (no CF calls): review the plan + exact upload metadata
node provision.mjs
node deploy.mjs

# 2. Provision: create both D1s, R2 si-thor-plane, KV THOR_PLANE_KV,
#    apply per-tenant migrations via the D1 query API, set both secrets,
#    patch wrangler.toml placeholders. Idempotent — safe to re-run.
INGEST_SECRET='<arena-secret>' INGEST_SECRET_NEON_BRASS='<neon-secret>' node provision.mjs --live --write-config

# 3. Deploy (every --live deploy sends both secret texts from env — the
#    scripts PUT rejects name-only secret_text, error 10021):
INGEST_SECRET='<arena-secret>' INGEST_SECRET_NEON_BRASS='<neon-secret>' node deploy.mjs --live --with-secret

# 4. Verify:
curl https://thor-plane.<account-subdomain>.workers.dev/api/health
curl https://thor-plane.<account-subdomain>.workers.dev/arena/
curl https://thor-plane.<account-subdomain>.workers.dev/neon-brass/

# Secret rotation (either tenant):
INGEST_SECRET='<new>' INGEST_SECRET_NEON_BRASS='<new>' node provision.mjs --live --only-secret
```

Thor posters: arena reads `ARENA_CF_URL` / `ARENA_INGEST_SECRET` from
`~/.config/thor-arena/poster.env` (600); the Neon Brass poster reads its
bearer from `~/.config/thor-plane/neon-brass-ingest-secret` (600) with
`ARENA_GAME=neon-brass` (see `../docs/SLICE1B.md`).

### Deploy traps (obeyed in `deploy.mjs`)

- Uploads without full bindings in metadata wipe non-secret bindings —
  every upload sends both D1s + R2 + KV + both `secret_text`s + `ENVIRONMENT`.
- Module parts use `application/javascript+module` only
  (`application/javascript` / `-module` fail with 10021/10162). Multipart
  shape copied from the proven gitpp spec + `cf_oauth.py` `multipart_put`.
- The scripts PUT rejects `secret_text` declared by name only (10021,
  live-verified 2026-12-20) — every live deploy sends the secret texts
  from env (idempotent; rotation = new env values).

## Neon Brass onboarding (slice 1b — done 2026-12-19)

1. ✅ `neon-brass-db` created from `migrations-neon/0001_init.sql`
   (`neon_pmar_traits` swapped in).
2. ✅ `NEON_DB` block in `wrangler.toml` + deploy metadata bindings.
3. ✅ `TENANTS["neon-brass"].enabled = true`; per-tenant secret binding.
4. NB lane posts round results to `/api/neon-brass/ingest/replay/:match_id`
   then `/api/neon-brass/ingest/match` (same shapes; `map_family` =
   scenario name, participants carry PM-AR version refs + optional trait
   fields). Exact handoff: `../docs/SLICE1B.md`.

## Evidence

Local proof transcript + machine-readable summary (regenerated by
`npm test`):

- `../evidence/worker-local-test.log`
- `../evidence/worker-local-test-summary.json` — `{ pass, assertions: [{ name, ok, detail }] }`
