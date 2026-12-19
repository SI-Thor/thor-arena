# Thor Plane — shared Cloudflare architecture (Arena + Neon Brass)

Status: design of record, 2026-12-19. Binding shapes live in `../CONTRACT.md`; this document carries the rationale, the service map, the cost arithmetic, and the process record. Casey directed deep Cloudflare integration on 2026-12-19 ("Think about integrating deeply with cloudflare and all its abilities too"). All Cloudflare pricing and limit figures below were checked against Cloudflare's developer docs on 2026-12-19; every such figure carries its source URL inline, and anything not verified against an official page in that pass is marked UNVERIFIED. Prices change; re-check before committing money.

## 1. Purpose and the split

Two games need the same always-on public surface, and neither should build it twice:

- **`arena`** — the Thor Arena tank ladder: deterministic Node tank-bot simulator on the Thor, controller API (hello/tick/draft), house bots, Glicko-2 ladder, smoke-tested uploads.
- **`neon-brass`** — the Neon Brass fleet league: Godot RTS where LLMs play through tool calls, deterministic lockstep (only orders cross the network), headless league on the Thor's local models, and an iPad client as the public face.

The split is one sentence: **the Thor is the compute engine; Cloudflare is the always-on coordination and public plane.**

The Thor does everything that needs the big machinery: simulation, league rounds, Glicko-2 rating computation, local-model seats (Coder LLM :8001, Ollama models, ZCode, MiniMax Code), bot authoring, replay production. The Thor is a home machine on a home pipe; it sleeps, reboots, and shares bandwidth with a household. It must never be the public door.

Cloudflare does everything that must be up when the Thor is not: publishing standings and match records, storing and serving replays, relaying live match orders to spectators, dispatching jobs to the Thor when it wakes, brokering cloud-model seats with keys that never touch a client device, and hosting the Neon Brass iPad front door. The plane is a read-mostly projection of Thor-computed truth, plus the match-room relay. It computes no ratings and runs no simulation; where it must verify, it verifies hashes, not game logic.

Why one plane for two games: the hard parts — ingest authentication, replay hash verification, idempotent match posting, standings publication, replay serving, job dispatch, model-seat brokering — are identical in both games. Building them once, with tenant separation where separation matters (rating state, season resets, embedding spaces) and sharing where it does not (code, queue, bucket, gateway), is the whole design. Section 3 records each sharing decision and the rejected alternative.

What the plane is not: it is not a replacement for the Thor's LAN surfaces. The Thor portal (thor.local), the Neon Brass LAN dashboard (:8240), and the Neon Brass match server (:8799) stay exactly as they are. The public plane is a separate projection; nothing on the LAN depends on it, and it depends on nothing on the LAN except the Thor's outbound posts and pulls (section 5).

## 2. Ability map

One row per Cloudflare service: what it does for each game, why this service, what it replaces, and the free-tier shape (detail and sources in section 8).

| Service | Arena (tank ladder) | Neon Brass (league + iPad) | Why this service / what it replaces | Free-tier shape |
|---|---|---|---|---|
| Workers | `thor-plane` Worker: ingest API, ladder/bot/match pages, replay streaming, JSON APIs | Same Worker, `/neon-brass/...` tenant routes: standings API, match creation, profile reads | One deployable edge runtime for API + server-rendered pages; replaces a VPS + web framework + TLS + scaling story | 100k req/day, 10 ms CPU/invocation (the binding constraint; see §8) |
| Pages | Not needed slice 1 (Worker serves pages); later if a richer front door is wanted | iPad front door: spectate PWA, then Godot WASM game build; COOP/COEP headers for threaded WASM | Static hosting with per-project `_headers`; replaces hand-rolled static serving; static requests unmetered | 500 builds/mo, 1 concurrent, 20,000 files/site, 25 MiB/file |
| Durable Objects | `MatchRoom` per live match: order relay + spectate fan-out (slice 2) | Same class, `neon-brass:<match_id>`: lockstep order relay, iPad spectate, Thor joins as participant for local seats | Single-threaded per-match coordination with WebSocket hibernation; replaces a stateful relay server the Thor would have to host and expose | 100k req/day, 13,000 GB-s/day, SQLite-backed only |
| D1 | `thor-arena-db`: seasons, bots, matches, ratings history, replays index, ingest log | `neon-brass-db`: same core tables + PM-AR trait/mixture extension; cross-device bot identity source of truth | Serverless SQLite bound directly to the Worker; replaces a hosted Postgres/MySQL and its connection management | 5M rows read/day, 100k rows written/day, 5 GB total, 500 MB/DB |
| R2 | `arena/replays/<match_id>.jsonl` | `neon-brass/replays/`, `neon-brass/traces/`, `neon-brass/highlights/` | Object storage with zero egress fees; replaces S3-style storage where replay downloads would bill per GB | 10 GB-month, 1M Class A, 10M Class B per month, egress free |
| KV | `THOR_PLANE_KV`, keys `arena:<season>:...`: rulesets, config, flags | Same namespace, `neon-brass:...` keys: config, feature flags, cached profile reads | Read-heavy global config store; replaces config files baked into deploys | 100k reads/day, 1k writes/day, 1 GB |
| Queues | `thor-jobs`: on-demand ladder rounds and evals enqueued from the web, pulled by the Thor | Same queue: league rounds, evals, training runs enqueued from the web UI | Store-and-forward dispatch so the Thor pulls work outbound-only; replaces inbound webhooks to a home machine | 10k operations/day (~3.3k messages), 24 h retention |
| AI Gateway | Cloud-model bot authors (slice 4); per-bot cost tags `{game, bot_id, seat}` | Cloud opponents for the WASM build; keys server-side only | One metering/logging/rate-limit layer in front of every provider; replaces per-provider key sprawl in clients | Core features free on all plans; provider inference at list price (BYOK) or +5% Unified Billing credits |
| Workers AI | Replay commentary (later slice); small hosted opponents when the Thor sleeps | Whisper voice orders/coaching (slice 6); always-available small opponents | Hosted inference callable from the Worker with no key management; replaces running Whisper/small models on the Thor for public traffic | 10,000 Neurons/day free on both plans; Whisper 46.63 Neurons/audio-minute (large-v3-turbo) |
| Vectorize | `arena-replays` index: replay similarity search (slice 7) | `neon-brass-traces` index: trace similarity (slice 7) | Managed vector store beside D1/R2; replaces self-hosting pgvector/Qdrant for a side feature | 30M queried + 5M stored dimensions/mo listed; availability on Free contradicted in docs (see §8) |
| Analytics Engine | `thor_plane_events` dataset, `game=arena` blob: ingest rates, page views, match volume | Same dataset, `game=neon-brass`: spectate counts, seat usage | Append-only event store with SQL reads, no client JS; replaces a third-party analytics pipeline | 100k data points/day, 10k read queries/day (Free) |
| Tunnel + Access | Private admin surfaces (later slice); Thor stays outbound-only | Same: admin only; LAN dashboard stays LAN | Outbound-only connector + identity gate; replaces port-forwarding or a VPN for admin reach | Zero Trust Free covers up to 50 users — UNVERIFIED against an official page in this pass (§8) |
| Turnstile | Not used: bot uploads keep their smoke-test gate | Required on public match creation (human matches) | Bot/abuse check without CAPTCHA friction; replaces hand-rolled rate-limit-only abuse handling | Free: unlimited challenges, 20 widgets, 10 hostnames/widget |

Two services are deliberately absent. Hyperdrive (database connection pooling) has no role: D1 is a binding, not a connection. Workers for Platforms ($25/mo multi-tenant script hosting) is the wrong tenant model: our tenants are two first-party games, not customer scripts.

## 3. Tenant model decisions

Decisions are from `CONTRACT.md` (binding). Each entry gives the decision, the justification, and the rejected alternative.

### 3.1 One Worker, tenant routing by path

**Decision.** One Worker, `thor-plane`. Tenant routing by path prefix: `/arena/...`, `/neon-brass/...`, APIs under `/api/<game>/...`. A tenant registry in code maps game → { D1 binding, R2 prefix, display name }. Ingest auth, hash verification, idempotency, and page-shell code are shared.

**Why.** The ingest path is where correctness lives: bearer auth with constant-time compare, SHA-256 verification of replay bytes, 409/422 semantics, dedup. Two copies of that logic would drift, and drift in verification code is how a plane ends up publishing standings one game verified and the other merely asserted. One Worker also means one deploy, one set of bindings to keep intact (section 10), and one place where the tenant boundary is enforced.

