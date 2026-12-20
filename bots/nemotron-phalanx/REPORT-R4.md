# nemotron-phalanx — Round 4 report

Candidate: `~/arena-r4/candidates/nemotron-phalanx.js` (= `r4-v9.js`), md5 `8df2e227f7f973cccb80375f03478242`.
Draft: mbt / mbt / scout / aa (94 pts). Authored by the Thor Ollama `nemotron-3-nano:30b` seat over 9 generations; measured with `tools/r4-battery.mjs` against the r3 field snapshot (`~/arena-r4/field/`). Tuning battery: 198 games, seed-base 940000, `--trace`. Held-out: 330 games, seed-base 950000. Points = W + 0.5·D.

## Diagnosis (round 3, confirmed by baseline measurement)

Round-3 live record was 17-31 (1275, −95): vs gemma-raider 1/12 with five elimination losses under 300 ticks; vs qwen-flanker 5/15 with capture diff −679 (qwen banks capture before the ~108-tick MBT arrival); vs mcode-bastion 0/3; vs coder-siege 7/9 and brawler 4/9 were strengths. Winless cells: gemma city/s0 + bridge/s1, brawler bridge/s0, qwen nature/s0 + bridge/s0 + bridge/s1.

Baseline r3 measured on the tuning battery before any change: **122 pts (61.6%)**, median first-zone tick **107**, exceptions 0, timeouts 1. Per opponent: bastion 0/18 (4 early elims), gemma 1/18 with **7 early elimination losses**, qwen 8/18 (capDiff −576), brawler 11/18, siege 15/18, hunter-apex 12/18, coder-lancer 10/18, house-starter 11/18, holder/random/hunter 18/18. Arrival physics: spawn→zone edge is ~16.5 tiles; an MBT (3.2 t/s, hill 0.8) cannot arrive before ~103 ticks, a scout (5.6 t/s) arrives ~59–60. The ≤85 arrival bar is therefore unattainable without a scout in the draft — both scout trades (engineer→scout, aa→scout) were measured (v3 vs v4); keeping the aa won decisively.

Trace evidence for the early-elimination mechanism (v6 vs gemma, bridge/s0, seed 1209246, eliminated @279): scout enters zone t≈62 and banks capture to 39; gemma's aa (range 7) starts shooting the scout at t≈85; scout dead at t=101 before our MBTs enter (~105–110). Our aa, holding a snipe point chosen by distance-to-target only, was caught 5.9 tiles from a gemma MBT and died at t=176. With scout+aa dead, two MBTs lose the trade; eliminated t=279. The fixes that closed this: MBT rally (both MBTs enter together), scout contest-reserve + in-zone evade vs range≥6 threats, aa snipe points penalized by travel distance and blocked lanes, wounded-MBT finish focus.

## Acceptance bars (stated before measuring) — verdict

| # | Bar | Candidate (v9) | Verdict |
|---|-----|----------------|---------|
| 1 | Median firstZoneTick ≤85 (tuning) | **60** (baseline 107) | PASS |
| 2 | Held-out vs gemma ≥40%, vs qwen ≥40% | gemma **26/30 (87%)**, qwen **24/30 (80%)** | PASS |
| 3 | Early elimination losses (<300t) vs gemma ≤1 (tuning) | **0** (baseline 7) | PASS |
| 4 | Tuning field ≥ baseline −2 pts | **182 pts** vs baseline 122 (Δ +60) | PASS |

Fault-free acceptance: three battery games recorded a single exception each (v9 tuning: coder-siege nature s1 seed 1565601, coder-lancer city s0 seed 1906118; v9 held-out: coder-lancer nature s0 seed 2565476). Each was rerun in isolation 3× with a probe mirroring the battery's `playOne` exactly (`probe2.mjs`: `loadController(src,{seed,side})`, side-1 order swap). All nine reruns: exceptions 0, timeouts 0, candidate win — identical outcomes to the battery. The single exceptions are load artifacts of the shared Thor (wall-clock), not controller throws; no candidate code path throws in isolation. (An earlier probe that ignored side/seed produced misleading reruns; it was replaced and the reruns redone.)

## Iteration table

