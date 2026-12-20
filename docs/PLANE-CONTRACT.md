# Thor Plane — coordinator contract (2026-12-19)

One Cloudflare plane, two tenants: `arena` (Thor Arena tank ladder) and
`neon-brass` (Neon Brass fleet league / iPad). This file is the contract all
builders implement against. The architecture doc (docs/CLOUDFLARE.md) carries
the rationale; this file carries the exact shapes.

## Tenant model (decided)

- **Worker**: ONE Worker, `thor-plane`, tenant routing by path prefix
  (`/arena/...`, `/neon-brass/...`, APIs under `/api/<game>/...`). Shared
  ingest auth, hash verification, and page shell code; a tenant registry in
  code maps game -> { D1 binding, R2 prefix, display name }. Per-game Workers
  rejected: ingest/verification logic would drift between copies.
- **D1**: PER-GAME databases (`thor-arena-db`, `neon-brass-db`) with SHARED
  schema conventions (same core tables, game-specific extension tables).
  One-DB-with-discriminator rejected: season resets/migrations in one game
  must never endanger the other; rating state is separate by design; D1
  per-database limits then scale per tenant.
- **R2**: ONE bucket `si-thor-plane`, tenant prefixes (`arena/replays/`,
  `neon-brass/replays/`, `neon-brass/traces/`, `neon-brass/highlights/`).
  Public reads go through the Worker (never a public bucket), so the tenant
  boundary is enforced in code per prefix. R2 free-tier allowances are
  account-level, so per-game buckets would buy nothing.
- **Queues**: ONE queue `thor-jobs`, shared job envelope
  `{ game, job_type, job_id, idempotency_key, payload, enqueued_at }`.
  One Thor puller service serves both games and routes by `game`. Split into
  per-game queues only if contention is measured.
- **KV**: one namespace `THOR_PLANE_KV`, keys prefixed `<game>:<season>:...`
  (rulesets, config, flags).
- **AI Gateway**: one gateway `thor-plane`; every request carries metadata
  tags `{ game, bot_id, seat }` for per-game/per-bot cost accounting.
  Provider keys live only in the gateway / Workers secrets.
- **Durable Objects**: one class `MatchRoom`, instance id `<game>:<match_id>`.
  Lockstep order relay + spectate fan-out. (Slice 2+, designed not built.)
- **Analytics Engine**: one dataset `thor_plane_events`, `game` as a blob
  index on every event.
- **Vectorize**: per-game indexes (`arena-replays`, `neon-brass-traces`) —
  embedding spaces differ per game. (Later slice.)
- **Pages**: per-game Pages projects for front doors when needed (Neon Brass
  iPad PWA needs COOP/COEP for Godot threaded WASM). Slice 1 serves Arena
  pages from the Worker directly.
- **Turnstile**: required on public match creation (Neon Brass human
  matches). Arena bot uploads keep their own smoke-test gate.
