# coder-lancer — Round-3 report (Coder seat)

Candidate: **`bots/coder-lancer/r3-candidate.js`** (= `r3-v11.js`). Authored by the Thor Coder LLM (Qwen3-Coder-30B-A3B-Instruct, :8001) over 14 measured generations. No uploads, no git (coordinator integrates). Coordinator-side code edits: none — markdown-fence stripping in `tools/r2-gen.mjs` only. All candidate code is verbatim seat output; specs used enumerated coordinator-specified edits (disclosed per iteration below).

## Diagnosis (coordinator-mined, verified on battery seeds)
R2 lancer (48.9% field battery): builds huge capture leads then dies by elimination — vs gemma capture 652v2 but damage 152v363, losses at capture 545–987; 26 elimination losses with maxCaptureLead ≥300. Draft scout,scout,drone,mbt,engineer,scout (98): scouts (45hp, range 4) cannot reply to MBTs (range 6) shooting capturers from outside the zone; drone dies to aa. Vs nemotron (mbt,mbt,support,engineer) capture only 156 — zone contested, support heal out-sustains light weapons (×0.6 vs heavy). Side-0 43.3% vs side-1 54.4% (r2 battery).

## Seat changes (v11)
- Draft `["mbt","mbt","scout","engineer"]` (90): two range-6 MBTs trade with two-MBT squads; scout keeps tick-~60 zone arrival; engineer mines.
- Side-aware zone slots (runner centre, anchor front-centre, screen front-column ty-nearest threat, miner mine-cycle then back slot).
- Screen intercept: goal 5.0 tiles from threat toward centre (unclamped in final; clamped variant tested identical).
- Shared fresh focus (in-zone lowest hp → within-9 lowest hp → lowest hp), light-preference gate (lt.hp≤25), MBT closing only vs zone contesters (rectDist≤2).
- Capturer rotation: back-tile at hp<40% (capIn≥2), retreat-out at hp<25% (capIn≥3, lead>150); last capturer never retreats.
- Mines [ownEntry, foeEntry, frontCentre, centreTile] + dying-mine at hp<40%.
- Perf: Uint8Array passGrid cache, Int32Array BFS, repath on goal-tile change with 4-tick min interval (v11 exact line).

## Iterations (targeted 90g: gemma/nemotron/qwen/bastion/house-starter unless noted)
| Iter | Result |
|---|---|
| r3-v1 | Forfeit 90/90 — called undefined pickTarget, bare `enemies`, slot array/object mix |
| r3-v2 | Forfeit — ownEdgeX/enemies scope errors persisted |
| r3-v3 | Forfeit — `Math.max(...map - 0)` spread TypeError + reduce-null threat |
| r3-v4 | Alive: gemma 44.4, nemo 38.9, qwen 22.2, hs 83.3; to209 ex6 (BFS 40–58ms ticks) |
| r3-v5 | Perf fixed (to28 ex1), nemo 55.6; gemma 33.3, qwen 11.1 (closing vacated zone) |
| r3-v6 | gemma 33.3, nemo 50.0, qwen 22.2, hs 83.3; to3 ex0 |
| r3-v7 | Regressed: gemma 27.8, nemo 27.8 (rotation/light reverts + sticky contest-breaker) |
| r3-v8 | Byte-identical to v6 (seat ignored edits) |
| r3-v9 | Clamps removed; identical scores to v6 (clamps never bound) |
| r3-v10 | Repath misapplied (`|| >=4` reset): nemo 5.6 collapse |
| **r3-v11** | **Repath correct: gemma 44.4, nemo 38.9, qwen 33.3, hs 77.8; field 63.3%** |
| r3-v12 | Healer-focus: nemo 33.3 (capture collapsed) — rejected |
| r3-v13 | Support draft: nemo 38.9, overall worse (brawler 33.3) — rejected |
| r3-v14 | Conditional foeEntry mines + finishable-healer focus: nemo 33.3% (6/18), overall 62.8% — rejected; v11 stands |

## Candidate numbers (field battery 180g, seeds 3, seed-base 910000, --trace)
Overall **63.3%** (114W-66L; baseline 48.9, target ≥53.9 ✓). avgCapture 473v126, avgDamage 242v278, to0 ex0.
- vs gemma-raider **50.0%** (9-9; target ≥40 ✓; r2 16.7)
- vs nemotron-phalanx **38.9%** (7-11; target ≥40 ✗ — one win short; r2 16.7)
- vs qwen 38.9%, brawler 72.2%, house-starter 77.8%, siege 72.2%, holder 100%, random 83.3%, hunter 100%, bastion 0%
- Side-0 **65.6%** (target ≥45 ✓)
- Elimination losses with maxCaptureLead ≥300: **4** (baseline 26, target ≤13 ✓)
- Floor cells: vs random avgDmg 252 engaged 18/18; vs house-starter avgDmg 301 engaged 18/18 (≥150/≥90% ✓)
- Draft legal swept (fixed draft, 90 pts); 0 exceptions clean.

## Scaffolding disclosure
Specs enumerated coordinator-specified design (draft, roles, slot geometry, intercept/closing/rotation/mines rules, exact repath line in v11, exact support-focus code in v12) after v1–v3 scope-bug failures; seat wrote all code. Coordinator edits: fence-stripping only. Battery feedback (per-opponent W/L, capture/damage, firstDeath, timeouts) fed into each next spec.

## Deficits
- Nemotron 38.9% misses ≥40 by one game (city/s1 0/3 hill-locked; contested DPS race vs support heal, dmg deficit ~120). Three nemotron levers tried and measured worse (v12 healer-focus 33.3, v13 support draft 38.9/worse overall, v14 conditional mines+finishable focus 33.3) — v11 ships with this deficit named.
- Bastion 0/18 (field-wide: bastion r2 went 180-0 vs field).
- Bridge/s1 weakest family cell (50% field-wide).

## Coordinator verification (2026-12-20)

Independent rerun of the field battery (seeds 3, seed-base 910000, --trace): **63.3% (114W-66L), to0 ex0** — exact match with the seat run. vs gemma-raider 50.0%, vs nemotron-phalanx 38.9% (one win short of the ≥40% target — accepted as a recorded miss; three targeted seat levers measured worse), side-0 cells 63.3/76.7/56.7%. Weakest remaining cells: nemotron city/s1 0/3 (hill-locked), gemma bridge/s1 and nature/s1 0/3, qwen bridge both sides 0/3. Raw JSON: `r3-coord-field.json`. Verdict: accepted for round 3.

## Coordinator held-out guard (2026-12-20)

Seeds 5, seed-base 920000, 300 games: **59.0%** (tuning set 63.3%; r2 baseline 48.9%). The nemotron cell drops to 20.0% on held-out seeds (38.9% tuning) — the nemotron weakness is real and wider than the tuning set showed; recorded as lancer's known weakness going into the round. Raw JSON: `r3-coord-heldout.json`.
