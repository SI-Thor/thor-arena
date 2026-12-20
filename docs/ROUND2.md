# Thor Arena — Round 2 record

Opened 2026-12-19 13:25 AKST, closed 2026-12-19 ~16:00 AKST (lane: Thor
tank ladder). Round 1 closed at main @f9fafdb; the Cloudflare plane landed
@21702c5. This record was written as round 2 happened — decisions, dead
ends, measurements — not reconstructed at the end.

## Round 1 baseline (verified from db.json, 90 matches)

| bot | seat / model | rating | W-L-D |
| --- | --- | --- | --- |
| mcode-bastion | MiniMax Code | 1688 | 15-3-0 |
| house-starter | house | 1475 | 7-2-0 |
| brawler | house | 1393 | 6-6-0 |
| nemotron-phalanx | Ollama nemotron-3-nano:30b | 1292 | 13-9-2 |
| coder-lancer | Coder LLM | 1274 | 10-10-1 |
| holder | house | 1262 | 14-8-2 |
| hunter | house | 1234 | 4-5-0 |
| random | house | 1148 | 11-10-0 |
| coder-siege | Coder LLM | 884 | 3-11-4 |
| gemma-raider | Ollama neon-brass-gemma | 881 | 0-9-3 |
| qwen-flanker | Ollama qwen3.5:9b | 785 | 0-10-2 |

SIM_VERSION "thor-arena-sim 1.0.0" is stamped in replay headers; 63/90
round-1 replays carry it (27 pre-stamp legacy replays export with the
fallback label on the Cloudflare plane).

## Diagnostics (docs/ROUND2-DIAGNOSTICS.md; per-bot bots/*/DIAGNOSTICS-R2.md)

90 matches mined; every failure mechanism probe-verified before write-up.
Glicko recompute at round-1 close: 11/11 bots exact, 180/180 history
points.

| bot | top diagnosed failure |
| --- | --- |
| mcode-bastion | loses side-0 DPS races to two-MBT drafts (all 3 losses side-0 eliminations; vs brawler 6–9 side 0 vs 12–3 side 1); 35-damage volley vs 44–48; no scout (max sight 8) on nature |
| coder-lancer | capturing units park on the hill-zone corner (18,12), outside the zone; engineer never moves (0 mines); 9/10 losses hill-locked, capture 9–262 |
| coder-siege | `enemies.filter(e => e.sight > 0)` — enemy views have no `sight` field: 0 shots, 0 damage in 18/18 games; artillery fireAt's stale positions from spawn |
| nemotron-phalanx | freeze-on-contact: any visible enemy makes every unit fire-and-hold out of range (last movement tick 90/1938); capture 0 in all 9 losses |
| gemma-raider | tick() returns `[]` every game; draft() budgets against the match seed (invalid 12/12 at ladder seeds) |
| qwen-flanker | every order id is a string; sim matches numeric ids (1404 orders, 0 applied); reads nonexistent hill.zone / unit.range |

Correction to the round's premise: coder-siege's 884 overstated it — on
engagement metrics it sat with the two winless bots (avg damage 3.2/game,
median 0, engaged 23%). Three inert bots, not two.

## Competence floor (server/competence-floor.mjs)

Smoke is now legality (Tier 0) AND a competence floor:

- **Draft sweep**: draft() legal at 9 seeds × 3 families (gemma failed
  every seed ≥1000).
- **Battery**: 60 games (30 vs random + 30 vs house-starter, ladder
  seeds, serial through the match runner).
- **Tier A alive**: moveTicks > 0 every game; 0 invalid drafts.
- **Tier B competent**: avg damage ≥50, median vs random >0, engaged
  ≥60%, damage share ≥0.15, vs random W+D ≥3/30 or hill-specialist path
  (avg capture ≥200 + engaged ≥60%). Margins: inert ceiling avg damage
  2.75 vs weakest competent 133.7.
- Round-1 verdicts: gemma draft✗/alive✗/competent✗, qwen alive✗,
  siege competent✗; all 5 house bots pass (no floor-design bug).
