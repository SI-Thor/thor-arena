# Thor Plane — maintenance round 1 (2026-12-19)

Three items: retire the empty `neon-s1` season, add a matches-list API,
and measure ingest-path CPU per replay size. All verified live; deficits
and one owned deploy defect are recorded below.

## Deficits first

- **Owned deploy defect (caught + repaired within ~2 minutes):** the
  first deploy of this round sourced `INGEST_SECRET` from a shell glob
  that matched `ingest-secret-neon-brass.txt` first, so the arena
  tenant's secret briefly held the neon-brass value. Auth probes caught
  it (arena+arena 401, arena+neon 422); an immediate redeploy with
  explicit file paths restored both secrets, and the four-way probe
  then read 422/401/422/401 as required. Impact: none observed — the
  Thor arena poster spool was empty before and after (no matches were
  pending in the window), and the poster spools+retries on auth failure
  by design. Lesson: secret files are referenced by exact filename,
  never by glob.
- **Custom domain still not configured** (workers.dev only; unchanged
  this round, no DNS touched).
- **iPad second-device proof still owed** (Casey's device act).
- CPU verdict: see item 3 — the Free-tier question is answered with
  per-size ingest numbers below, not the script-level mix.

## Item 1 — retire `neon-s1` (done)

Proof before deletion (D1 `neon-brass-db`
`32113452-ff0d-4d58-8123-e038b0a81580`, queried via the D1 REST API):

- seasons before: `neon-s0-smoke`, `neon-s1`, `neon-v1`, `neon-v2`
  (stats reported `seasons: 4`).
- matches by season: `neon-s0-smoke` 1, `neon-v1` 32, `neon-v2` 114,
  **`neon-s1` 0**.
- No other table can reference a season except through matches:
  `ratings_history`, `replays`, `match_participants` join via
  `match_id` (0 rows through `neon-s1` matches); `bots`,
  `bot_versions`, `neon_pmar_traits`, `ingest_log` carry no
  `season_id` column.
- `DELETE FROM seasons WHERE season_id='neon-s1'` → `changes: 1`.

Verification after: `/api/neon-brass/stats` seasons **4 → 3**,
matches unchanged (147 = 146 headline + 1 smoke); `/neon-brass/`
renders 200 with `neon-v2` present and no `neon-s1`; arena stats
untouched (253 matches, 2 seasons). The migration template still seeds
`neon-s1` for fresh DBs (placeholder headline season; the NB lane
superseded it with `neon-v1`/`neon-v2`) — noted in PLANE-CONTRACT.md.

## Item 2 — `GET /api/<game>/matches` (done, deployed)

Tenant-generic recent-match list, newest first
(`played_at DESC, created_at DESC, match_id DESC`):

- `?limit=` default 20, clamps 1–100 (non-numeric → 20).
- `?season=<season_id>` filter; unknown season → 404 (same convention
  as the ladder API).
- Smoke fixtures excluded unless `?include_smoke=1`.
- Envelope `{ ok, game, count, limit, season, include_smoke,
  generated_at, matches }`; each entry carries `match_id, season_id,
  played_at, created_at, map_family, seed, sim_version,
  ruleset_version, winner_bot_id, bot_a, bot_b, participants[]
  (bot_id, name, version, placement, score, rating_after),
  replay_sha256, final_state_hash, replay_bytes, replay_url, source,
  smoke, headline`. Participants for the page load in one `IN (...)`
  query. Full contract text in docs/PLANE-CONTRACT.md — the Neon Brass
  spectate shell can now drop its deploy-time bundle and render its
  match browser from this endpoint.

Local proof: smoke suite **28/28** (new assertions m1–m4: default
smoke exclusion, newest-first ordering across two ingested fixtures,
entry shape incl. `bot_a`/`bot_b`/`headline`/`replay_bytes`, limit
clamp, season filter + 404, neon tenant parity, POST → 405).

Live evidence (fetched after deploy):

- `GET /api/arena/matches?limit=3` → round-2 matches newest-first
  (`m_fb841906386e` bridge, `m_ee8f7df7889a` city, `m_b11870b56c44`
  nature; qwen-flanker vs coder-lancer, `headline: true`).
- `?season=arena-s1&limit=2` → 2; `?season=nope` → 404;
  `?limit=500` → `limit: 100, count: 100`.
- `GET /api/neon-brass/matches?limit=3` → `neon-v2` matches
  (`league-20261219-b-ab2-cap-gemma__…__s3/s2/s1`, map
  `district_two`); `?season=neon-v1` → v1 playtests;
  `?include_smoke=1&limit=100` → 100 entries incl. exactly 1 smoke.
- Standings unchanged by the deploy: arena ladder **11/11 exact vs
  Thor db.json** (mcode-bastion 1819, 42W/45M … hunter 817); neon
  ladder 7 bots (scripted-hard 1913 top), matching the NB lane's
  verified state. Arena stats 253 matches before and after.
- Per-tenant secret isolation re-proven post-deploy (see defect note):
  arena+arena 422, arena+neon 401, neon+neon 422, neon+arena 401 on
  hash-probe posts.

Example entry (live, truncated):

```json
{
  "match_id": "m_fb841906386e",
  "season_id": "arena-s1",
  "played_at": "2026-12-20T00:52:12.732Z",
  "map_family": "bridge",
  "winner_bot_id": "arena:qwen-flanker",
  "bot_a": "arena:qwen-flanker",
  "bot_b": "arena:coder-lancer",
  "replay_sha256": "33f73ed7d98c1e349fe10cc0c33bb4bb06efab91b8c5ccc9ef2cc8d6be273a3c",
  "replay_bytes": 71152,
  "replay_url": "/arena/replays/m_fb841906386e.jsonl",
  "headline": true
}
```

## Item 3 — ingest-path CPU per replay size

Real replay sizes (D1 `replays.bytes`, 2026-12-20): arena p50 134 KB,
p90 388 KB, p99 2.0 MB, max 2.2 MB (253 replays); neon-brass p50
25 KB, p90 54 KB, max 81 KB (147 replays). The NB lane's script-level
measurement (p50 1.96 ms, p99 15.76 ms, 941 requests, 0 errors) mixes
page renders with ingest; this item isolates the ingest path.

Method: controlled bursts against the neon-brass smoke season
(tenant-generic handler; size is the variable) — 30 replay+match pairs
at each of ~10 KB / 100 KB / 500 KB / 2 MB. The first run against
`thor-plane` was contaminated by concurrent read traffic (~120
req/min from live shells), so the measurement was repeated against a
temporary twin script (`thor-plane-cpuprobe`, identical code +
bindings, deleted afterwards) for clean `scriptName` isolation in
Workers analytics (GraphQL `workersInvocationsAdaptive`, cpuTime
quantiles). All 480 probe requests returned 200. Probe rows
(`cpu-probe-*`, `cpu2-probe-*`) were deleted from D1 + R2 after
measurement; stats verified back to baseline exactly (neon: 147
matches, ingest_ok 489 / ingest_fail 181).

### Ingest path (isolated, 60 requests per size = 30 replay + 30 match posts)

| Replay size | p50 | p90 | p99 | errors |
|---|---|---|---|---|
| ~10 KB | 3.88 ms | 6.75 ms | 10.21 ms | 0 |
| ~100 KB | 3.56 ms | 7.32 ms | 10.35 ms | 0 |
| ~500 KB | 3.52 ms | 6.34 ms | 11.25 ms | 0 |
| ~2 MB | 4.85 ms | 9.36 ms | 13.86 ms | 0 |

Reading: baseline handler CPU is ~3.5–3.9 ms at p50 regardless of
size up to 500 KB (JSON parse + D1 batch + SHA-256 of small bodies);
2 MB adds ~1.3 ms at p50 (digest + body handling). The p99 tail
(10–14 ms) exists at *every* size — it is platform variance (isolate
cold starts, D1 latency spread), not handler work that scales with
replay size. Realistic sizes sit well inside this envelope: arena
p50 134 KB / p99 2.0 MB, neon max 81 KB.

### Page GETs (the script-level tail driver)

| Window | requests | p50 | p90 | p99 | p999 |
|---|---|---|---|---|---|
| Before cache | 176 | 5.32 ms | 23.62 ms | 32.76 ms | 35.57 ms |
| After KV read cache | 442 | 0.79 ms | 3.25 ms | 25.96 ms | 34.65 ms |

Page renders (standings fold + HTML build) were the tail the NB lane's
script-level p99 15.76 ms was measuring. The trim shipped this round:
public GET surfaces (ladder/bot/match pages; ladder/matches/stats
JSON) are KV-cached (`THOR_PLANE_KV`, stale-while-revalidate: fresh
<30 s, stale served + background refresh, 300 s KV expiry), with
ingest deleting the tenant's main read keys. Repeat reads dropped
p50 −85% / p90 −86%; the residual p99 is first-read-after-ingest
renders, which no reader waits on twice. Per-colo Cache API was tried
first and measured near-useless from a colo-rotating client (HIT only
when the colo repeated) — KV is cross-colo. Smoke suite 29/29
(includes cache HIT + ingest-invalidation assertions). Live:
`x-plane-cache: HIT` across IAD/EWR/MIA/ATL; standings unchanged.

### Verdict

- **Ingest fits.** p50 ≤ 4.9 ms even at 2 MB; the p99 tail is
  size-independent platform variance. No ingest trim is warranted —
  the remaining CPU is SHA-256 verification (contractual) + a D1
  batch that is already minimal.
- **The Free 10 ms cap is not binding on this account in practice.**
  Across ~3,000 requests in the measurement window (script p999
  47 ms), CPU errors were **zero**. On a hard Free cap, p99 > 10 ms
  would produce ~1% 1102 terminations; observed 0/~3,000 is
  inconsistent with Free enforcement and consistent with Workers
  Paid. The plan itself is not readable through the OAuth scope
  (subscriptions endpoint returns 10000) — **confirm Workers Paid in
  the dashboard**; if it somehow shows Free, the risk profile is:
  ingest tail requests may 1102 (poster spools + retries → latency,
  not loss), page first-reads may error under load — Paid ($5/mo) is
  then the recommendation, with the numbers above as the case.
- At current volume, Paid CPU-ms billing is negligible against the
  $5 base; the read cache also cuts D1 read volume on public traffic.

## Commits

- `f04cbd9` — matches list API + smoke tests (28/28) + contract.
- KV read-cache trim + SWR + smoke (29/29) + this record — see git log.

## Verification summary

- Fresh-clone syntax + no-secret check on the pushed tree.
- Live: health, both ladders, matches list (both tenants, filters),
  season retirement stats, four-way secret isolation.