**Rejected.** Per-game Workers. Cleaner isolation on paper; in practice it doubles the deploy surface and guarantees the shared logic forks. Service bindings would soften the cost argument but not the drift argument. Revisit only if one game's traffic or CPU profile starts hurting the other measurably — Workers bill per request, so the coupling is operational, not financial.

### 3.2 Per-game D1 databases, shared schema conventions

**Decision.** Two databases: `thor-arena-db`, `neon-brass-db`. Same core tables and column conventions (section 4); game-specific extension tables per game.

**Why.** Season resets and migrations in one game must never endanger the other game's records. Rating state is separate by design — an Arena rating and a Neon Brass rating are incommensurable numbers and must never share a table where a careless query could mix them. D1's per-database limits (500 MB on Free, 10 GB on Paid; §8) then scale per tenant instead of being shared. D1 is explicitly designed for horizontal scale-out across many small per-tenant databases, so this matches the product's grain.

**Rejected.** One database with a `game` discriminator column. Fewer bindings, simpler cross-game queries — and every migration, season reset, and `DELETE` becomes a two-game blast radius. The cross-game queries we actually want (plane-wide stats) are served by Analytics Engine and the `/api/health` + stats endpoints, not by joining rating tables.

### 3.3 One R2 bucket, tenant prefixes, Worker-mediated reads

**Decision.** One bucket, `si-thor-plane`. Prefixes: `arena/replays/`, `neon-brass/replays/`, `neon-brass/traces/`, `neon-brass/highlights/`. Public reads go through the Worker (`GET /arena/replays/:match_id.jsonl` streams the object with an `x-replay-sha256` header); the bucket is never public.

**Why.** R2 free-tier allowances are account-level (10 GB-month, 1M Class A, 10M Class B; §8), so per-game buckets buy nothing financially. Worker-mediated reads enforce the tenant boundary in code per prefix, attach the hash header, and keep one audit point for replay downloads. Egress is free either way, so mediation costs no bandwidth money — it costs Worker requests, which section 8 shows are ample.

**Rejected.** Per-game buckets (no allowance benefit, more bindings to keep intact) and public bucket / r2.dev serving (tenant boundary becomes a URL-guessing exercise; no hash header; no place to label smoke replays).

### 3.4 One queue, one envelope

**Decision.** One queue, `thor-jobs`, shared envelope `{ game, job_type, job_id, idempotency_key, payload, enqueued_at }`. One Thor puller service serves both games and routes by `game`.

**Why.** The Thor is one machine with one work loop; two queues would mean two pullers arbitrating for the same GPU and CPU. One queue makes job ordering and backpressure a single visible thing. The envelope's `idempotency_key` matters because queue delivery is at-least-once: a redelivered "run round 7" must not run twice.

**Rejected (for now).** Per-game queues. Split only if contention is measured — e.g., Arena eval bursts starving Neon Brass rounds. The envelope already carries `game`, so splitting later is a routing change, not a redesign. Note the free-tier retention trap: 24 hours non-configurable on Free vs up to 14 days on Paid (§8). A Thor offline longer than a day loses queued jobs on Free; that alone argues for Paid once slice 3 is live.

### 3.5 One KV namespace, prefixed keys

**Decision.** One namespace, `THOR_PLANE_KV`, keys prefixed `<game>:<season>:...` for rulesets, config, and flags.

**Why.** KV's free allowances are account-level and its write ceiling (1,000 writes/day on Free; §8) is the scarce resource; ruleset/config writes are rare in both games, so sharing costs nothing. Prefixes keep the tenant boundary greppable.

**Rejected.** Per-game namespaces (no benefit; namespace count is not scarce but neither is it useful to spend) and putting config in D1 (works, but KV reads are the cheaper, cache-friendlier path for read-mostly config; D1 rows-read metering punishes chatty config lookups).

### 3.6 One AI Gateway, cost tags on every request

**Decision.** One gateway, `thor-plane`. Every request carries metadata tags `{ game, bot_id, seat }`. Provider keys live only in the gateway (BYOK stored keys or Unified Billing credits) and Workers secrets — never in clients, never on the Thor's public surface, never in the iPad build.

**Why.** Cloud seats are the one place the plane spends real per-unit money (provider tokens). Per-game, per-bot, per-seat tags are what make that spend attributable and cappable: "showcase matches only" is enforceable only if the meter can tell a showcase seat from a league seat. One gateway also gives one rate-limit and caching policy surface.

**Rejected.** Per-game gateways (splits the cost picture Casey actually wants to see whole) and direct provider calls from the Worker with keys in secrets (loses gateway analytics/caching/rate limiting and re-creates key sprawl the first time a second provider is added). BYOK vs Unified Billing: BYOK has no Cloudflare fee; Unified Billing adds 5% on credit purchases (§8). Default to BYOK with keys Casey already pays for; Unified Billing only if a provider lacks a usable key path. This follows the standing rule: exhaust the already-paid-for route before spending new money.

### 3.7 Durable Objects: one class, namespaced instances

**Decision.** One class, `MatchRoom`; instance id `<game>:<match_id>`. The room relays lockstep orders in order and fans state out to spectators over WebSockets. Designed now, built in slice 2.

**Why.** Both games are order-relay problems with the same shape: participants submit orders per tick/decision, the room sequences them, spectators subscribe. Neon Brass lockstep makes this exact: only orders cross the network, so the room never needs game state beyond the order stream and the running hash. Arena matches are shorter and tick-based but the relay shape is the same. One class keeps the sequencing and hibernation discipline in one place.

**Rejected.** Per-game DO classes (duplicates the relay; the games differ in payload, not in relay semantics) and a Thor-hosted relay (requires inbound reachability to a home machine and dies when the Thor sleeps — the exact failure the plane exists to remove). The Thor joins a room as a participant when a local-model seat plays (slice 5); it is a client of the room, never the room's host.

Cost discipline for rooms: use the WebSocket Hibernation API. Duration bills wall-clock at 128 MB per awake object; a room held awake by `accept()`-style sockets for a whole match is the expensive shape, a hibernating room that wakes per order batch is the cheap one (arithmetic in §8).

### 3.8 Per-game Vectorize indexes

**Decision.** `arena-replays` and `neon-brass-traces` (slice 7).

**Why.** Embedding spaces differ per game — a tank replay embedding and a fleet-trace embedding are not points in a shared space, and a shared index would return cross-game neighbours that mean nothing. Separate indexes also keep each game's stored-dimension budget legible.

**Rejected.** One index with a `game` metadata filter (filtering does not fix a meaningless shared space) and skipping Vectorize for a self-hosted vector store on the Thor (a side feature does not earn a new always-on service on the home machine).

### 3.9 Pages per game; slice 1 serves Arena from the Worker

