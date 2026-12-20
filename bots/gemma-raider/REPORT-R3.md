# gemma-raider — Round-3 report (Ollama neon-brass-gemma seat)

Candidate: `bots/gemma-raider/r3-candidate.js` (= r3-v17). Not uploaded, no git operations (coordinator integrates).

## Diagnosis (verified against coordinator baseline battery, seeds 3 / seed-base 910000, 180 games)

Round-2 baseline: 119 pts (66.1%), 54 of 61 losses hill_locked. Vs coder-lancer 13/18 but capture 0.4v658.9 (wins by elimination after lancer banks capture), vs mcode-bastion 0/18 capDiff −932, vs house-starter capDiff −387, vs nemotron 10/18 capDiff −368. Gemma deals field-best-class damage (276 avg) yet loses capture in most matchups. Root causes in r2 code: stop-to-shoot outside the zone (units halt short of the zone and shoot while the enemy captures); engineer mines only in-zone; unconditional <30% retreat (abandons zone as last capturer); slow repath (15 ticks, stride 2).

## Seat changes (seat-generated on Thor Ollama, think:false, temp 0.4; ctx 8192 after the 16384 runner reload starved behind fleet memory contention — spec trimmed to fit)

- **Stop-to-shoot only inside the zone**; outside, always advance into the contest.
- **Side-aware slots**: MBTs front column rows 0.5/3.5, rear unit (scout, later aa) at rear column row 2.5, engineer cycles enemy entry tiles.
- **Entry mining**: engineer mines all four front-column rows + two outside entry tiles (6 mines), contest-mass fallback to a front slot at capture deficit > 500.
- **Retreat guard**: in-zone unit retreats only while ≥4 friendly capturers are in the zone (never thins the contest).
- **Kill-order focus fire**: in-zone first; soft bonuses aa 500, scout 300, artillery/engineer/support 250.
- **Pathing**: repath >5 ticks, stride 4, compact BFS. Near-edge slot column (rearX) for fastest zone entry; side-1 rearX off-by-one found by state trace and fixed.
- **Draft (final)**: `["mbt","mbt","aa","engineer"]` (100). The scout draft (v15/v16) reached the zone at tick ~60 but died to lancer's scout swarm; the aa (80 hp, range 7) survives the contest and outranges swarm scouts.

## Iterations (180-game field battery each unless noted; seeds 3, seed-base 910000, --trace)

| Iter | Outcome |
|---|---|
| r2 baseline | 119 pts, hillLock 54, lancer capDiff −658 |
| r3-v1 | Truncated mid-BFS, pathfinder creation dropped — unusable |
| r3-v2 | hillZone init dropped — tick-0 throw, 0 pts |
| r3-v3/v4 | BFS truncated again (seat output ends ~2400 tokens) |
| r3-v5 | Compact-base rewrite plays: 101 pts, hillLock 0, lancer capDiff −4 — capture race fixed, but 5-unit scout draft dies by elimination |
| r3-v6 | 2-MBT draft + Dijkstra: 112 pts, hillLock 0; Dijkstra arrived later (city firstZone 82) |
| r3-v7 | Duplicate `const target` — syntax error |
| r3-v8 | BFS parent.set dropped — forfeit 180/180 |
| skeleton v9 (coordinator-integrated: v8 + parent.set + retreat) | 130 pts, hillLock 27, lancer capDiff −377 |
| r3-v9/v10/v11 | Seat edits applied but `unit.y]]` syntax error reintroduced 3× |
| skeleton v12/v13 (fire block restored after v12 collapse to 25) | 131 pts, hillLock 34 |
| skeleton v14 (+ aa500/scout300/contest@500) | 134 pts, hillLock 33, lancer capDiff −360 |
| r3-v14 | MBT centre rows: 101 pts (regressed; edge rows restored) |
| r3-v15 | Full-front mining: 132 pts, hillLock 31, lancer capDiff −352 |
| r3-v16 | Retreat guard ≥4: 133 pts, hillLock 30, lancer capDiff −352 (deaths, not retreats, thin the contest) |
| r3-v17 = candidate | aa draft: **143 pts**, hillLock 17, lancer 17/18 capDiff −123 |

