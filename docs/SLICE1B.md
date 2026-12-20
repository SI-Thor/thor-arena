# Slice 1b — Neon Brass spectate, plane-side (2026-12-19)

Casey directed slice 1b 2026-12-19 20:06 AKST (Neon Brass lane) + "Keep
going" (tank ladder lane). Scope split: this lane made the plane ready and
proved the ingest path end-to-end; the Neon Brass lane owns its exporter,
poster, and Pages WASM shell. **Plane-side is live.**

Public Neon Brass ladder: https://thor-plane.casey-digennaro.workers.dev/neon-brass/

## What was provisioned & deployed

- D1 `neon-brass-db` (`32113452-ff0d-4d58-8123-e038b0a81580`) from
  `cloudflare/migrations-neon/0001_init.sql`: the shared core tables with
  the tenant extension swapped — `neon_pmar_traits(bot_id, version,
  trait_hypotheses_json, mixture_weights_json, updated_at)` instead of
  `arena_bot_meta`. 15 statements applied; seeds `neon-s0-smoke` +
  `neon-s1` (game `neon-brass`).
- Worker `thor-plane` redeployed with complete bindings: `ARENA_DB`,
  `NEON_DB`, `REPLAYS` (R2 `si-thor-plane`, prefix `neon-brass/replays/`),
  `THOR_PLANE_KV`, both `secret_text`s, `ENVIRONMENT`.
- Tenant `neon-brass` flipped `enabled: true` in `cloudflare/src/index.js`.

## Secret model decision: per-tenant ingest secrets

The open question from slice 1 (per-tenant vs shared ingest secret) is
decided: **per-tenant**, the proper route.

- Arena keeps binding `INGEST_SECRET` (unchanged — its Thor poster/env
  needed no edit).
- Neon Brass gets `INGEST_SECRET_NEON_BRASS`, generated on the VM
  (32 random bytes), set via the Workers secrets API + deploy metadata.
- Why: each tenant's poster holds only its own secret, so one tenant's
  leak or rotation cannot write or break the other's ladder; ingest auth
  checks the tenant's own binding (`tenant.secretBinding`).
- Handoff: the Neon Brass secret is on the Thor at
  `~/.config/thor-plane/neon-brass-ingest-secret` (chmod 600, 64 bytes,
  sha256 verified against the VM operator copy at
  `~/workspace/thor-plane-golive-secret/ingest-secret-neon-brass.txt`).
  The value appears in no repo, log, or chat.

## Code changes the onboarding actually needed

"No Worker rewrite" held, but four arena-hardcodings had to become
tenant-aware (all caught by the extended local smoke test, 24/24):

1. `headlineSeason`/`smokeSeason` queried `game='arena'` — parametrized
   by tenant (fallbacks `<game>-s1` / `<game>-s0-smoke`).
2. Bot page LEFT-JOINed `arena_bot_meta` — Neon Brass pages now join
   `neon_pmar_traits` and render PM-AR trait hypotheses / mixture weights
   (the arena table does not exist in the neon DB; the join would 500).
3. Ingest auth checked one shared secret — now per-tenant bindings.
4. Match ingest gained the neon extension upsert: participants may carry
   `trait_hypotheses_json`/`mixture_weights_json` (JSON strings) or
   `trait_hypotheses`/`mixture_weights` (objects, stringified).
5. Health now checks every enabled tenant's DB and reports per-tenant
   `db` + `ingest_secret_configured` (plus `arena_db`/`neon_db` fields).

Tooling: `provision.mjs` provisions both tenants (per-tenant migrations +
secrets, NEON_DB placeholder patching); `deploy.mjs` sends complete
bindings incl. `NEON_DB` and both secret texts; `cf-lib.mjs` parses D1
ids per binding.

## Defects found & fixed during 1b (owned)

- **R2 ensure pagination**: the bucket list missed `si-thor-plane` (past
  the first page), create 409/10004 — now treated as existence proof.
- **Placeholder patcher crossed block boundaries**: patching `ARENA_DB`
  (already filled) scanned forward and stamped the arena id into the
  `NEON_DB` block. Caught in the commit diff **before deploy** — no live
  Worker ever carried the wrong binding. Patcher + parser now use
  block-scoped (tempered) regex spans; `wrangler.toml` NEON_DB id is
  `32113452-…` (dry-run metadata verified before the live deploy).

## Verification (fetched live, 12/12)

