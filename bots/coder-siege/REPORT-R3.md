# coder-siege — Round-3 report (Coder seat)

Candidate: **`bots/coder-siege/r3-candidate.js`** (= `r3-v6.js`). Authored by the Thor Coder LLM (Qwen3-Coder-30B-A3B-Instruct, :8001) over 6 measured generations. No uploads, no git. Coordinator-side code edits: none — fence-stripping only. Specs used enumerated coordinator-specified edits (disclosed below).

## Diagnosis (verified on battery seeds)
R2 siege (36.1% coordinator baseline, load-contaminated; clean signals): vs qwen 5.6% cap 64v932, vs lancer 0% cap 7v971, vs gemma 16.7% cap 211v834, vs bastion 0% cap 34v1000 dmg 317v150 — shells fine, contests nothing. Two artillery + 2 capturers: fast squads lock the hill while guns shell from a ring; gun never prioritized zone occupants, never denied unseen capture.

## Seat changes (v6; v5 + anchor-holds-frontCentre + screen contest-step)
- Draft `["mbt","scout","mbt","artillery"]` (100): one gun + two MBTs + scout (3 capturers, real screen); scout at draft index 1 for centre-row spawn.
- Early contest: scout entry-first (ownEntry tile → centreTile), anchor frontCentre, screen intercept/closing; median firstZoneTick 60–61.
- Gun: absolute ring tile 8.5 own-side of centre (pure function of side+map, anti-drift), retreat if enemy ground <5.
- Gun targeting: (a) in-zone enemy lowest hp with velocity lead, (b) lowest-hp in 4–11, (c) last-known <120t, (d) denial shelling of zone tiles (enemy-side first) when foeCap rising and no friendly in zone. Splash safety: skip if friendly <1.8 of target tile unless target hp<30 and nearest friendly hp>60.
- Sticky focus for MBTs, rotation (back 40%, retreat 25%/lead>150), endgame contest at foeCap≥800.
- Perf: passGrid cache + Int32Array BFS + repath throttle (scout faster cadence).

## Iterations
| Iter | Result |
|---|---|
| r3-v1 | Inert: move orders as {x,y} objects, fire as object — sim ignored all orders (0 dmg) |
| r3-v2 | Forfeit tick 53: bare `d2` in pickFocus |
| r3-v3 | Forfeit tick 53: `this.inZ` undefined (local defined after use) |
| r3-v4 | Alive: targeted 52.8%; gemma 66.7 cap730, qwen 44.4 cap411, combined 55.6%; firstZoneTick 99v60 FAIL |
| **r3-v5** | **Timing fixed (60–61v60–62); field 61.1%; gemma+qwen 44.4%; qwen cap 322** |
| **r3-v6** | **Anchor holds frontCentre, screen contest-steps: field 62.8%; gemma+qwen 47.2%; lancer 44.4% (v5 16.7); clean ex1 load-fault (isolated rerun ex0)** |

## Candidate numbers (field battery 180g, seeds 3, seed-base 910000, --trace; clean rerun)
Overall **62.8%** (113W-67L; baseline 36.1, target ≥41.1 ✓).
- vs gemma+qwen combined **47.2%** (17/36; target ≥40 ✓; baseline 11.1) — gemma 44.4% (8-10), qwen 50.0% (9-9)
- Median firstZoneTick: gemma **61v61**, qwen **60v62** (target ≤ opp+20 ✓)
- avgCapture: gemma **461**, qwen **363** (target ≥300 ✓)
- Floor: vs random avgDmg 286 engaged 18/18; vs house-starter avgDmg 308 engaged 18/18 ✓
- Exceptions: 1 in clean battery (qwen nature s1 seed 1773171; isolated rerun: ex0, no slow ticks — load-induced hard-timeout fault, not a code throw; same for the 6 in the first v6 battery, probed seed ex0). Draft legal (100 pts).
- Other cells: hs 100%, holder 100%, random 100%, hunter 100%, brawler 55.6%, nemotron 33.3%, lancer 44.4%, bastion 0%.

## Scaffolding disclosure
V1 spec gave exact structure (helpers, tick flow, gun priorities) after r2 seat fragility; v2–v4 were enumerated surgical fixes quoting measured errors (order formats, d2 alias, inZ scope). Seat wrote all code; coordinator edits fence-stripping only.

## Deficits
- Bastion 0/18 cap 35v1000 (shells at damage parity 314v315, contests nothing vs bastion's lock speed).
- Lancer-r2 44.4% (recovered from v5's 16.7% by anchor-hold; v4's 66.7% was on targeted seeds).
- Long games: avgTicks 1434, 27 timeouts-by-cap (score decisions at 6000) — gun denial stalls some locks into score decisions.

## Coordinator verification (2026-12-20)

Independent rerun of the field battery (seeds 3, seed-base 910000, --trace): **62.2% (112W-68L), to147 ex5** under parallel VM load (seat's clean rerun: 62.8%, to2 ex1 with the single exception probed isolated to ex0 — load-induced hard-timeout faults, not code throws; the Thor upload gate arbitrates tick cost). Targeted criteria all met in the coordinator run: vs gemma+qwen 44.4% combined, median firstZoneTick 61v61 / 61v62, avgCapture 461 / 363. vs bastion 0/18 at damage parity (287v317) remains the wall. Raw JSON: `r3-coord-field.json`. Verdict: accepted for round 3.

## Coordinator held-out guard (2026-12-20)

Seeds 5, seed-base 920000, 300 games: **61.3%** (tuning set 62.2%). No seed-tuning. Raw JSON: `r3-coord-heldout.json`.