- **Trust property (plane-wide)**: every match record publishes
  `replay_sha256` (SHA-256 hex over the exact JSONL bytes stored in R2) and
  `final_state_hash` (simulator's end-state hash), plus `sim_version` and
  `ruleset_version`. Anyone can download the replay, re-simulate with the
  published sim version, and check both hashes. Standings are verifiable,
  not merely asserted.

## Bot identity (shared pattern)

Core identity columns identical in both games' `bots` tables:
`bot_id` (namespaced slug, e.g. `arena:brawler-v3`, `neon:gemma-sft-balanced`),
`name`, `author_seat`, `author_model`, `created_at`, `status`.
`bot_versions(bot_id, version, artifact_ref, created_at, notes)`.
Per-game extensions:
- Arena: `arena_bot_meta(bot_id, version, draft_style, smoke_status, smoke_seeds)`.
- Neon Brass: `neon_pmar_traits(bot_id, version, trait_hypotheses_json, mixture_weights_json, updated_at)`
  — D1 is the cross-device source of truth; the Thor syncs its local store
  against it.

## Core schema conventions (both DBs)

- `seasons(season_id, game, name, ruleset_version, started_at, ended_at)`
- `bots(bot_id, name, author_seat, author_model, created_at, status)`
- `bot_versions(bot_id, version, artifact_ref, created_at, notes)`
- `matches(match_id, season_id, played_at, map_or_scenario, seed, sim_version, ruleset_version, winner_bot_id, replay_sha256, final_state_hash, replay_key, source, smoke, created_at)`
- `match_participants(match_id, bot_id, version, placement, score, rating_before, rating_after, rd_after, vol_after)`
- `ratings_history(bot_id, match_id, rating, rd, vol, recorded_at)`
- `replays(match_id, r2_key, sha256, bytes, uploaded_at)`
- `ingest_log(id, game, match_id, ok, detail, received_at)`
Ratings are computed by the Thor (Glicko-2, single authority) and posted;
the Worker stores and publishes, never recomputes. `smoke=1` rows are test
fixtures and are labeled as such on every public surface; they never count
in headline standings (separate smoke season).

## HTTP contract (slice 1)

Auth: `Authorization: Bearer <tenant secret>` on all ingest routes —
**per-tenant secrets** (decided slice 1b, 2026-12-19): Worker secret
bindings `INGEST_SECRET` (arena) and `INGEST_SECRET_NEON_BRASS`
(neon-brass); constant-time compare against the tenant's own binding, so
the other tenant's secret also 401s; never log the header. One tenant's
leak or rotation cannot write or break the other's ladder.

- `POST /api/arena/ingest/replay/:match_id` — raw JSONL body,
  header `x-replay-sha256`. Worker hashes body, 422 on mismatch, stores to
  R2 `arena/replays/<match_id>.jsonl`, upserts `replays` row. Idempotent:
  same match_id + same hash -> 200 `{ok:true, dedup:true}`; same id +
  different hash -> 409.
- `POST /api/arena/ingest/match` — JSON:
  `{ match_id, season_id, played_at, map_family, seed, sim_version, ruleset_version, winner_bot_id, final_state_hash, replay_sha256, source: "thor"|"smoke-fixture", smoke: bool, participants: [{ bot_id, name, version, author_seat, author_model, placement, score, rating_before, rating_after, rd_after, vol_after }] }`
  Worker verifies the replay exists in R2 with matching sha (409 if absent),
  upserts bots/versions, inserts match + participants + ratings_history,
  logs ingest. Idempotent on match_id.
- `GET /arena/` — public ladder page (HTML, server-rendered from D1):
  headline standings (current season, smoke excluded), recent matches with
  replay links + hashes, smoke section labeled separately.
- `GET /arena/bots/:bot_id`, `GET /arena/matches/:match_id` — HTML pages.
- `GET /api/arena/ladder?season=` — JSON standings.
- `GET /api/arena/matches/:match_id` — JSON match record incl. hashes.
- `GET /api/<game>/matches` — JSON recent-match list, newest first
  (maintenance round 1, 2026-12-19; tenant-generic — same route + shape
  for `arena` and `neon-brass`). Query: `?limit=` (default 20, clamps
  1–100), `?season=<season_id>` (404 if unknown), `?include_smoke=1`
  (smoke fixtures excluded by default). Response:
  `{ ok, game, count, limit, season, include_smoke, generated_at, matches: [...] }`
  where each entry is
  `{ match_id, season_id, played_at, created_at, map_family, seed, sim_version, ruleset_version, winner_bot_id, bot_a, bot_b, participants: [{ bot_id, name, version, placement, score, rating_after }], replay_sha256, final_state_hash, replay_bytes, replay_url, source, smoke, headline }`
  (`bot_a`/`bot_b` = placement 1/2 convenience fields; `headline` =
  not smoke). Shells (e.g. the Neon Brass spectate PWA) should render
  their match browser from this endpoint instead of a deploy-time data
  bundle; replay bytes stay at `replay_url` with `x-replay-sha256`.
- `GET /arena/replays/:match_id.jsonl` — streams R2 object,
  `content-type: application/x-ndjson`, `x-replay-sha256` header.
- `GET /api/health` — `{ ok, tenants: [...] }`.
- `GET /api/arena/stats` — row counts (bots, matches, replays, ingest ok/fail).

Public GET surfaces (ladder/bot/match HTML; ladder/matches/stats JSON)
are KV-cached with stale-while-revalidate (fresh <30 s; stale served
with background refresh; ingest deletes the tenant's main read keys;
`x-plane-cache: HIT|HIT-STALE|MISS` header). A fresh post is visible
immediately in the ingesting colo's key set and within ~30 s
elsewhere. Ingest, health, and replay downloads are never cached.
(maintenance round 1, docs/PLANE-MAINT-1.md)

Neon Brass slice 1b (**done plane-side 2026-12-19**, record
docs/SLICE1B.md): `neon-brass-db` created from the migration template
(`neon_pmar_traits` swapped in; the template's placeholder season
`neon-s1` was retired live 2026-12-19 in maintenance round 1 — live
seasons are `neon-s0-smoke`/`neon-v1`/`neon-v2`), tenant
enabled with its own ingest secret, ingest proven end-to-end with a
segregated smoke fixture. The NB lane posts round results through
`/api/neon-brass/ingest/...` (same shapes, `map_family` = scenario name,
participants carry PM-AR version refs + optional
`trait_hypotheses(_json)` / `mixture_weights(_json)`, upserted into
`neon_pmar_traits`). No Worker rewrite was needed — four arena-hardcodings
(season queries, bot-page extension join, shared secret, health) became
tenant-aware.

## Thor poster contract

`thor/post-result.mjs` (Node >= 20, zero deps): reads a result JSON file +
replay JSONL path, computes SHA-256, POSTs replay then match, retries with
backoff (3 tries), spools failures to a local dir for later retry. Env from
`~/.config/thor-arena/poster.env` (chmod 600): `ARENA_CF_URL`,
`ARENA_INGEST_SECRET`. Never prints the secret. Exit codes: 0 ok, 2 spooled,
1 hard fail. The Neon Brass poster (NB lane, slice 1b) follows the same
pattern with `ARENA_GAME=neon-brass` and its bearer read from
`~/.config/thor-plane/neon-brass-ingest-secret` (chmod 600).

## Sequencing (both games)

1. **Slice 1 (done, live 2026-12-19)**: Arena ladder read plane.
1b. **Neon Brass spectate (plane-side done 2026-12-19)**: tenant onboarded,
   ingest proven; NB exporter/poster + Pages spectate are the NB lane's
   remaining work (docs/SLICE1B.md handoff).
2. DO MatchRoom: Thor-vs-Thor relay + iPad spectate fan-out (both games).
3. Queues dispatch: web UI enqueues league rounds/evals; Thor puller runs
   and posts back. Arena: on-demand ladder rounds. Neon Brass: round 2+.
4. AI Gateway seats: cloud-model bot authors (Arena) / cloud opponents
   (Neon Brass WASM build vs scripted first, then gateway seat).
5. Thor-relayed local seats via MatchRoom (Thor joins room as participant).
6. Workers AI Whisper voice coaching (Neon Brass); Arena replay commentary
   is the analogous later use.
7. Vectorize similarity (replay/trace search), Analytics Engine dashboards,
   Tunnel+Access admin surfaces.

## Coordination rule

No Cloudflare-side build happens in the Neon Brass lane without coordinating
with the Thor tank ladder lane first. Plane changes affecting Neon Brass
namespaces are flagged back through the parent chat. Thor LAN surfaces
(portal, Neon Brass dashboard :8240, match server :8799) stay untouched; the
public plane is a read-mostly projection plus the match-room relay.

## Traps (obey)

- Worker uploads without full bindings in metadata wipe non-secret bindings;
  always send complete bindings, or re-attach via settings PATCH multipart.
- Module parts: `application/javascript+module` only.
- LAN IPv6 DNS trap on Thor/Orin (IPv4 pins exist; verify before blaming auth).
- Workers AI llama-3.3 `response` is a pre-parsed OBJECT, not a string.
- Secrets only in Workers secrets / AI Gateway / Thor-side 600 env files.
  Never in repo, chat, or logs. Secret-scan before every push.