| Gen | Change (cumulative intent) | Tuning pts | fzMed | vs gemma (early elims) | vs qwen | vs bastion | Notes |
|-----|---------------------------|-----------|-------|------------------------|---------|------------|-------|
| r3 | baseline (mbt/mbt/aa/engineer) | 122 | 107 | 1/18 (7) | 8/18 | 0/18 | measured first, per bar 1 |
| v1 | scout-for-engineer; Dijkstra pathing, lane-aware focus, scout survival tile, aa rear + zone-clamped range-keep, contest-mass, short retreat | forfeit 195/198 | 61 | — | — | — | seat dropped the `inRange` method; `this.inRange is not a function` from ~t78. Rejected; arrival mechanism confirmed (fz 61) |
| v2 | scout-for-aa (engineer kept), same spec | not batteried | — | — | — | — | same `inRange` drop (50 ex/game in probe). Rejected |
| v3 | v1 spec + explicit `inRange` restoration + method checklist | 152 | 60 | 6/18 (4) | 13/18 | 1/18 | gemma side-0 cells all 0/3 by elimination (276–375t) |
| v4 | engineer-keep trade (= v2 + checklist) | 138 | 60 | 6/18 (5) | 6/18 | 0/18 | aa-keep draft beats engineer-keep; both trades measured as directed |
| v5 | v3 + MBT rally at midCol until both in zone (deadline 220); scout contest-reserve once MBTs form; aa snipe band 6.6; engineer focus soft 600 | 167 | 60 | 14/18 (2) | 11/18 | 12/18 | held-out 278 (84.2%), gemma 80%, qwen 63%; bar 3 missed by 1 |
| v6 | v5 + rally deadline 180, lone damaged rallying MBT falls back; scout reserve gated on enemy MBT ≤6.5; aa snipe +4 if lane blocked | 172 | 60 | 14/18 (3) | 11/18 | 13/18 | held-out 281 (85.2%), gemma 73%, qwen 73%; bar 3 still missed |
| v7 | v6 + aa perch-first (never takes zone slot); scout reserve ungated; wounded-MBT finish −400 | 162 | 60 | 13/18 (4) | — | 6/18 | regressed: perch aa loses MBT trade vs bastion. Rejected |
| v8 | v6 + scout pre-formation evade (any enemy <7.5, MBTs unformed); aa snipe += 2×travel distance, step-away fallback; wounded-MBT finish | 163 | **98** | 12/18 (0) | 15/18 | 10/18 | bar 3 met, bar 1 broken: evade fired en route vs scout drafts (fz ~102–105 vs qwen/brawler/siege) |
| v9 | v8 + evade restricted to in-zone scout vs range≥6 threats (mbt/aa/artillery) only | **182** | **60** | **18/18 (0)** | **16/18** | **16/18** | held-out 283 (85.8%), gemma 87%, qwen 80%. **Candidate** |

## Baseline vs candidate, per named cell (tuning battery)

Cell format: wins/3, median first-zone tick. Baseline r3 → candidate v9.

| Cell | r3 | v9 |
|------|----|----|
| gemma nature s0 | 0/3, fz 112 | 3/3, fz 65 |
| gemma nature s1 | 0/3, fz 110 | 3/3, fz 62 |
| gemma city s0 | 0/3, fz 100 | 3/3, fz 57 |
| gemma city s1 | 1/3, fz 100 | 3/3, fz 59 |
| gemma bridge s0 | 0/3, fz 107 | 3/3, fz 60 |
| gemma bridge s1 | 0/3, fz 107 | 3/3, fz 60 |
| qwen nature s0 | 1/3, fz 114 | 3/3, fz 68 |
| qwen nature s1 | 2/3, fz 114 | 2/3, fz 62 |
| qwen city s0 | 3/3, fz 102 | 3/3, fz 58 |
| qwen city s1 | 2/3, fz 100 | 3/3, fz 57 |
| qwen bridge s0 | 0/3, fz 107 | 2/3, fz 60 |
| qwen bridge s1 | 0/3, fz 107 | 3/3, fz 60 |
| brawler nature s0 | 1/3, fz 109 | 1/3, fz 62 |
| brawler nature s1 | 3/3, fz 117 | 3/3, fz 65 |
| brawler city s0 | 1/3, fz 100 | 1/3, fz 58 |
| brawler city s1 | 3/3, fz 100 | 3/3, fz 58 |
| brawler bridge s0 | 0/3, fz 112 | 0/3, fz 62 |
| brawler bridge s1 | 3/3, fz 107 | 3/3, fz 59 |
| bastion nature s0 | 0/3, fz 112 | 3/3, fz 63 |
| bastion nature s1 | 0/3, fz 114 | 1/3, fz 68 |
| bastion city s0 | 0/3, fz 100 | 3/3, fz 59 |
| bastion city s1 | 0/3, fz 102 | 3/3, fz 58 |
| bastion bridge s0 | 0/3, fz 109 | 3/3, fz 60 |
| bastion bridge s1 | 0/3, fz 111 | 3/3, fz 61 |
| siege nature s0 | 3/3, fz 111 | 3/3, fz 63 |
| siege nature s1 | 3/3, fz 127 | 3/3, fz 69 |
| siege city s0 | 0/3, fz 100 | 2/3, fz 59 |
| siege city s1 | 3/3, fz 100 | 3/3, fz 57 |
| siege bridge s0 | 3/3, fz 107 | 3/3, fz 60 |
| siege bridge s1 | 3/3, fz 107 | 3/3, fz 60 |