## Acceptance (candidate battery `r3-candidate-battery.json`)

- Overall 143 ≥ 119+3 ✓
- Hill-lock losses 17 vs baseline 54 = −69% ≥ 40% cut ✓
- Vs coder-lancer 17/18 = 94% ≥ 50% ✓, capture diff −123 ≥ −200 ✓ (from −658)
- Vs nemotron-phalanx 18/18 = 100% ≥ 50% ✓
- Median firstZoneTick improvement ≥10 in nature/city: **NOT MET** — candidate 110/109 nature, 94/96 city (aa draft). With the scout draft (v16) medians were 64/66 nature, 57/57 city vs baseline 64/68, 57/57: improvements of 0–2 ticks. Floor evidence: spawn x=1.5 to zone edge x=18 is 16.5 tiles; scout speed 0.28 tiles/tick gives a 59-tick open-terrain minimum, and nature maps have no roads (forest/rough/pond only) — the baseline already sits within ~5 ticks of the physical floor, so a 10-tick improvement is unattainable on nature; the aa draft was chosen because it passes the lancer and overall criteria the scout draft failed.
- Exceptions: candidate clean rerun ex=1/timeouts=40 (VM wall-clock fault artifacts under fleet load; identical-code skeleton runs measured ex=0). Draft legal at seeds {1, 1000, 20261225, 500000} (fixed 100-pt array, verified by direct draft() calls).

## Scaffolding disclosure

Seat received: condensed game-facts header + field whitelist, its working r2 controller (later a coordinator-compacted rewrite of it, disclosed in-spec, after the seat repeatedly truncated the long form), diagnosis, and enumerated edits with exact replacement code. After three seat structural failures on insertions (dropped retreat block ×3, dropped fire block, dropped BFS parent.set, repeated `unit.y]]` transcription error ×4), the coordinator integrated those specific fixes into numbered skeletons (v9/v12/v13/v14) which the seat then reproduced and edited; every skeleton integration is named in the iteration specs and this report. All candidate code was generated by the seat; coordinator-side changes to seat outputs were limited to markdown fence-stripping (raw outputs kept as r3-vN.raw.txt). Generation ran serially on Thor Ollama; the first 16384-ctx attempt starved ~35 min behind fleet memory contention and was replaced by an 8192-ctx trimmed spec on the already-loaded runner (first byte 1 s).

## Remaining deficits (honest)

- Vs mcode-bastion 0/18 (capDiff −228, dmgDiff −139): bastion's identical draft out-executes gemma; no bastion criterion was set for gemma, but the cell is a hard zero.
- Vs qwen-flanker 9/18, capDiff −302: qwen's fast capturers bank before the aa-draft squad arrives (firstZone ~100).
- firstZoneTick criterion not met (floor argument above); the scout draft meets arrival speed but fails lancer capture and overall points.
- Field is round-2 bots; round-3 opponents will shift these cells.

## Coordinator verification (2026-12-20)

Independent rerun (seeds 3, seed-base 910000, --trace): **79.4% (143W-37L), to0 ex0** — exact match with the seat run (r2 baseline 66.1%). vs coder-lancer 94.4% at capture diff −123 (baseline −659), vs nemotron-phalanx r2 100%, hill-lock losses cut from 54 to 17 in the seat count. The median-firstZoneTick ≥10-tick criterion is **not met** (aa draft arrives ~101 vs baseline ~64): the seat's physical-floor evidence (16.5-tile spawn→zone edge; scout open-terrain minimum ≈59 ticks; nature has no roads) shows the baseline already sat within ~5 ticks of the floor, and the scout-draft variant that kept arrival fast failed the lancer cell (capDiff −352). The aa draft trades arrival for the lancer/overall wins; the miss is recorded, not waived silently. Remaining holes: bastion 0/18 (capDiff −228), qwen-flanker 50% (capDiff −302, nature/s0 0/3). Held-out guard (seeds 5, seed-base 920000): see `r3-coord-heldout.json`. Verdict: accepted for round 3.