**Decision.** Pages projects are per game when a game needs one. Slice 1 serves Arena pages directly from the Worker (server-rendered from D1). Neon Brass gets a Pages project in slice 1b for the iPad spectate PWA, with COOP/COEP headers (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`) set via `_headers`, because Godot's threaded WASM build requires cross-origin isolation.

**Why.** Arena's slice-1 pages are data pages (standings, match records); server-rendering them in the Worker is the shortest path and keeps one deploy. Neon Brass's front door is an app shell (PWA, later WASM) — that is Pages' shape, and per-game projects keep build pipelines and header policies separate: Arena must not inherit COOP/COEP it does not need, since cross-origin isolation constrains what a page may embed.

**Rejected.** One shared Pages project for both games (header policy and build cadence would couple), and Worker-served WASM for Neon Brass (possible via static assets, but Pages is the documented home for this shape and gives preview deployments per build). One hard limit shapes slice 1b/3: Pages caps a single file at 25 MiB (§8). A Godot export's `.wasm` or `.pck` can exceed that; oversized assets must be served from R2 through the Worker, with Pages hosting the shell. This is a known constraint to design around, not a surprise to discover (§7 risks).

### 3.10 Turnstile where humans create matches

**Decision.** Turnstile is required on public match creation (Neon Brass human matches). Arena bot uploads keep their own smoke-test gate and do not use Turnstile.

**Why.** The abuse shapes differ. A human-facing "create match" endpoint is a spam and cost-amplification target (each match can summon model seats); Turnstile is free with unlimited challenges (§8). Arena uploads are machine-to-machine from the Thor under bearer auth, gated by actually running the bot against smoke seeds — a stronger check than a bot challenge, and the only meaningful one.

**Rejected.** Turnstile on ingest (breaks the poster; proves nothing about bot quality) and rate-limit-only protection on match creation (a determined abuser with rotating IPs turns our model-seat budget into their toy).

### 3.11 Analytics: one dataset, `game` as a blob index

**Decision.** One Analytics Engine dataset, `thor_plane_events`, with `game` written as a blob on every event.

**Why.** Plane-wide questions ("how much did the plane do today?") and per-game questions ("how many Neon Brass spectates?") are both one SQL query against one dataset with a `game` filter. Retention is three months (§8) — this is operational telemetry, not the record; the record is D1 + R2.

**Rejected.** Per-game datasets (plane-wide rollups become client-side merges) and putting telemetry in D1 (write-metered rows for data whose whole point is to be cheap and disposable).

## 4. Data model

Both databases share core table conventions; extensions are per game. The Thor computes; the plane stores and publishes. Nothing in D1 is authoritative for game logic — authority lives in the Thor's simulators and the replays in R2 (section 5).

### 4.1 Core tables (both DBs)

- `seasons(season_id, game, name, ruleset_version, started_at, ended_at)`
- `bots(bot_id, name, author_seat, author_model, created_at, status)`
- `bot_versions(bot_id, version, artifact_ref, created_at, notes)`
- `matches(match_id, season_id, played_at, map_or_scenario, seed, sim_version, ruleset_version, winner_bot_id, replay_sha256, final_state_hash, replay_key, source, smoke, created_at)`
- `match_participants(match_id, bot_id, version, placement, score, rating_before, rating_after, rd_after, vol_after)`
- `ratings_history(bot_id, match_id, rating, rd, vol, recorded_at)`
- `replays(match_id, r2_key, sha256, bytes, uploaded_at)`
- `ingest_log(id, game, match_id, ok, detail, received_at)`

`map_or_scenario` is the Arena map family or the Neon Brass scenario name — same column, game-appropriate values. `source` distinguishes Thor-produced results from smoke fixtures. `smoke=1` rows are test fixtures: they live in a separate smoke season, are labeled as smoke on every public surface, and never count in headline standings.

Indexes are part of the cost model, not an afterthought: D1 meters rows read by rows scanned, so an unindexed standings query burns the read budget linearly with table size, and every index adds a written row per write that touches it (§8). The schema therefore indexes the query shapes the pages actually run (season standings, recent matches, per-bot history) and no more.

### 4.2 Bot identity: shared provenance, per-game extensions

Core identity columns are identical in both games' `bots` tables: `bot_id` (namespaced slug, e.g. `arena:brawler-v3`, `neon:gemma-sft-balanced`), `name`, `author_seat`, `author_model`, `created_at`, `status`. `bot_versions` versions the artifact behind the identity. Provenance — which seat, which model authored this bot — is a first-class column in both games because both leagues are experiments about authorship: Arena commissions bot versions from Thor seats (Coder LLM, ZCode, MiniMax Code, cloud authors later); Neon Brass compares model opponents (the authors' fine-tuned Gemma4-E2B, qwen3.5:9b, llama3.2:3b, nemotron-3-nano:30b, scripted baselines). A standings page that cannot say who wrote the bot is missing the point of both leagues.

Per-game extensions:

- **Arena:** `arena_bot_meta(bot_id, version, draft_style, smoke_status, smoke_seeds)` — the draft profile the controller API negotiates, and the smoke-test verdict with the seeds it was proven on. A bot version that has not passed smoke does not enter rated play; the extension table is where that gate is recorded.
- **Neon Brass:** `neon_pmar_traits(bot_id, version, trait_hypotheses_json, mixture_weights_json, updated_at)` — PM-AR trait hypotheses and mixture weights per bot version. D1 is the cross-device source of truth for this state: the iPad edits bot profiles against D1, and the Thor syncs its local store against D1. This is the one place the plane holds state the Thor consumes rather than produces, which is why it is versioned per bot version and timestamped — sync conflicts resolve by version + `updated_at`, never by silent overwrite.

### 4.3 Ratings authority

**The Thor computes Glicko-2; the plane publishes.** Rating, rating deviation (rd), and volatility (vol) are computed by the Thor's ladder code — the single authority — and posted with the match (`rating_before`, `rating_after`, `rd_after`, `vol_after` per participant, plus a `ratings_history` row). The Worker stores and renders these numbers; it never recomputes them.

Why: rating computation is game logic. It depends on the exact Glicko-2 parameterization, the treatment of draws and multi-bot placements, and the season's ruleset. Two implementations (Thor + Worker) would eventually disagree, and the disagreement would surface as standings nobody can reproduce. One authority, posted results, published history: anyone can audit the arithmetic from `ratings_history` without trusting the Worker's math, because the Worker does no math.

The same rule covers winners and scores: the Thor's simulator decides them; the plane records them alongside the hashes that let anyone re-derive them (§5).

### 4.4 Seasons

A season binds a ruleset version to a time window. Standings are per-season; a ruleset change starts a new season rather than silently re-ranking history under new rules. Smoke fixtures get their own season so test traffic can exercise the full pipeline — ingest, hashing, publication — without ever touching headline standings. Season resets are per-game by construction (§3.2): ending an Arena season is a row in `thor-arena-db` and cannot touch Neon Brass.

## 5. Trust and verification

The plane's trust property, plane-wide: **standings are verifiable, not merely asserted.**

Every match record publishes:

- `replay_sha256` — SHA-256 hex over the exact JSONL bytes stored in R2. The Worker computes this over the received body at ingest and rejects mismatches (422); it never trusts the poster's header alone.
- `final_state_hash` — the simulator's end-state hash for the match.
- `sim_version` and `ruleset_version` — the exact simulator and ruleset that produced the record.

Anyone can download the replay (`GET /<game>/replays/:match_id.jsonl`, served with the `x-replay-sha256` header), re-simulate it with the published sim version, and check both hashes: the byte hash proves the replay is the one the record claims; the end-state hash proves the replay produces the claimed outcome. Determinism is what makes this work in both games — Arena's simulator is deterministic Node; Neon Brass is deterministic lockstep, so a replay re-simulates to the same hash on the Thor, on an iPad, and in a Worker. A standings page is therefore a claim with its evidence attached.

Ingest integrity rules (from `CONTRACT.md`, enforced by the Worker):

- Replay first, then match. The match ingest verifies the replay exists in R2 with a matching SHA-256 and returns 409 if absent — a match record can never point at a replay that is not there.
- Idempotency: same `match_id` + same hash → `200 {ok:true, dedup:true}`; same id + different hash → 409. Retries are safe; silent replacement of a published replay is not possible.
- Auth: `Authorization: Bearer <INGEST_SECRET>` on all ingest routes, constant-time compare, 401 on mismatch, the header never logged.
- Every ingest attempt lands in `ingest_log` (ok/fail + detail), so the plane's own intake is auditable, and `/api/<game>/stats` exposes the counts.

Smoke labeling is part of trust, not decoration: `smoke=1` matches are labeled as test fixtures on the ladder page (separate section), bot pages, and match pages, and are excluded from headline standings. A visitor must never be able to mistake a fixture for a result.

Secrets: provider keys exist only in Workers secrets and the AI Gateway. The ingest secret exists only as a Worker secret binding and in the Thor-side poster env file (`~/.config/thor-arena/poster.env`, chmod 600). No key ever reaches a browser, an iPad build, a repo, a log line, or a chat message. The poster never prints the secret and never writes it to its spool.

Thor exposure: **outbound-only.** The Thor posts results to the Worker (HTTPS POST), pulls jobs from Queues (slice 3), and joins MatchRooms as a client (slice 5). Tunnel, when it arrives (slice 7), is likewise an outbound connector from the Thor. No inbound port is opened on the home network for the plane, ever. The LAN surfaces — Thor portal, Neon Brass dashboard :8240, Neon Brass match server :8799 — are untouched by the plane: they neither serve it nor depend on it. If Cloudflare vanished tomorrow, the Thor leagues would keep running on the LAN; the public projection would go dark, and the spooled poster backlog would be the only casualty.

What the plane does not verify: it cannot prove the Thor's simulator is fair, only that published results match published replays under published versions. Fairness of the sim is a code-review property of the open repos; consistency of the record is the plane's property. That boundary is deliberate and stated here so nobody over-claims it later.

## 6. Slice 1 as built, and Neon Brass onboarding (slice 1b)

### 6.1 Slice 1: Arena ladder read plane

Slice 1 is the Arena read plane, built to `CONTRACT.md`; it goes live when Cloudflare auth is restored (§9). Local proof does not depend on auth: the Worker runs under local D1/R2 emulation, the poster runs against it, and smoke fixtures exercise the full path.

Components:

- **Worker `thor-plane`** (builder A's `cloudflare/` tree: `src/index.js`, `migrations/0001_init.sql`, `wrangler.toml`, tests; `docs/AUTH-RESTORE.md` names the provision/deploy scripts that put it live). Routes:
  - `POST /api/arena/ingest/replay/:match_id` — raw JSONL body, `x-replay-sha256` header; Worker hashes the body (422 on mismatch), stores to R2 `arena/replays/<match_id>.jsonl`, upserts the `replays` row. Idempotent per §5.
  - `POST /api/arena/ingest/match` — match JSON with participants, ratings, hashes, `source`, `smoke`. Verifies the replay exists with matching SHA (409 if absent); upserts bots/versions; inserts match, participants, ratings history; logs ingest. Idempotent on `match_id`.
  - `GET /arena/` — public ladder page, server-rendered from D1: headline standings (current season, smoke excluded), recent matches with replay links and hashes, smoke section labeled separately.
  - `GET /arena/bots/:bot_id`, `GET /arena/matches/:match_id` — HTML bot and match pages.
  - `GET /api/arena/ladder?season=`, `GET /api/arena/matches/:match_id` — JSON standings and match record (hashes included).
  - `GET /arena/replays/:match_id.jsonl` — streams the R2 object, `content-type: application/x-ndjson`, `x-replay-sha256` header.
  - `GET /api/health` — `{ ok, tenants: [...] }`.
  - `GET /api/arena/stats` — row counts (bots, matches, replays, ingest ok/fail).
- **D1 `thor-arena-db`** with the §4 schema; **`si-thor-plane`** R2 bucket; **`THOR_PLANE_KV`** for rulesets/config.
- **Thor poster** `thor/post-result.mjs` (present and complete: Node ≥ 20, zero dependencies, 456 lines). It reads a result JSON + replay JSONL, computes SHA-256 (the computed hash is authoritative and overwrites the payload's), POSTs replay then match with 3 retries and exponential backoff, treats 4xx as hard failure (except a match-POST 409, which triggers one replay re-post and retry), and spools transient failures to `~/.local/state/thor-arena/spool/` for `--flush-spool`. Exit codes: 0 ok, 2 spooled, 1 hard fail. Config from `~/.config/thor-arena/poster.env` (chmod 600): `ARENA_CF_URL`, `ARENA_INGEST_SECRET`, `ARENA_GAME` (default `arena`; Neon Brass reuses the same poster with `ARENA_GAME=neon-brass`).

### 6.2 Slice 1b: Neon Brass onboarding, exact steps

No Worker rewrite. Onboarding is configuration plus one migration:

1. **Create `neon-brass-db`** from the same migration template as `thor-arena-db` (core tables §4.1), plus the Neon Brass extension table `neon_pmar_traits` (§4.2). Run the migration; verify table list against the template.
2. **Add the tenant-registry entry** in the Worker: `neon-brass → { D1 binding: neon-brass-db, R2 prefix: neon-brass/, display name: "Neon Brass" }`. Deploy the Worker with complete bindings (§10 trap: partial bindings wipe the rest).
3. **Ingest routes light up by construction:** `POST /api/neon-brass/ingest/replay/:match_id` and `POST /api/neon-brass/ingest/match` accept the same shapes as Arena, with `map_or_scenario` = scenario name and participants carrying PM-AR version refs. The Thor posts round results with the existing poster (`ARENA_GAME=neon-brass`).
4. **Backfill:** post the round-1 league results (32 matches, replays hash-verified on the Thor) through the same ingest path — the backfill is also the ingest proof. Smoke fixtures first, labeled, then real rounds.
5. **Pages spectate project:** create the Neon Brass Pages project serving the spectate PWA shell; it reads standings and match data from the Worker APIs (`/api/neon-brass/...`) and replays from the Worker replay route. Set COOP/COEP in `_headers` from day one so the WASM slice inherits a cross-origin-isolated shell instead of retrofitting one.
6. **Verify:** `/api/health` lists both tenants; Neon Brass standings render from `neon-brass-db`; a downloaded replay's SHA-256 matches its record; smoke rows are labeled and excluded from headline standings; Arena surfaces are unchanged (tenant isolation proof).

### 6.3 What Neon Brass slice 1b needs from the plane

Provisioned by the plane (Thor tank ladder lane owns provisioning; §11):

- **`neon-brass-db`** created and migrated (step 1 above), bound to the Worker.
- **Ingest secret scope:** the shared `INGEST_SECRET` authorizes ingest for both tenants today. That is a deliberate slice-1 simplification with a stated cost: a leaked poster env authorizes forged ingest for both games (hashes still constrain forgery — a forged match needs a replay whose bytes hash to the claimed value and re-simulate to the claimed end state, which is the real gate). Per-tenant ingest secrets are the hardening step when a second poster host appears; recorded as an open question (§12).
- **R2 prefixes** `neon-brass/replays/`, `neon-brass/traces/`, `neon-brass/highlights/` in `si-thor-plane`, writable only via the Worker's ingest routes.
- **Pages project** with COOP/COEP headers and the 25 MiB/file constraint respected (oversized game assets via R2 + Worker, §3.9).
- **KV key prefix** `neon-brass:<season>:...` reserved in `THOR_PLANE_KV`.

What Neon Brass brings: round results + replays from the Thor league, the spectate UI, and later the WASM build. What it must not bring: a second ingest implementation, a second ratings computation, or keys in the client. The plane's verification path is the only door.

## 7. Sequencing for both games

Slices are ordered so each one is useful alone and de-risks the next. Spectate before play; relay before seats; Thor locals carry volume, cloud seats are showcase-bounded.

- **Slice 1 (this round).** Arena ladder read plane (§6.1). Local-verified; live on auth restoration (§9).
- **Slice 1b.** Neon Brass spectate: tenant onboarding (§6.2) + Pages spectate PWA reading D1/R2 through the Worker. The iPad becomes the fleet's window — standings, bot pages, match pages, replay playback — before any play-in-browser commitment.
- **Slice 2.** Durable Objects `MatchRoom`: Thor-vs-Thor relay + spectate fan-out for both games. Neon Brass: an iPad spectator watches a live Thor league match. Arena: live ladder matches become watchable. Exit criterion: a spectator joins mid-match, receives the order stream from the room's sequence point, and the final `final_state_hash` matches the posted record.
- **Slice 3.** Queues dispatch: web UI enqueues league rounds/evals; the Thor puller runs them and posts results back through the existing ingest path. Arena: on-demand ladder rounds. Neon Brass: round 2+ (15k-tick cap, think-cap A/B) becomes web-triggerable. Requires Workers Paid for 14-day retention (§3.4) or an explicit acceptance of 24-hour job expiry.
- **Slice 4.** AI Gateway seats. Arena: cloud-model bot authors commissioned through the gateway, cost-tagged per bot. Neon Brass: WASM build vs scripted bots first, then a gateway cloud seat as an opponent. Exit criterion: per-bot cost is readable from gateway tags, and a spend cap stops a runaway seat.
- **Slice 5.** Thor-relayed local seats: the Thor joins a MatchRoom as a participant, so an iPad player faces the Thor's local models (qwen et al.) from anywhere. "Play against my Thor from the couch."
- **Slice 6.** Workers AI Whisper: Neon Brass voice orders/coaching (speech → transcript → orders channel); Arena replay commentary is the analogous later use (transcript/commentary generation over replay events, stored beside the replay in R2).
- **Slice 7.** Vectorize similarity (replay/trace search), Analytics Engine dashboards, Tunnel + Access admin surfaces.

### 7.1 Neon Brass iPad prototype order

From the Neon Brass design note, adopted unchanged:

1. Pages-hosted spectate page reading D1 standings + R2 replays (Thor pushes round results up via ingest; Queues/Tunnel later).
2. DO match room relaying a Thor-vs-Thor match to an iPad spectator live.
3. WASM game build on Pages; play vs scripted bot in iPad Safari; measure.
4. AI Gateway cloud seat in the WASM build; then Thor-relayed local seat.
5. Voice coaching via Workers AI Whisper.

Native iOS is deliberately not first: signing, review, and update friction buy little when WASM + PWA covers play, and determinism keeps the client thin either way. Revisit only if step 3's measurements say WASM cannot carry play.

### 7.2 Risks, stated plainly

- **Godot WASM on iPad Safari** (WebGL2 limits, memory ceilings, thread support). Mitigation is ordering, not hope: spectate-first means the plane is useful even if play needs native later, and step 3 measures the real export on a real iPad before play-in-browser is committed to. **That measurement belongs to the Neon Brass lane**; the plane's obligation is the COOP/COEP shell and the R2 asset path (§3.9) ready before the measurement, so a bad result is about Safari, not about our headers. The 25 MiB Pages file cap (§8) is a second, independent constraint on the same step: the export's large assets route through R2 regardless of how the Safari measurement lands.
- **Lockstep relay latency.** The DO relay adds a hop. At Neon Brass model cadence (seconds per decision; round-1 LLM seats ran ~2 s per decision) the hop is negligible. Human-vs-human real-time feel is a different claim and needs its own latency measurement before anyone promises it. Arena tick relay has the same shape: measure, then claim.
- **Cloud-seat cost.** Per-decision token costs make cloud seats the only unbounded-looking line in §8. Discipline: cloud seats run showcase matches (bounded count, gateway spend caps, per-bot tags); Thor locals carry league volume. Same discipline as the ProArt seat: the expensive seat is for showing, the local fleet is for volume.
- **Free-tier CPU ceiling.** Workers Free allows 10 ms CPU per invocation (§8). Slice-1 ingest hashes up to ~500 KB of JSONL and writes ~a dozen D1 rows; whether that fits in 10 ms of CPU is a measurement, not an assumption. If it does not fit, the plane runs on Workers Paid ($5/mo) from day one — budgeted in §8 as the realistic case, with Free as the optimistic bound.
- **Auth.** The plane cannot go live until Cloudflare auth is restored (§9). Everything else in slice 1 is provable without it, and is being proven without it.

## 8. Cost and free-tier notes

Checked 2026-12-19 against Cloudflare's developer docs. Sources are cited per figure. "Free" below means Workers Free unless stated; Workers Paid is a $5/month minimum per account (https://developers.cloudflare.com/workers/platform/pricing/).

### 8.1 Verified rates and allowances

**Workers** (https://developers.cloudflare.com/workers/platform/pricing/ and https://developers.cloudflare.com/workers/platform/limits/): Free — 100,000 requests/day (resets midnight UTC, Error 1027 past it), 10 ms CPU per invocation, 128 MB memory per isolate, 50 subrequests per invocation, 100 Workers/account. Static asset requests are free and unlimited on both plans; no egress charges. Paid ($5/mo minimum) — 10M requests/month included, then $0.30/M; 30M CPU-ms/month included, then $0.02/M CPU-ms; CPU per invocation 30 s default, up to 5 min; 10,000 subrequests per invocation.

**Workers KV** (same pricing page): Free — 100,000 reads/day, 1,000 writes/day, 1,000 deletes/day, 1,000 list requests/day, 1 GB stored. Paid — 10M reads/month then $0.50/M; 1M writes/deletes/lists each then $5.00/M; 1 GB then $0.50/GB-month.

**D1** (https://developers.cloudflare.com/d1/platform/pricing and https://developers.cloudflare.com/d1/platform/limits/): Free — 5M rows read/day, 100,000 rows written/day, 5 GB total storage, 10 databases, 500 MB max per database. Past a daily limit, queries fail until 00:00 UTC. Paid — first 25B rows read/month included, then $0.001/M; first 50M rows written/month, then $1.00/M; first 5 GB storage, then $0.75/GB-month; 10 GB max per database (cannot be raised), 1 TB per account. Rows read count rows scanned, not rows returned; indexes cut reads and add a written row per indexed write. Note a docs discrepancy: the pricing page (updated 2026-10-30) says the first 100,000 databases are included on Paid ($0.10/mo each above); an older limits table listed 50,000 databases/account. The included-count figure is taken from the pricing page; the absolute account cap is UNVERIFIED and irrelevant at two databases.

**R2** (https://developers.cloudflare.com/r2/pricing/): Free every month — 10 GB-month Standard storage, 1M Class A operations (writes, lists), 10M Class B operations (reads, heads); egress free on every class, always. Paid Standard — $0.015/GB-month at check date, rising to $0.0185/GB-month on 2027-01-01 for new subscriptions (existing pay-as-you-go subscriptions move 2027-03-15); Class A $4.50/M; Class B $0.36/M. Infrequent Access ($0.01/GB-month, pricier operations, $0.01/GB retrieval, 30-day minimum) has no free tier and no role here until replay archives age past a season.

**Queues** (Workers pricing page): Free — 10,000 operations/day, 24-hour retention (non-configurable). Paid — 1M operations/month included, then $0.40/M; retention 4 days default, configurable to 14 days. An operation is each 64 KB written, read, or deleted; a delivered message costs ~3 operations (write + read + delete), plus one read per retry.

**Durable Objects** (https://developers.cloudflare.com/durable-objects/platform/pricing, mirrored on the Workers pricing page): Free — 100,000 requests/day, 13,000 GB-s/day duration, SQLite-backed objects only (5M rows read/day, 100k rows written/day, 5 GB stored). Paid — 1M requests/month then $0.15/M; 400,000 GB-s/month then $12.50/M GB-s; SQLite rows at D1 rates; stored data 5 GB-month then $0.20/GB-month. Duration is wall-clock while an object is awake, billed at 128 MB per object regardless of actual use; idle objects eligible for hibernation are not billed. Incoming WebSocket messages count 20:1 as requests; outgoing messages are free. Billable usage past the included amount is rounded up to the next billable unit — duration overage is effectively charged in 1M GB-s blocks, which is why hibernation discipline matters more than the rate suggests.

**Pages** (https://developers.cloudflare.com/pages/platform/limits): Free — 500 builds/month, 1 concurrent build, 20-minute build timeout, 20,000 files/site, 25 MiB max per file, 100 projects/account, 100 custom domains/project. Static requests free and unlimited; Pages Functions count against the Workers quota. Paid zone plans raise build/file ceilings (100,000 files with `PAGES_WRANGLER_MAJOR_VERSION=4`); the 25 MiB per-file cap applies on every plan.

**AI Gateway** (https://developers.cloudflare.com/ai-gateway/reference/pricing/): core features (dashboard analytics, caching, rate limiting) free on all plans; DLP scanning free. BYOK provider inference passes through at provider list price with no Cloudflare fee; Unified Billing adds a 5% fee on credit purchases. Guardrails bill as Workers AI inference. Logs: accounts whose first gateway was created on/after 2026-09-24 store logs in Workers Logs under Cloudflare Observability pricing (from 2026-12-01); older accounts keep Legacy Logs (100,000 logs total on Free, 10M per gateway on Paid). The exact Observability ingestion rates were not opened in this pass — UNVERIFIED; at our log volume (thousands of gateway calls/day at most) this line is cents either way, but it is marked, not assumed.

**Workers AI** (https://developers.cloudflare.com/workers-ai/platform/pricing/): 10,000 Neurons/day free on both Free and Paid (resets 00:00 UTC); Paid bills $0.011 per 1,000 Neurons above the daily allocation; Free fails past the allocation. Whisper: `@cf/openai/whisper` 41.14 Neurons/audio-minute, `@cf/openai/whisper-large-v3-turbo` 46.63 Neurons/audio-minute (both listed at $0.0005/audio-minute). Example LLM rates for seat arithmetic: `@cf/meta/llama-3.3-70b-instruct-fp8-fast` $0.293/M input tokens, $2.253/M output tokens; small models run ~$0.02–0.05/M input. Frontier models (Kimi, GLM-5.x, DeepSeek V4) require a paid billing method and carry lower rate limits.

**Vectorize** (https://developers.cloudflare.com/vectorize/platform/pricing/): Free — 30M queried vector dimensions/month, 5M stored vector dimensions, 100 indexes. Paid — first 50M queried dimensions/month included, then $0.01/M; first 10M stored dimensions, then $0.05 per 100M; first 50,000 indexes included, then $0.10/index/month. Queried dimensions follow `((queried vectors + stored vectors) × dimensions)`. Contradiction noted: the Workers pricing page states "Vectorize is currently only available on the Workers paid plan" while both pages tabulate Free allowances. Free-plan Vectorize availability is therefore UNVERIFIED; slice 7 budgets assume Paid.

**Analytics Engine** (https://developers.cloudflare.com/analytics/analytics-engine/pricing/; rates read from the docs preview of that page, updated 2026-09-17): Free — 100,000 data points written/day, 10,000 read queries/day. Paid — 10M data points/month included, then $0.25/M; 1M read queries/month, then $1.00/M. One `writeDataPoint()` call is one data point regardless of dimensions; data is retained three months. Whether billing has started at these rates (the page family has carried "not yet billed" language) is UNVERIFIED in this pass; the estimate below prices it as if billed, which is the conservative direction.

**Turnstile** (https://developers.cloudflare.com/turnstile/plans): Free — unlimited challenges and verification requests, up to 20 widgets, 10 hostnames per widget, all widget types, 7-day analytics lookback. Enterprise is contact-sales. Our use (one widget for match creation) is $0.

**Tunnel + Access (Zero Trust):** UNVERIFIED against an official Cloudflare page in this pass. Secondary sources consistently report Zero Trust Free at $0 for up to 50 users (Access, Gateway, Tunnel, device client; 24-hour log retention) and pay-as-you-go at $7/user/ month above that (e.g. https://leanopstech.com/blog/cloudflare-zero-trust-pricing/, not an official source). Slice 7 admin surfaces need at most a handful of users, so the expected cost is $0; the figure is marked UNVERIFIED until checked against Cloudflare's plans page during slice 7 provisioning.

### 8.2 League-scale estimate, with arithmetic

Workload assumptions (stated so they can be argued with): 300 matches/day across both games (200 Arena + 100 Neon Brass) = 9,000 matches/month. Replays 50–500 KB, average 250 KB. Public read traffic 5,000 page/API requests/day. Replay downloads: 10 per match. These are planning numbers, not measurements; the formulas are the deliverable.

**Workers requests.** Ingest: 2 requests/match × 300 = 600/day. Reads: 5,000/day. Replay downloads: 3,000/day. Total ≈ 8,600/day — under 9% of the 100,000/day Free cap, and 258k/month against Paid's 10M included. **CPU is the real Free-tier question:** hashing a 500 KB replay and writing ~14 D1 rows must fit 10 ms CPU on Free. Unmeasured today. Verdict: $0 on Free if ingest CPU fits (measure at slice-1 local proof, then again live); $5/mo Paid otherwise. The budget below carries Paid as the realistic case.

**D1.** Writes per match ≈ 1 match + ~4 participants + ~4 ratings history + 1 replay + 2 ingest log + ~2 bot/version upserts ≈ 14 rows; index maintenance roughly doubles it → ~28 rows written/match. 300/day → 8,400/day, 8% of Free's 100,000/day. Reads: a standings page scanning ~200 indexed rows × 5,000 views/day ≈ 1M rows read/day, 20% of Free's 5M/day — provided queries stay indexed; an unindexed scan over a growing `matches` table is how this line breaks, and the schema (§4.1) is written to prevent it. Storage: ~2 KB/match all-in → ~18 MB/month; the 500 MB Free per-DB cap is ~2 years away per game, Paid's 10 GB is effectively unbounded at this scale. **D1 cost: $0 on either plan at league scale.**

**R2.** New storage: 9,000 × 250 KB ≈ 2.25 GB/month. Class A: 9,000 puts/month vs 1M free. Class B: 90,000 reads/month vs 10M free. Storage crosses the 10 GB free allowance during month ~5 (2.25 GB/mo accumulation); at month 12 (~27 GB stored) billable storage ≈ (27 − 10) × $0.0185 ≈ **$0.31/month**, growing ~$0.04/mo per month of accumulation. Egress $0 at any read volume — the property that makes public replay downloads safe to offer. **R2: $0 for the first ~4 months, cents thereafter.** Season archival to Infrequent Access is an option later; at these sizes it saves fractions of a cent and adds retrieval fees — skip it.

**KV.** Ruleset/config reads ~5,000/day (cache-friendly), writes <10/day. **$0 on either plan.**

**Queues (slice 3).** 300 jobs/day × 3 operations ≈ 900 ops/day — inside Free's 10,000/day, but Free retention is 24 h: a Thor offline over a weekend silently expires jobs. Paid includes 1M ops/month (27,000/month needed). **$0 marginal on Paid; Free is functionally risky, not financially.**

**Durable Objects (slice 2).** Requests: per match ~2,000 incoming WebSocket messages ÷ 20 = 100 billed requests + joins ≈ 120; 300 matches/day → 36,000/day, inside Free's 100,000/day and Paid's 1M/month (1.08M/month — marginally over Paid's included 1M, overage ≈ 80k × $0.15/M ≈ $0.01). Duration decides the bill: a room awake for a full 10-minute match costs 600 s × 0.128 GB = 76.8 GB-s; 300/day → 23,040 GB-s/day = 691k GB-s/month. Against Paid's 400k included, overage 291k GB-s rounds up to a 1M GB-s block → **$12.50/month for non-hibernating rooms.** With the Hibernation API (rooms wake per order batch; at model cadence, awake ~5% of match time): ~35k GB-s/month — **$0 overage.** Free's 13,000 GB-s/day supports hibernating rooms (~1,150 GB-s/day at 5%) but not awake ones. Conclusion: hibernation is a billing requirement, not an optimization; it is in the slice-2 exit criteria for that reason.

**Workers AI (slice 6).** Whisper voice coaching at 100 sessions/day × 2 audio-minutes = 200 min/day × 46.63 Neurons ≈ 9,326 Neurons/day — inside the 10,000/day free allocation. At 500 min/day: 23,315 Neurons/day → overage 13,315/day × 30 ≈ 399k Neurons/month × $0.011/1k ≈ **$4.39/month.** Small hosted opponents on Workers AI price like the LLM rates above; bounded by the same showcase discipline as gateway seats.

**AI Gateway seats (slice 4) — the only real variable cost.** The gateway itself is $0 (BYOK). Inference is provider-priced. Worked example at Workers AI llama-3.3-70b rates ($0.293/M in, $2.253/M out): a cloud-seat match with 100 decisions × (2,000 input + 200 output tokens) = 200k in / 20k out → $0.059 + $0.045 ≈ **$0.10 per match.** Showcase volume 5 matches/day → ~$16/month; 20/day → ~$62/month. Token volumes per decision are a workload assumption (UNVERIFIED until a seat is instrumented); frontier API models cost multiples of the llama rate. The controls are structural, not hopeful: per-bot cost tags, gateway spend caps, showcase-bounded match counts, Thor locals carrying volume. With those, cloud seats are a chosen $0–60/month line, not a leak.

**Vectorize (slice 7).** 9,000 replay embeddings/month at 768 dimensions → 6.9M stored dimensions/month. Free's 5M stored cap is exceeded in month 1 (~6,500 vectors); Paid's 10M included covers ~6 weeks, then (83M stored dims at month 12 − 10M) × $0.05/100M ≈ $0.04/month. Queries: 1,000/month against a 100k-vector index → (100,000 + 1,000) × 768 ≈ 77.6M queried dims → over Paid's 50M by 27.6M × $0.01/M ≈ $0.28/month. **Vectorize: under $0.50/month at league scale on Paid; Free availability UNVERIFIED (§8.1).**

**Analytics Engine (slice 7).** ~20 events/match → 6,000 data points/day vs 100,000/day Free. **$0 at league scale** (priced as if billed; see UNVERIFIED note in §8.1).

**Pages (slice 1b+).** Static spectate/WASM shell: $0 (static requests unmetered; builds far under 500/month). Functions, if any, bill as Workers requests already counted above.

**Totals.**

| Scenario | Monthly cost |
|---|---|
| Slice 1–1b on Free, ingest CPU fits 10 ms | **$0** (R2 storage cents begin ~month 5) |
| Slice 1–3 realistic (Workers Paid) | **$5.00** + R2 $0–0.31 |
| + Slice 2 rooms, hibernating | $5.00 + ~$0.01 DO overage |
| + Slice 2 rooms, non-hibernating (the mistake) | $5.00 + $12.50 |
| + Slice 4 cloud seats, showcase 5/day (llama-70b example) | + ~$16 |
| + Slice 6 Whisper at 500 min/day | + ~$4.39 |
| + Slice 7 (Vectorize + Analytics + Tunnel/Access) | + < $0.50 (Tunnel/Access $0 expected, UNVERIFIED) |

The plane's infrastructure cost at league scale is the $5 Workers Paid minimum plus pocket change. Everything above that is model inference Casey chooses to buy, metered per bot. The free tier is genuinely sufficient for slices 1–1b if the 10 ms CPU measurement passes; Paid is bought for CPU headroom, queue retention, and DO duration allowance — reliability properties, not capacity.

## 9. Auth state and restoration

Plainly: **slice 1 goes live only after Cloudflare auth restoration. Local proof does not depend on it** and is proceeding without it. The full restoration brief is `docs/AUTH-RESTORE.md`; this section is the summary of record.

### 9.1 The verified deficit (2026-12-19, ~12:05 AKST)

Every known Cloudflare route was probed and found dead:

- **VM winnings OAuth pair:** refresh → `400 invalid_grant` ("refresh token is malformed or not valid"). The pair (obtained ~2026-11-11) had carried the scopes slice 1 needs (d1:write, k2 read/write, workers_kv:write, workers_scripts:write, pages:write). It is not coming back; do not retry it.
- **Thor wrangler 4.152.0:** `wrangler whoami` → "You are not authenticated." (The Thor's wrangler OAuth pair from 2026-10-24 is gone — consistent with the expired `gh` login noted in the Thor portal record.)
- **Stored custom.cloudflare surrogate credential:** 401 Unauthorized on token check.
- **Orin (192.168.0.50):** no route to host. **ProArt hub port (192.168.0.78:2206):** connection refused. Both boxes were unreachable at probe time, so their stored Cloudflare sessions (Orin wrangler route, ProArt seats) could not be borrowed. Note the standing caution: a ProArt direct-route reset is not proof the box is down (§10); at probe time the hub port itself refused, which is the stronger signal, and the Orin was independently unreachable.
- **cf_api.py surrogate token:** dead since 2026-10-20 (API code 10000 on workers scripts PUT). Listed so nobody burns time rediscovering it.

Account: `049ff5e8…` (full id in `docs/AUTH-RESTORE.md` and the winnings records; not repeated here).

### 9.2 Route A — browser PKCE re-mint (preferred, no Casey action)

The same route that minted the winnings pair on 2026-10-20. The parent agent drives the live browser; generic subagents cannot.

1. Open `https://dash.cloudflare.com/` in the browser; check for an existing signed-in Cloudflare session for Casey. If none, stop and use Route B — never ask Casey for a password in chat.
2. Generate a PKCE pair on the VM (verifier: 32 random bytes, base64url; challenge: base64url(sha256(verifier))) and a random `state`. Verifier lives in a chmod-600 temp file, deleted after exchange.
3. Open the authorize URL with wrangler's public client: `client_id=54d11594-84e4-41aa-b438-e81b8fa78ee7`, `redirect_uri=http://localhost:8976/oauth/callback`, `code_challenge_method=S256`, and scopes (wrangler 4.x default set grounded in cloudflare/workers-sdk source 2026-12-19, plus k2 for R2): `account:read user:read workers:write workers_kv:write workers_routes:write workers_scripts:write workers_tail:read d1:write pages:write zone:read ssl_certs:write ai:write queues:write secrets_store:write k2.read k2.write offline_access`.
4. On the consent screen, select Casey's account and Allow. Capture `code` from the `localhost:8976` redirect. The code is single-use and short-lived: exchange immediately, never store or display it. (Alternative: `npx wrangler login` on the VM so wrangler's own :8976 listener captures the callback, then copy the pair into the winnings file shape.)
5. Exchange at `POST https://dash.cloudflare.com/oauth2/token` (`grant_type=authorization_code`, code, redirect_uri, client_id, code_verifier) with a browser User-Agent (the bare urllib UA is treated worse; `cf_oauth.py` already uses one).
6. Save to `~/workspace/winnings/.oauth-tokens.json` with `obtained_at`, chmod 600. Never print token values.
7. Verify scope proof for slice 1: account list succeeds and lists the account; workers scripts list and a D1 list call succeed.
8. Hand back to the lane: `node cloudflare/provision.mjs --live`, then `node cloudflare/deploy.mjs --live` (dry-run first, read the plan).

