# Thor Plane slice 1 — go-live record (2026-12-19/20)

Process record for the first live deploy of the Cloudflare plane.
Architecture: `docs/CLOUDFLARE.md`. Contract: `docs/PLANE-CONTRACT.md`.

## Auth restoration

All Cloudflare routes were verified dead 2026-12-19 ~12:05 AKST
(winnings OAuth refresh `invalid_grant`, Thor wrangler unauthenticated,
stored surrogate credential 401, Orin/ProArt unreachable). Casey signed
in himself (Google, browser takeover) 16:33 AKST; the Wrangler consent
was approved once and the code exchanged the same minute. Fresh OAuth
pair at `~/workspace/winnings/.oauth-tokens.json` (600, auto-refresh
via `cf_oauth.py`). Scopes verified live before provisioning: accounts,
workers/scripts (406), d1 list (48), r2 buckets (20 — R2 enabled),
kv namespaces (20). Account `049ff5e84ecf636b53b162cbb580aae6`.
Account workers.dev subdomain: `casey-digennaro`.

## Provisioned (2026-12-20 ~01:33 UTC)

| Resource | Name | Id |
| --- | --- | --- |
| D1 | `thor-arena-db` | `2ba377d0-dc02-4882-a207-c6e6b9b5c40b` |
| R2 bucket | `si-thor-plane` | (name is the id) |
| KV namespace | `THOR_PLANE_KV` | `17973d548fa448999be3909226307988` |
| Worker | `thor-plane` | https://thor-plane.casey-digennaro.workers.dev |
| Secret | `INGEST_SECRET` | Workers secret binding (value never in repo/chat/logs) |

`provision.mjs --live --write-config` created D1/R2/KV and applied
`migrations/0001_init.sql` (15 statements). `deploy.mjs --live
--with-secret` uploaded the Worker (42,496 bytes, complete bindings,
module part `application/javascript+module`) and enabled the
workers.dev subdomain. `wrangler.toml` placeholders patched with the
ids above and committed.

First `/api/health` curl returned Cloudflare error 1042 (subdomain
propagation race seconds after deploy); retry seconds later returned
200 with `arena_db: "ok"`. No code change needed.

## Thor poster install (2026-12-20 ~01:42–01:56 UTC)

- `thor/` copied to `~/thor-arena-poster/` on the Thor (tar over SSH).
- `~/.config/thor-arena/poster.env` written (600): `ARENA_CF_URL`,
  `ARENA_INGEST_SECRET`, `ARENA_GAME=arena`.
- Thor-side proofs: `test-poster.mjs` 24/24; dry-run shapes correct.
- Live smoke POST: `arena-smoke-0001` posted exit 0; public record and
  replay verified — replay sha256
  `7bd8487261d64ce16e4143a570c5dbcedd4410c1772454d46bf613c7a07e462e`
  matches the fixture; smoke season segregated from headline standings.
- Exporter patch landed with this record: `sim_version` now reads the
  replay header `sim` stamp per match (`thor-arena-sim 1.0.0` for
  stamped replays); the 27 pre-stamp legacy replays keep the flagged
  `thor-arena-base-unknown` label instead of inheriting a newer sim.
  `test-exporter.mjs` updated to assert the new behavior; 22/22 checks
  pass against the full 252-match real dataset (driver E2E: 252/252
  stored, replays byte-identical, second run posts nothing).
- Backlog sync: export dry-run first (Glicko `recomputed-exact`, zero
  rating mismatches; sim stamps 225 stamped / 27 fallback), then real
  sync posted all 252 matches (~11 min, ~22 matches/min). The SSH
  client disconnected mid-sync (broken pipe at 210/252); the sync
  process survived on the Thor and completed — ingest idempotency
  made the interruption a non-event.
- systemd user units installed and enabled: `thor-arena-export.path`
  (watches `db.json`), `thor-arena-export.timer` (10 min fallback),
  `thor-arena-poster-flush.timer` (5 min spool retry). First timer
  fires: both services `Result=success`, exit 0.

## Verification (all fetched live, 2026-12-20 ~01:56 UTC)

