# coder-siege — Round-4 report (Coder seat)

Candidate: **`~/arena-r4/candidates/coder-siege.js`** (= `r4-v10.js`, md5 `e80a85ec96cea822f804740d8020408a`). Authored by the Thor Coder LLM (Qwen3-Coder-30B-A3B-Instruct, :8001) over 10 generations (v3/v5/v6/v7 line rejected — see table). No uploads, no git. Coordinator-side code edits: none — fence-stripping only (r2-gen/r2-gen-stream clean()). Specs used enumerated coordinator-specified edits (disclosed below).

## Diagnosis (measured on r4 field, tuning seeds 940000)
r3 baseline: **61.6%** (122W-76L, 198g). Holes vs the r4 field (stronger than r3 field): nemotron-phalanx 5.6% cap 104v878, gemma-raider 5.6% cap 88v893, qwen-flanker 33.3% cap 10v780, mcode-bastion 0% cap 34v1001. Traces: we enter the zone first (zoneT 60-61 vs 99-107) but capture only the scout-only window (~40): first death ~tick 105-125, all capturers die (deaths 3.0-3.3, zoneTicks ~170-210 vs opp 600+). Their 4-ground-unit squads (2mbt+aa+engineer, 410 hp in zone, mines) outlast our 305 hp while the r3 gun stayed silent into contested zones (splash-safety 1.8) and MBTs retreated home at low hp. Damage was at parity (~300v315) — shells fine, zone presence collapsed. Timeout-reason games at baseline: 11/198.

## Seat changes (v10)
- Draft `["mbt","scout","mbt","artillery"]` (100) — engineer-draft variants (v7/v9) measured worse and were rejected.
- Gun splash-centroid aiming: candidate tiles from predicted enemy positions (velocity lead, flight=round(dist)); score = enemy splash sum (22/11) − 1.3× friendly splash sum; fire if >0. Ring 6.0 own-side. Denial shelling when foeCap rising & capIn=0, plus contested denial (contestedTicks>=80, front tile >=1.6 from friendlies).
- Gun contest: if no other friendly ground in zone and foeCap>ourCap and tick>200, gun enters own-half zone tile (presence blocks); all-others-dead → centreTile.
- Adaptive positioning: foeIn<=2 → MBTs front-half tiles; foeIn>=3 → own-half tiles (splash setup vs mass). Stable goals (hold still; avoids triggering enemy mines). Scout races centreTile pre-130, then max-min-distance ownHalf tile.
- Focus: light-first in-zone (hp×0.8 for light armour), recomputed each tick; finisher (light hp<=45) unless focus hp<=30; fire fallback to in-range enemy.
- Rotation swap: MBT hp<50% → backCentre while fresh MBT holds frontCentre. Endgame tick>=4000 conversion; ourCap>=850 stay.

## Iterations (tuning 940000, 198g unless noted)
| Iter | Result |
|---|---|
| r3 baseline | 61.6%; nemotron 5.6 cap104, gemma 5.6, qwen 33.3 cap10, bastion 0 cap34, timeouts 11 |
| r4-v1 | 65.2%; contest-mass + gun-into-zone + endgame. nemotron still 5.6, qwen 44.4 |
| r4-v2 | 63.1%; splash-centroid + own-half + light-first. nemotron 61.1, qwen 22.2, brawler 55.6 |
| r4-v3/v3b/v3c/v3d/v3e | engineer draft; generation truncated (7000-token cap), brace-repair reproductions failed — rejected, no battery |
| r4-v4 | truncated at 23115 chars (finish=length) — rejected |
| r4-v5 | fresh compact write: syntax/API errors — rejected |
| r4-v6 | missing pickFocus/stickyFocus (ex 9900) — rejected |
| r4-v7 | v6+focus repair, engineer draft: 34.3% — rejected (1-MBT draft lacks trade power) |
| r4-v8 | 66.7%; adaptive positioning + stable goals + gun contest. nemotron 72.2, gemma 16.7 cap199, qwen 33.3, timeouts 2, ex 0. Held-out 63.3%, nemotron 50% |
| r4-v9 | v8 + engineer draft: 36.9% — rejected |
| **r4-v10** | **70.2%; ring 6.0 + rotation swap + contested denial + scout race. gemma 38.9 cap307, nemotron 61.1, brawler 77.8, timeouts 1, ex 0** |

