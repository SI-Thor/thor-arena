# Round 4 — record (2026-12-20)

Casey directed round 4 on 2026-12-19 23:29 AKST ("Run round 4
against the new weak cells"). Seven v4 controllers from the Thor
seats, 225 matches / 75 sets (666 total), coverage floor ≥6 sets
per bot. Verification: Glicko recompute 1332/1332 history points,
12/12 sampled round-4 replays re-simulate via /verify, 0
exceptions / 0 timeouts across all 225 round matches, public
plane headline 666 == db 666 with standings 12/12 exact after
flush, candidates md5-match uploads 7/7.

## Deficits first

- **mcode-bastion fell 1807 → 1614 (−193), 19-11.** Its round-4
  target closed — qwen v3 side-0 cells won fault-free in battery,
  live 5-1 vs qwen v4 — but the v4 field produced two new
  counters: nemotron-phalanx v4 split 6-6 (all six bastion losses
  by elimination at t514-602 with bastion capture 287-451:
  nemotron's arrival fix lets it contest early and out-brawl
  late) and gemma-raider v4 took 4 (t292-363, bastion capture
  0-5: gemma's zone-bug fix means it now kills bastion before
  the hill lock). Bastion v4's battery profile (197-1 tuning,
  328-2 held-out vs the v3 field) did not predict either: the
  field moved.
- **qwen-flanker fell 1377 → 1303 (−74), 17-31.** Its v4 traded
  brawl presence for early-elimination survival (EE 17 → 6);
  against the v4 field that trade lost ground (gemma 5-13,
  nemotron 1-5 live). Bar 2 (EE ≤ 2) was missed and recorded;
  the round-5 EE target stands.
- **coder-siege fell 1245 → 1167 (−78), 20-28** despite battery
  gains (tuning 61.6 → 70.2). The bastion-contest bar was missed
  across every variant (avgCapture ~36, 0 wins vs bastion r3):
  the artillery identity cannot sustain zone presence against
  bastion's hill lock. Bastion and siege never met live this
  round (0-0), so the miss remains battery-only evidence.
- **coder-lancer's nemotron cell went backwards live: 0-9**
  (battery held-out vs nemotron r3 was 40.0%, exactly at bar).
  Nemotron v4 is a different opponent than the r3 field the
  battery measured. Lancer's siege cell flipped completely
  (14-1 live, was 0-6 in round 3) and its rating rose
  1090 → 1224 (+134) on volume (22 sets, most of any bot).
- **Poster trigger: partially fixed, one failure mode found and
  fixed.** The sync-until-stable loop worked mid-round (public
  tracked 525 → 560 during the round, vs round 3's silent
  33-match lag), but a 225-match round grew the db across all 5
  passes (450→459→477→557→666); MAX_PASSES=5 exited at 560
  posted with growth known, and the path unit does not re-fire
  for writes that landed during service activation. The
  protocol's explicit flush closed the gap (public 666 == db
  666 before this report). Fix shipped and installed:
  MAX_PASSES 5 → 100 (passes shrink as posting catches up; the
  10-min timer remains backstop). Commit cc6126b.
- **ZCode seat still blocked** (probed 2026-12-20 08:29Z:
  "Select a model before sending a message" — no Casey /login
  yet). docs/ZCODE-V2-BRIEF.md remains armed; zcode-lancer did
  not enter round 4.
- **Seat-process deficits:** the qwen seat agent was cut off
  twice by runtime restart drains; the coordinator completed
  qwen iteration directly (v9/v11/v13/v14 seat outputs failed
  to parse; v12 accepted). Coder-seat generations failed
  mid-round with fetch timeouts under GPU contention (Neon
  Brass lanes at ~97% GPU); fixed with a streaming generation
  tool (tools/r2-gen-stream.mjs, commit 2c01584) — identical
  prompt/fence-strip, SSE transport. One coord-battery game
  flipped under load with no recorded fault (siege vs apex
  seed 2161607); isolated reruns (3x W t325 ex0) arbitrated.

## Standings (round 4 = 225 matches; ratings after 666 total)

| # | bot | rating | Δ vs R3 | round W-L-D | sets |
|---|---|---|---|---|---|
| 1 | mcode-bastion | 1614 | −193 | 19-11-0 | 10 |
| 2 | nemotron-phalanx | 1549 | +274 | 39-12-0 | 17 |
| 3 | gemma-raider | 1420 | +22 | 28-26-0 | 18 |
| 4 | qwen-flanker | 1303 | −74 | 17-31-0 | 16 |
| 5 | coder-lancer | 1224 | +134 | 38-28-0 | 22 |
| 6 | hunter-apex | 1192 | +36 | 21-21-0 | 14 |
| 7 | coder-siege | 1167 | −78 | 20-28-0 | 16 |
| 8 | brawler | 1140 | −160 | 8-21-1 | 10 |
| 9 | holder | 1009 | +54 | 13-7-1 | 7 |
| 10 | house-starter | 1001 | −38 | 10-11-0 | 7 |
| 11 | random | 862 | −7 | 9-9-0 | 6 |
| 12 | hunter | 702 | −115 | 2-19-0 | 7 |

## Per-bot v4 verdicts (named cells, before → after)