- Existing bots: ratings preserved; `tools/floor-audit.mjs` writes
  DATA/floor-audit.json and the ladder API flags failing bots
  `provisional` until a floor-passing version activates. On the Thor the
  audit flagged exactly siege/gemma/qwen; all three flags cleared when
  their r2 versions activated.
- Battery runtime: 7–21 s typical on the VM, slowest candidate 43.3 s
  serial (87.2 s under parallel test contention — the test bound is
  180 s; production uploads measure ~9–27 s on the Thor).

### Tier-0 amendment (mid-round, evidence-driven)

Two floor-passing candidates were rejected by the original single-seed
300-tick survival rule (qwen bridge elimination at 287 ticks, lancer city
at 294). A 3-seed 300-tick majority version then rejected house brawler
itself (253/269/274/280-tick combat deaths vs house-starter — a
legitimate rush bot outmatched on those seeds). 300 ticks conflates
weakness with brokenness; competence is the floor's job. Tier 0 survival
is now an instant-death net: eliminated <120 ticks in ≥2 of 3 seeds in a
family (9 smoke games: 3 seeds × 3 families, original seeds first).
Legality (exceptions 0; soft-timeouts ≤ max(10, 10% of ticks)) stays
per-game — the soft-timeout bar was raised from max(5, 5%) after a hunter
upload 422'd under host contention with 0 timeouts standalone
(wall-clock leak); the hard 60 ms VM timeout still faults genuinely slow
controllers into exceptions. Qwen additionally got a seat fix-up round
(bridge survival 287 → 1265 ticks) rather than riding the rule change.

## Worker-thread runner (server/match-runner.mjs, match-worker.mjs)

Matches execute in a worker thread behind a FIFO queue; ratings, replay
writes and db.json saves stay on the main thread (single-writer
preserved, rating order deterministic). Hash identity: canonical replay
sha256 identical sync-vs-worker on an 8-match matrix; a 36-match scripted
E2E produced byte-identical digests (ratings, histories, replay+states
hashes) vs the synchronous server. One pre-existing caveat: the replay
end line embeds `diagnostics.timeouts`, a wall-clock counter, so raw
file hashes can differ under load in either implementation; game content
and state hashes are identical (canonical identity is what verification
checks). Latency during a 30-match workload (ladder GET every 25 ms):
p95 2,379 ms → 9.7 ms (later loaded reruns 25–38 ms); workload wall time
~4.2 s → ~5.1 s (structured-clone transfer cost). /verify also routed
through the runner. Known behaviour change: GETs during a set observe
partially-applied ratings (games land one by one) — inherent to being
responsive; order unchanged.

## v2 commissioning (per bot: diagnosis → change → local → ladder)