- `GET /api/health`: `ok`, neon-brass `enabled: true`, `db: "ok"`,
  `neon_db: "ok"`, both secrets configured.
- `GET /neon-brass/`: 200, graceful empty state ("No matches yet");
  `GET /api/neon-brass/ladder`: season `neon-s1`, 0 standings.
- Smoke fixture `neon-smoke-0001` (smoke season, segregated): replay +
  match ingest 200; replay sha256 `be87fc2d…` byte-identical on download
  with matching `x-replay-sha256` header; match page shows both hashes;
  re-post = dedup no-op; headline standings still empty afterwards;
  stats bots=2 matches=1 (headline 0) replays=1.
- PM-AR traits: bot page renders them; D1 rows verified directly
  (`neon_pmar_traits`: smoke-alpha/beta @ pmar-fixture-1, both input
  forms — object and JSON-string — normalized).
- Secret isolation: wrong secret → 401; **arena secret on neon ingest →
  401**; neon secret on arena ingest → 401; arena wrong secret → 401.
- Arena regression: `/arena/` 200; public standings **11/11 exact** vs
  Thor `db.json` (rating, wins, matches; mcode-bastion 1819); known
  replay `m_29b5755f6601` still byte-identical (146001 bytes, sha256
  `3f619a5b…`); arena stats intact (253 matches / 253 replays).
- Local proof before deploy: `npm test` 24/24 (was 17/17) — evidence
  `docs/evidence/worker-local-test-summary.json`.

Commits: `18b9c9b` (code+migrations+tooling+tests), `d6f08cb`
(provisioned ids + R2 fix), `48ba1cf` (NEON_DB id patch fix). Thor
booking: agent-inbox `schedule/thor.md` (05:20Z slot, DONE 05:25Z).

## Exact next steps for the Neon Brass lane

1. **Exporter** (yours): emit PLANE-CONTRACT shapes from the league store —
   `POST /api/neon-brass/ingest/replay/:match_id` (raw replay bytes +
   `x-replay-sha256`), then `POST /api/neon-brass/ingest/match` with
   `{ match_id, season_id, played_at, map_family (= scenario name), seed,
   sim_version, ruleset_version, winner_bot_id, final_state_hash,
   replay_sha256, source, smoke, participants: [{ bot_id ("neon:…"),
   name, version (= PM-AR ref), author_seat, author_model, placement,
   score, rating_before, rating_after, rd_after, vol_after,
   trait_hypotheses(_json)?, mixture_weights(_json)? }] }`.
   Ingest is idempotent on `match_id` (same hashes → dedup 200; different
   → 409). Unknown `season_id` → 409: post into `neon-s1`, or insert your
   own season row first (later `started_at` wins headline). Smoke
   fixtures: use season `neon-s0-smoke` and/or `source: "smoke-fixture"`
   — the Worker forces `smoke=1` for both, so fixtures can never pollute
   headline standings.
2. **Poster** (yours): env `ARENA_GAME=neon-brass`, base URL
   `https://thor-plane.casey-digennaro.workers.dev`, bearer secret read
   from `~/.config/thor-plane/neon-brass-ingest-secret` (600, already on
   the Thor). Own spool dir + flush timer, same export-and-post pattern
   as the arena poster (`thor/` in this repo is the reference).
3. **PM-AR trait sync**: D1 `neon_pmar_traits` is authoritative
   cross-device; the Thor syncs deltas against it. Trait state rides
   match ingest (participant fields above) — no separate endpoint yet;
   propose one via the tank ladder lane if bulk sync needs it.
4. **Pages WASM shell** (yours): per-game Pages project with COOP/COEP
   headers for Godot threaded WASM; Pages' 25 MiB/file cap forces WASM
   assets via R2 (`neon-brass/` prefixes in `si-thor-plane` — coordinate
   prefix use with the tank ladder lane before writing non-replay keys).
5. **Verification you inherit**: every posted match publishes
   `replay_sha256` + `final_state_hash`; re-simulation checks both.

## Deficits / open

- Headline Neon Brass ladder is empty until the NB exporter posts real
  rounds (by design — plane-side scope ends at proven ingest).
- Custom domain still not configured (workers.dev only; shared later
  decision, no DNS touched).
- iPad second-device open of `/neon-brass/` still owed (Casey's device
  act; page is the same shell as the verified arena pages).
- Slice 2+ (DO MatchRoom relay/spectate, Queues, AI Gateway seats)
  unchanged from docs/CLOUDFLARE.md sequencing.