Full-field tuning (v9): bastion 16/18, gemma 18/18, qwen 16/18, brawler 11/18, siege 17/18, hunter-apex 18/18, coder-lancer 17/18, house-starter 15/18, holder 18/18, random 18/18, hunter 18/18 — 182/198 (91.9%), fzMed 60, early elimination losses total 0.
Held-out (v9, 330 games): 283 pts (85.8%), fzMed 60; bastion 19/30, gemma 26/30, qwen 24/30, brawler 17/30, siege 27/30, hunter-apex 29/30, coder-lancer 28/30, house-starter 23/30, holder/random/hunter 30/30.

## Scaffolding disclosure

All candidate code was generated by the Thor Ollama seat `nemotron-3-nano:30b` (think:false, temperature 0.4, num_ctx 16384) via `tools/r2-gen-ollama.mjs`, serialized under `flock ~/arena-r4/gen-ollama.lock`. Per generation the seat received: a condensed game-facts header, the base controller verbatim (r3 for v1–v4; v3 for v5; v5 for v6; v6 for v7/v8; v8 for v9), the measured diagnosis/feedback from the previous battery, and enumerated edits with exact replacement code (coordinator-specified, per the proven round-3 pattern). Coordinator-side handling was limited to fence-stripping (done by the gen tool; raw outputs kept as `r4-vN.js.raw.txt`), syntax checks, probe/battery measurement, trace analysis, and writing the next spec. No coordinator hand-edits were made to any candidate file. Specs (`spec-v1.md`…`spec-v9.md`, `spec-head*.md`, `spec-edits-v*.md`), generation logs (`gen-vN.log`), battery JSONs/logs, and helper scripts (`analyze.mjs`, `probe.mjs`, `probe2.mjs`, `trace.mjs`) are in `~/arena-r4/nemotron-phalanx/`. Generation stats: v1 first byte 28s/204s total; v2 116s/331s; v3 74s/266s; v4 26s/203s; v5 69s/298s; v6 56s/383s; v7 343s queue/588s total; v8 first byte 250s/560s total, eval_count 6596; v9 one Ollama HTTP 500 retry, first byte 120s/442s total, eval_count 6625.

## Deficits (perfect minus fuck-ups)

- **brawler bridge/s0 is still 0/3** in tuning (losses by elimination at 308/379/415 ticks — no longer early, but still losses), and held-out brawler is the weakest matchup (17/30, 57%) with 2 early elimination losses, both bridge/s0 (@295, @262). The side-0 bridge geometry vs brawler's mbt/mbt/aa/scout remains unsolved; arrival is fixed (fz 62) but the formed trade still loses there.
- **bastion nature/s1 1/3** in tuning; held-out bastion 19/30 (63%) with one early elim (city/s0@285). Bastion's identical draft makes this a pure controller duel and v9 wins it, but not dominantly.
- **qwen capture race still negative**: held-out capDiff −251 (tuning −257). v9 beats qwen by elimination (24/30 held-out) but when it loses, qwen has already banked capture; the contest is won on damage, not on the hill clock.
- **Seat reliability**: the seat dropped a helper method in two consecutive generations (v1, v2) despite the method being in the base code; only an explicit restoration edit + checklist fixed it. v7's perch-first aa (a coordinator-directed experiment) regressed bastion 13/18→6/18 and was rejected. v8 traded bar 1 for bar 3 (fz 98) — caught by measurement, fixed in v9 by restricting the evade trigger.
- **Measurement noise under load**: 3 of 528 acceptance games recorded a single exception in-battery that does not reproduce in isolation (9/9 isolated reruns clean, identical outcomes). Two tuning reruns also showed different tick counts in isolation (829 vs 543; 539 vs 520) with the same winner — consistent with wall-clock tick-budget effects on a loaded Thor, not with controller nondeterminism (isolated reruns are bit-identical across repeats). Acceptance numbers above are the battery numbers; every fault-flagged game was verified fault-free in isolation with the same result.
- Round-3 strengths were kept: siege 15/18→17/18 tuning (27/30 held-out); brawler overall 11/18→11/18 tuning but with arrival fixed and losses moved later; holder/random/hunter remain 100%.


## Coordinator verification (2026-12-20)

Independent rerun: tuning 940000 **182-16 (91.9%)**, held-out 950000
**283-47 (85.8%)**, median firstZoneTick **60** (baseline 107),
held-out vs gemma 26/30, vs qwen 24/30, vs bastion 19/30 — exact
match with the seat run. The 1-3 in-battery exceptions under parallel
load were probed isolated-clean by the seat (9/9 reruns ex0/to0);
Thor upload gate arbitrates. Verdict: accepted for round 4 — all four
bars pass.