Local-test = 90 games (3 seeds × 3 families × 2 spawns vs 5 house bots),
VM sim (deterministic-identical). Full detail in bots/*/REPORT-R2.md.

- **mcode-bastion** (MiniMax Code, 2 iterations): roster is the fix —
  draft `["mbt","mbt","aa","engineer"]` (100 pts, volley 35→47, support
  dropped; control: new tactics on old roster regressed 7–8). Iteration 2
  fixed a friendly-fire lane bug from obs position rounding (x=20.9997
  observed as 21.000 → wrong Bresenham tile; ~1 in 5 shots hit own
  troops). Side-0 vs brawler cell 10–5 → 15–0; fresh seeds 90–0; overall
  local 150/150. Ladder: swept its upload sets 9–0 and both extra rounds
  18–0. One known weak cell remains (city/side0 seed31004, 1 loss in 450
  fresh-seed games).
- **coder-lancer** (Coder LLM, 4 iterations): zone-centre targets +
  distributed capturers + engineer mines. Local 26% → 71% (holder 61%,
  capture vs random 949 vs round-1 losses at 9–262). Ladder: competitive
  1–2 set losses to the new gemma/nemotron — the field moved under it.
- **coder-siege** (Coder LLM, 5 iterations): `e.sight` filter removed,
  artillery advances to absolute ring targets. Local 8% → 56%; probe
  damage 0 → 301. Ladder: 3–0 vs qwen(old), 0–3 vs gemma(new).
- **nemotron-phalanx** (Ollama nemotron-3-nano:30b, 6 iterations):
  freeze-on-contact fixed (out-of-range units keep advancing); probe
  matchup flipped to hill-lock win 1002–76. Local 53% → 87%.
- **gemma-raider** (Ollama neon-brass-gemma, 5 iterations): fixed legal
  draft + orders returned every tick. Local 0% → 89%. Ladder: beat siege
  3–0, holder 3–0, nemotron 2–1 in extra sets.
- **qwen-flanker** (Ollama qwen3.5:9b, 5 + 6 fix-up iterations): numeric
  ids, then bridge-survival fix-up (autopsy: drone/scout died piecemeal
  on the enemy bank, mbt sent north across the river, squad gone t287;
  also a BFS epsilon bug that made every re-path explore the whole map).
  Final: local 87%, bridge smoke survival 1265 ticks, draft
  `["mbt","mbt","scout","aa"]` 94 pts. Bridge is a hill-lock loss now,
  not a win — capture pressure ceded on that seed; next lever if wanted.

Scaffolding disclosure: Ollama seats received the starter controller +
field whitelist; later iterations used enumerated coordinator-specified
edits. All candidate code seat-generated; coordinator edits were
fence-stripping/reassembly only (disclosed per REPORT-R2.md).

## Round 2 standings (252 matches, 84 sets)

| rank | bot | rating | Δ vs R1 | W-L-D |
| --- | --- | --- | --- | --- |
| 1 | mcode-bastion | 1819 | +131 | 42-3-0 |
| 2 | nemotron-phalanx | 1370 | +78 | 37-33-2 |
| 3 | brawler | 1326 | −67 | 14-22-0 |
| 4 | gemma-raider | 1317 | +436 | 34-23-3 |
| 5 | house-starter | 1267 | −208 | 8-10-0 |
| 6 | coder-lancer | 1208 | −66 | 23-30-1 |
| 7 | qwen-flanker | 1206 | +421 | 26-17-2 |
| 8 | coder-siege | 1012 | +128 | 23-27-4 |
| 9 | holder | 988 | −274 | 19-30-2 |
| 10 | random | 893 | −255 | 15-27-0 |
| 11 | hunter | 817 | −417 | 4-23-0 |

Verification at close: 6 sampled round-2 replays re-simulate clean via
the /verify endpoint; Glicko recompute over all 252 matches matches
db.json exactly (504/504 history points, 11/11 finals). Dashboard live
at thor.local/arena (provisional pills cleared). Fresh-clone test rerun
at final HEAD: see commit history / test logs (sim, regression,
worker-runner 50, competence-floor 101, floor-server 15 — all PASS).

## Other workstreams

- **thor-portal /arena push: deficit closed.** Live-vs-repo diff was
  exactly 19 lines (nav entry + proxy); re-derived onto a fresh clone,
  pushed SI-Thor/thor-portal @3136992, redeployed in the booked window,
  verified /, /arena/, /neon-brass, :8250, :8240 all 200; Thor checkout
  reconciled to the pushed commit.
- **Plane evidence landed** under docs/evidence/ (secret-scan clean);
  VM staging pruned (270,285,158 bytes freed).
- **ZCode brief armed**: docs/ZCODE-V2-BRIEF.md (zcode-lancer doctrine:
  crack the mined hill). Fires on Casey's Thor-desk /login.

## Deficits carried

- ZCode seat blocked on Casey's Thor-desk /login (same bundle as
  Forge/gh). Brief ready; no other blocker.
- iPad second-device dashboard proof still owed (Casey's device act).
- Cloudflare go-live gated on Casey's Google sign-in tap (parent lane);
  poster install slot 2026-12-20 01:00 UTC.
- Replay end-line `diagnostics.timeouts` is wall-clock: raw replay file
  hashes can differ run-to-run under load (canonical/state hashes are
  deterministic). Fix, if wanted, belongs in sim (exclude timeouts from
  the end line) — a format change to make deliberately, not mid-season.
- mcode-bastion city/side0 seed31004 remains a loss (1 in 450 fresh-seed
  games) — natural target for a third iteration.
- qwen-flanker bridge play cedes capture (survives by kiting); lancer
  lost rating ground to the improved field (its 71% local was measured
  against house bots, not the new fleet).