## Acceptance bars
1. Tuning ≥ baseline+3 (≥64.6%): **70.2% ✓** (139W-59L)
2. Held-out (950000) vs nemotron-phalanx ≥35%: **56.7% ✓** (17-13, 30g; held-out overall 68.5%)
3. Vs bastion (tuning): avgCapture ≥300 OR ≥1 win in 18: **MISS** — 0/18, avgCapture 35.8 (see Deficits)
4. Timeout-reason games ≤15/198: **1 ✓** (hill_locked 83, elimination 114, timeout 1)
Fault-free: exceptions 0, timeouts 0 in both tuning and held-out batteries — no isolated reruns needed.

## Baseline vs candidate (named cells, tuning 940000)
| Cell | r3 baseline | v10 |
|---|---|---|
| overall | 61.6% | 70.2% |
| nemotron-phalanx | 5.6% cap104v878 | 61.1% cap599v314 |
| gemma-raider | 5.6% cap88v893 | 38.9% cap307v132 |
| qwen-flanker | 33.3% cap10v780 | 27.8% cap3v220 |
| mcode-bastion | 0% cap34v1001 | 0% cap36v551 |
| brawler | 61.1% | 77.8% |
| coder-lancer | 94.4% | 94.4% |
| hunter-apex | 88.9% | 77.8% |
Held-out (950000, 330g): overall 68.5%; nemotron 56.7% cap538v315; gemma 40.0% cap393v114; qwen 26.7% cap4v369; bastion 0% cap37v526.

## Scaffolding disclosure
Specs were game-facts header + base code verbatim + diagnosis + enumerated edits (spec-v1/v2/v3/v6/v8/v9/v10 in this directory). Seat wrote all code; coordinator edits fence-stripping only. Generation switched to r2-gen-stream.mjs mid-round per coordinator note (non-streaming fetch timeouts under GPU contention). Two repair generations (v3b-v3e brace fixes, v7 focus-method insertion) quoted measured errors verbatim.

## Deficits
- **Bastion bar missed (evidence across variants):** avgCapture vs mcode-bastion — baseline 33.6, v1 ~35, v2 35.7, v7 32.6, v8 35.7, v9 33.7, v10 35.8; 0 wins in every variant (18g each). The ~36 cap is exactly the scout-only scoring window (tick 60→103 at 1/tick): MBTs arrive ~tick 110 (speed-bound), bastion 4-ground mass + mines then wins the zone fight (our deaths 3.3 vs oppDeaths 1.9, zoneTicks 175 vs 540). No variant won a single zone fight vs bastion; oppCapture fell 1001→551 (v10 forces eliminations/timeouts instead of locks) but our capture never rose. The artillery identity (3 capturers, 305 hp) cannot out-trade bastion r3 410 hp + rotation + mines in a 4x4 zone; engineer-draft attempts to add a 4th capturer + mines (v7 34.3%, v9 36.9%) lost more firepower than the mines returned.
- qwen-flanker 27.8% cap 3: qwen arrives tick 61 with us; fight is lost on trades (oppDeaths 2.9 vs deaths 2.8, zoneTicks 199v592) — last-capturer-standing goes to qwen. Gun-contest extended games (oppCap 780→220) but did not flip wins.
- hunter-apex regressed 88.9%→77.8% tuning (held-out 86.7%).
- Generation fragility: 5 of 10 generations were lost to output-length truncation or dropped methods under compression pressure (v3-v7); the seat reproduces defective files verbatim when asked to repair by reproduction — fresh enumerated-edit generations (v8, v10) were the reliable path.

## Coordinator verification (2026-12-20)

Independent rerun via r4-coord-verify.sh on the staged candidate
(md5 e80a85ec96cea822f804740d8020408a = r4-v10): tuning 139-59
(70.2%), ex0/to0 - exact. Held-out 225-105 in the coord battery
vs 226-104 seat-measured: one flipped game (hunter-apex city s1
seed 2161607) reran isolated 3x as W t325 ex0, matching the seat
measurement; the coord-battery L t1333 was a load artifact with
no recorded fault. Fault-free held-out: 226-104 (68.5%), vs
nemotron-phalanx 17/30 (56.7%), vs mcode-bastion 0/30 avgCap
36.9. Bars: tuning >= baseline+3 PASS (70.2 vs 64.6); held-out
nemotron >= 35% PASS; timeout-by-cap <= 15/198 PASS (1 timeout
reason tuning, 0 tick_cap losses); bastion contest (avgCap
>= 300 or >= 1 win) MISS - avgCap 35.8 tuning / 36.9 held-out,
0 wins across all variants (v2 35.7, v8 35.7, v10 35.8): the
artillery identity cannot sustain zone presence against bastion
r3's hill lock. Accepted-with-evidence; the bastion bar is
recorded as a miss and carried to round 5.