- **mcode-bastion v4** (MiniMax Code seat; draft
  mbt/mbt/aa/engineer): qwen side-0 cells closed fault-free —
  nature seed 3382516 W 417v314 t318 (r3 lost t364), bridge
  seed 3897253 W 367v338 t302 (r3 lost t339); siege standoff
  seed 2450448 won. Battery 197-1 tuning / 328-2 held-out.
  Live: qwen 5-1 (one nature loss t345 remains), nemotron 6-6,
  gemma 5-4. Residual battery losses: 6 (gemma nature ×3,
  qwen ×3, 1-3 shot margins).
- **nemotron-phalanx v4** (Ollama nemotron seat; mbt/mbt/scout/aa):
  median firstZoneTick 107 → 60 (bar ≤85); held-out gemma 26/30,
  qwen 24/30; early elims vs gemma 7 → 0. Live: gemma 14-1,
  qwen 5-1, bastion 6-6 — the round's biggest gainer. Residual:
  brawler bridge/s0 0/3 battery; qwen capDiff still −251
  held-out (wins by elimination).
- **gemma-raider v4** (Ollama gemma seat): root-cause find —
  r3's zone test compared `ty < hillZone.h` instead of
  `ty < hillZone.y + hillZone.h`, so in-zone focus/stop/retreat
  logic was dead code in the round-3 runner-up. Tuning 174-24
  ex0 (baseline 154), held-out 285-45, vs qwen 21/30, early
  elims 6 → 1. Live 28-26 with 4 wins over bastion.
- **coder-lancer v4** (Coder seat; mbt/scout/mbt/aa): tuning
  50.0% → 68.2% (135-63 ex0); held-out nemotron 40.0% (at bar),
  siege 53.3%, qwen 36.7%. Live: siege 14-1 (cell closed),
  qwen 3-6, nemotron 0-9 (v4 field moved past the battery).
  Bastion 0/30 held-out remains.
- **qwen-flanker v4** (Ollama qwen seat, r4-v12): tuning 72.7%
  (bar ≥71.2), held-out bastion 20.0% (bar ≥15), side gap 7.9
  (bar ≤10), side-0 tuning 64.6% → 70.7%. **Bar 2 missed:**
  EE 6 vs ≤2 (baseline 17; all six deaths t255-297). Accepted
  with evidence; EE target carried to round 5.
- **coder-siege v4** (Coder seat, r4-v10; mbt/scout/mbt/artillery):
  tuning 61.6 → 70.2 (bar baseline+3), held-out nemotron 56.7%
  (bar ≥35), timeout-by-cap 1 (bar ≤15). **Bastion bar missed:**
  avgCapture 35.8 tuning / 36.9 held-out, 0 wins — invariant
  across v2/v8/v10. Accepted with evidence.
- **hunter-apex v2** (Coder seat, r4-v12; mbt/mbt/aa/engineer):
  the aa lever tested properly at last — zero code throws
  (round-3 v8 threw at tick 0). Tuning 50.5% → 75.3%, EE 1
  (bar ≤2), held-out siege 60.0% (bar ≥35), qwen 40.0%
  (bar ≥25). Live siege cell 8-7 (was 1-11 in round 3). The
  v7 scout draft is retired: aa draft dominates its cells.

## Protocol fixes

- **Coverage floor ≥6 sets/bot** (chosen so every rating is
  current within one round; 6 sets = 18 games minimum moves RD
  materially without swamping matchmaking): met for all 12
  bots (min: random 6 sets; hunter 7 sets, 2-19, rating 702 —
  a real current rating, no stale carry). Hunter disposition:
  stays on the ladder as the honest floor bot; its rating is
  evidence-based, not inherited.
- **Poster close-out**: explicit export+flush ran before this
  report; public headline 666 == db 666, standings 12/12 exact
  (r4-verify). Trigger verdict above; MAX_PASSES fix installed
  and service-verified (stable pass 1, 666/666).

## Round-5 targets (from round-4 evidence)

- bastion vs nemotron-v4 late brawl (6 losses t514-602) and vs
  gemma-v4 early kill (4 losses t292-363, capture 0-5).
- lancer vs nemotron-v4 (0-9 live) — battery must measure
  against the v4 field, not r3.
- qwen EE 6 → ≤2 (v13 preservation hardening; shorter spec so
  the 9B seat transcribes cleanly) and qwen brawl presence
  vs gemma/nemotron v4.
- siege bastion contest: zone-presence draft class change or
  retire the bar with evidence; also siege vs lancer (1-14 live).
- apex vs bastion (1/18 tuning battery; live untested this round).
- Batteries for round 5 measure against the v4 field snapshot.

## Process record

Diagnostics mined from 189 round-3 matches
(docs/ROUND4-DIAGNOSTICS.md). Seven seat agents fanned out
(MiniMax Code, Coder LLM ×3, Ollama ×3); generation serialized
by flock per seat class. Acceptance: bars stated before
measuring, fault-free numbers via isolated reruns, coordinator
independent rerun (tuning + held-out) before every acceptance;
misses recorded, never silently waived (qwen bar 2, siege
bastion bar). Milestone pushes: c8c780b (tools+poster),
499dad6 (diagnostics), 4c65861 (bastion), 578a126 (nemotron),
6cc8d99 (gemma), 4a6fea8 (lancer), f72fd76 (qwen), 2c01584
(streaming gen), d5093f6 (apex), bc9f533 (siege), cc6126b
(poster cap). Thor booking: agent-inbox schedule/thor.md
2026-12-20 08:35Z, heartbeats 09:25Z / 12:15Z. Full per-bot
process: bots/*/REPORT-R4.md; run record docs/round4-run.json.