### 9.3 Route B — one Casey tap: scoped API token (fallback)

If Route A finds no browser session, the parent puts ONE ask to Casey through the secure reconnect form (never chat): create a custom API token named `thor-plane` with these permissions:

- Account (account `049ff5e8…`): **Workers Scripts Edit**; **Cloudflare D1 Edit**; **Workers R2 Storage Edit**; **Workers KV Storage Edit**; **Cloudflare Pages Edit**; **Queues Edit**; **Account Settings Read**.
- Zone (superinstance.dev, for the later custom domain): **Workers Routes Edit**; **DNS Edit**.

Permission names grounded in Cloudflare's permissions reference (Workers Scripts: Edit, Cloudflare D1: Edit, Account Settings Read verified 2026-12-19; R2/KV/Pages/Queues follow the same naming pattern in the token UI). Prepared wording for the ask is in `docs/AUTH-RESTORE.md`.

### 9.4 After either route

Re-verify scopes (Workers, D1, R2, KV) before provisioning. If R2 is not enabled on the account, say so plainly; slice 1 ships Worker- served replay links from D1 blobs as a labeled interim only if R2 enablement is blocked (R2's free tier normally just needs enabling). Generate `INGEST_SECRET` on the VM (32 random bytes), set it via the secrets API, write the Thor poster env over SSH (chmod 600). The value never appears in chat, logs, or the repo.

## 10. Traps

Each of these has bitten this fleet or is documented to bite. They are obeyed, not admired.

- **Bindings wipe on upload.** Uploading a Worker script via the API without bindings in metadata silently wipes non-secret bindings (KV, D1, R2, assets); only secret_text survives. Always send complete bindings on every upload. Remedy if wiped: re-attach via PATCH `/workers/scripts/{name}/settings` as **multipart/form-data** (the endpoint 415s on JSON; error 10305 means an assets binding was declared without an assets config). Secret bindings can be re-declared by name without a value on the settings PATCH and keep their stored secret. Slice-1b step 2 (registry deploy) is exactly where this trap lives: the deploy that adds `neon-brass-db` must carry `thor-arena-db`'s binding too.
- **Module content type.** Workers versions-upload multipart module parts must be `application/javascript+module`; `application/javascript` and `application/javascript-module` are rejected (errors 10021/10162). Copy the working form from existing deploy code rather than re-deriving it.
- **LAN IPv6 DNS trap.** The home LAN serves IPv6 DNS with no IPv6 transit: Node/undici (wrangler) hangs on AAAA records while curl's happy-eyeballs works. Thor and Orin carry IPv4 pins for `api.cloudflare.com` / `dash.cloudflare.com` in `/etc/hosts` (`# foundry-cf-pin` / `# cf-pin`). Verify the pins before blaming auth for a wrangler hang — and before concluding a box is down: the ProArt direct route can reset at the proxy hop while box and tunnels are healthy; check via the Thor hub (192.168.0.78:2206, dialed as the LAN IP, not 127.0.0.1) before concluding anything.
- **Workers AI response shape.** For `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, Workers AI returns `response` as a pre-parsed OBJECT, not a string; string extractors silently fail and fall back. Any Workers AI consumer in the plane (commentary, guardrails, small seats) must handle both shapes and log which one arrived. Related: Cloudflare 403s the default Python-urllib User-Agent on Worker calls — set an explicit UA from any Python client.
- **Never batch-mutate routes.** The 2026-10-13 Magnus shutdown: a route-deletion loop filtered on "superinstance.dev" matched the whole zone and deleted 7 other services' routes alongside the 3 targets. Plane rule: list first, filter to exact IDs in a separate step, print the exact hit list, mutate one by one. This applies to routes, bindings, KV keys, R2 prefixes, and D1 rows alike.
- **Secret handling.** Secrets live only in Workers secrets, the AI Gateway, and Thor-side chmod-600 env files. Never in the repo, chat, logs, or this document. Secret-scan before every push (`land-in-repo.sh` enforces it for the plane tree). OAuth codes and verifiers are single-use: exchange immediately, delete after, never display. A credential check is reported as a result, never a value.
- **D1 metering shape.** Rows read = rows scanned. An unindexed `SELECT` over `matches` costs the table size per page view and will eat the 5M/day Free budget as the table grows; indexes cost a written row each. Keep the §4.1 index set matched to real query shapes and watch `rows_read` in query meta during slice-1 proof.
- **Free-tier hard stops are silent until they are not.** Workers Free returns Error 1027 past 100k requests/day; D1 queries fail past daily row limits; Queues return 429 `FreeTierLimitExceeded` past 10k ops/day. None of these bill you — they stop you. The plane's health endpoint and ingest log exist so a stopped plane is visible, not mysterious.
- **DO duration rounding.** Overage rounds up to the next billable unit (1M GB-s blocks). A room design that is "only slightly over" the included 400k GB-s pays the full $12.50 block. Hibernate (§7.2, §8.2).
- **Pages 25 MiB file cap.** Applies on every plan. Godot exports route large assets through R2 + Worker (§3.9); discovering this at upload time in slice 1b/3 is a schedule failure, not a surprise.

## 11. Coordination rule

**No Cloudflare-side build happens in the Neon Brass lane without coordinating with the Thor tank ladder lane first.** The plane is designed and provisioned in the Thor tank ladder lane; the Neon Brass lane consumes it (ingest, APIs, Pages shell) and brings its requirements through the parent chat. Plane changes affecting Neon Brass namespaces — schema template changes, registry shape, R2 prefix conventions, ingest contract changes, header policy — are flagged back through the parent chat before they land, not after.

The reason is the same as §3.1: the shared surfaces are where drift hurts. Two lanes independently "fixing" the ingest contract would produce two planes with one name. One plane, two arenas, separate namespaces and rating state; coordination through the parent chat is the mechanism that keeps it one plane.

Lane territories otherwise hold: Neon Brass game work (league rounds, iPad measurement, PM-AR evolution) belongs to the Neon Brass lane; Arena ladder work belongs to the tank ladder lane; the plane is the shared border both lanes cross deliberately.

## 12. Process log — 2026-12-19

Written as the record of the day, not a reconstruction.

**Direction.** Casey, main chat, 2026-12-19: build a custom battle.training-style tank ladder around the Thor, publish to the SI-Thor org, use the coding agents (including the Thor's own local seats); then, 12:03 AKST: "Think about integrating deeply with cloudflare and all its abilities too." The Neon Brass lane's iPad design note (same day) was incorporated into this plane rather than forked: one plane, two tenants, per the incorporation recorded in memory. The coordinator contract (`CONTRACT.md`) was written first and treated as binding; builders worked against it in parallel (builder A: Worker/D1/R2 + provision/deploy; builder B: this document; poster: `thor/post-result.mjs`).

**Decisions taken today.** The full tenant model (§3): one Worker with path-prefix tenant routing; per-game D1 with shared schema conventions; one R2 bucket with tenant prefixes and Worker-mediated reads; one queue with a shared envelope; one KV namespace with prefixed keys; one AI Gateway with `{game, bot_id, seat}` cost tags; one `MatchRoom` DO class with `<game>:<match_id>` instances; per-game Vectorize indexes; per-game Pages with COOP/COEP for Neon Brass; Turnstile only on human match creation. Ratings authority fixed at the Thor (Glicko-2 computed there, published by the plane). Trust property fixed plane-wide: `replay_sha256` + `final_state_hash` + sim/ruleset versions on every record, re-simulation as the audit. Slice order fixed: 1 (Arena read plane) → 1b (Neon Brass spectate) → 2 (DO relay) → 3 (Queues) → 4 (gateway seats) → 5 (Thor-relayed seats) → 6 (Whisper) → 7 (Vectorize/Analytics/Tunnel+Access). Neon Brass iPad order adopted from its design note unchanged: spectate → DO relay → WASM vs scripted → gateway seat → Thor-relayed seat → Whisper.

**Dead ends.** Cloudflare auth, probed ~12:05 AKST: every route dead (§9.1) — winnings OAuth refresh `invalid_grant`, Thor wrangler unauthenticated, stored surrogate 401, Orin no-route, ProArt hub refused, cf_api.py dead since 2026-10-20 (known, re-confirmed). No time was spent retrying dead routes after verification; the PKCE re-mint plan (§9.2) and one-tap token fallback (§9.3) were prepared instead, and slice-1 local proof proceeded auth-free. Two docs contradictions found during cost research and recorded rather than smoothed over: Vectorize Free availability (pricing tables list Free allowances; Workers pricing page says Paid-only) and the D1 databases-per-account count (100,000 included per pricing page vs 50,000 in an older limits table). Both are marked UNVERIFIED where they matter (§8.1).

**State at writing.** `thor/post-result.mjs` complete (456 lines). `docs/AUTH-RESTORE.md` complete. Builder A's `cloudflare/` tree landed during this document's writing (`src/index.js`, `migrations/0001_init.sql`, `wrangler.toml`, tests; poster test receipts in `evidence/`); §6.1 describes slice 1 by its contract, and this document's author did not independently re-verify builder A's code — that verification is builder A's receipts plus the lane's local proof, not this document's claim. Slice 1 is not live. Nothing in this plane has touched Cloudflare's API yet.

**Open questions.**

1. Does slice-1 ingest fit Workers Free's 10 ms CPU? (Measure during local proof; decides $0 vs $5/mo at launch. §7.2, §8.2.)
2. Per-tenant ingest secrets vs the shared slice-1 secret — when does a second poster host justify splitting? (§6.3.)
3. Godot WASM on iPad Safari: WebGL2/memory/thread measurements on a real iPad (Neon Brass lane owns; plane owes the COOP/COEP shell and R2 asset path first). (§7.2.)
4. Human-vs-human lockstep latency through the DO relay — measure before promising real-time feel. (§7.2.)
5. Cloud-seat token volume per decision — instrument at slice 4; §8.2's $0.10/match example is an assumption until then.
6. Vectorize Free availability and Analytics Engine billing status — re-verify at slice 7 provisioning. (§8.1.)
7. Zero Trust Free terms for Tunnel+Access admin — verify against Cloudflare's plans page at slice 7. (§8.1.)
8. Custom domain for the plane (superinstance.dev zone routes are in the Route B token scope): which hostnames, and does Arena get a Pages front door at that point or stay Worker-served?
9. Replay retention: R2 storage grows ~2.25 GB/month at planning volume; at what season boundary do replays archive, compress, or move to Infrequent Access? (Cost is cents; the question is record-keeping policy, not money.)
10. R2 enablement on the account — confirm at first provisioning; labeled D1-blob interim only if blocked. (§9.4.)

**Addendum — same day, ~21:15 UTC (coordinator verification).** The base arena build turned out to be live on the Thor already (`~/thor-arena`, service :8250, 18 matches / 7 bots in `~/thor-arena-data/db.json`), so the seam was built and proven against real data, not only fixtures:

- Builder A Worker slice: 17/17 local assertions (coordinator re-ran: ALL PASS). Provision/deploy dry-runs verified; `--live` refuses on placeholders with zero network.
- Thor poster: 24/24 stub checks (coordinator re-ran: pass). Thor box booked 22:30–23:00 UTC for install + one POST test (agent-inbox `8adfc0d`).
- Exporter seam (`thor/export-results.mjs` + driver): base db.json → CONTRACT shape for all 18 real matches, 0 validation errors. Glicko-2 rd/vol are not stored per match by the base server; the exporter recomputes them with a faithful port of the server's own `glicko.mjs` and proves it every run (recomputed rating_after = stored history 18/18; final rating/rd/vol = stored bot records 7/7). Derivations are flagged in the export report, never silent.
- Coordinator cross-integration (real poster → local Worker): 15/15 PASS, incl. wrong-secret 401 path, byte-exact replay, idempotent repost, Neon Brass 501 pointer. Coordinator real-match E2E (exporter+driver → local Worker): ALL PASS — 18/18 real matches headline, 7 bots rated (top: `arena:brawler` 1453), replay `m_079e9d960a53` byte-exact with matching hashes, second driver run posts nothing.
- Two base-side gaps found and handled: (1) no `SIM_VERSION` constant exists in the sim yet — exports stamp `thor-arena-base-unknown` (flagged) with a `--sim-version` override; the sim tree predates all 18 matches unmodified, so the first published commit identifies it retroactively. Base lane should stamp `SIM_VERSION` in the replay header. (2) D1 season seed ruleset aligned from placeholder `arena-rules-1` to the real replay-header value `t1.0.0` (coordinator edit, smoke re-verified 17/17 after).
- Still pending at addendum time: Cloudflare auth restoration (Route A PKCE needs the parent agent's browser; Route B is one Casey tap — §9), live deploy, Thor poster install in the booked slot, and landing this plane into SI-Thor/thor-arena (repo not yet created; base coordinator still running; `land-in-repo.sh` ready, branch `cf-plane`).