- `GET /api/health` → 200, `arena_db: "ok"`, tenants listed.
- `GET /arena/` → 200, ladder page renders.
- `GET /api/arena/stats` → bots 13 (11 arena + 2 smoke), matches 253,
  headline 252, smoke 1, replays 253, ingest_ok 506, ingest_fail 3
  (the 3 fails are the operator's own wrong-secret probes).
- **Standings cross-check**: public `/api/arena/ladder` vs Thor
  `db.json` — 11/11 bots exact on rating, wins, and match count
  (mcode-bastion 1819 top). Zero mismatches.
- Bot page `/arena/bots/arena:mcode-bastion` → 200 (24,352 B, shows 1819).
- Match page `/arena/matches/m_29b5755f6601` → 200 with
  `replay_sha256` + `final_state_hash`.
- Replay `GET /arena/replays/m_29b5755f6601.jsonl` sha256
  `3f619a5b…77c66` — byte-identical to the Thor file.
- Legacy replay `m_bffd45c40dff` correctly labeled
  `sim_version: thor-arena-base-unknown`.
- Wrong-secret ingest → 401 (pre- and post-backfill); no-secret → 401.
- Dedup: full sync re-run posted 0 (252 already posted), stats unchanged.
- Neon Brass tenant: `/api/neon-brass/ladder` → 501
  `tenant_not_onboarded` with the slice-1b pointer (no fake data).

## Ingest CPU measurement (the Free-tier question)

Workers analytics (`workersInvocationsAdaptive`, script `thor-plane`):

- Backlog-sync window 01:44–01:57 UTC (457 requests, ingest-dominated):
  cpuTime p50 **2.67 ms**, p90 **3.93 ms**, p99 **6.56 ms**, errors 0.
- Whole first 2 h (529 requests): p50 2.70 ms, p90 4.29 ms, p99 7.05 ms.

Workers Free caps CPU at 10 ms per invocation. Measured p99 (6.6 ms
ingest window) fits with headroom; slice 1 runs at **$0/mo** on Free
at current replay sizes. Tail risk: quantiles don't show the max;
unusually large replays or D1 contention could push individual
invocations over 10 ms, which on Free fails that request (poster
spools and retries; a repeat failure would surface in ingest_log).
Paid ($5/mo, 30 s CPU) remains the escape hatch if the tail grows.

## Deficits / open items

- Custom domain not configured (workers.dev URL only, by design this
  round; propose separately — no DNS/route mutation was done).
- Neon Brass slice 1b not started: needs `neon-brass-db` (migration
  template with `neon_pmar_traits`), `NEON_DB` binding, tenant enable
  flip, NB exporter + poster env. The Worker needs no rewrite.
- Per-tenant vs shared ingest secret for slice 1b: still open
  (CLOUDFLARE.md open question #2); decide at 1b.
- iPad second-device open of the public pages still owed (Casey's
  device act); LAN dashboard proof remains separate.
- Free-tier CPU tail (above) — monitor `ingest_log` fail counts.

## Post-go-live fixes (2026-12-20 ~01:58 UTC)

- `compatibility_date` pinned 2026-12-01 → **2026-10-26**: the Thor's
  local workerd binary rejects newer dates, so `wrangler dev --local`
  smoke could not run on the Thor. Worker uses no post-2026-10
  features; live redeploy verified (health/ladder/401 unchanged).
- `deploy.mjs`: scripts PUT rejects name-only `secret_text` bindings
  (HTTP 400, error 10021) — every `--live` deploy now sends the secret
  text from env (idempotent). Name-only preservation works only on
  the settings PATCH.
- `test/smoke.mjs`: dropped `-y` from `d1 migrations apply`
  (wrangler 4.152 rejects it; `CI=true` already set). Thor local
  smoke after fixes: **17/17 PASS** (migrations + dev + ingest +
  dedup + 401/409 paths against miniflare).

## URLs

- Ladder: https://thor-plane.casey-digennaro.workers.dev/arena/
- Health: https://thor-plane.casey-digennaro.workers.dev/api/health
- Ladder JSON: https://thor-plane.casey-digennaro.workers.dev/api/arena/ladder
- LAN (unchanged): http://thor.local/arena/ · http://192.168.0.78:8250/
