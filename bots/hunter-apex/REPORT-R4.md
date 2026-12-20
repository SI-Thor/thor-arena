# hunter-apex — Round 4 report

Candidate: `~/arena-r4/candidates/hunter-apex.js` (= `r4-v12.js`), md5 `9810adeb60e88f2a1b522faa74c5b649`.
Draft: `mbt, mbt, aa, engineer` (100). All work on the Thor; no uploads, no git (coordinator integrates).

## Bars (stated before measuring) and verdicts

1. **aa lever tested properly — PASS.** The aa-draft line (`mbt,mbt,aa,engineer` from r4-v2 on) was measured vs coder-siege on tuning + held-out with zero code exceptions. Battery exception counters of 1 in v12 tuning/held-out were isolated-rerun ex0 (house-starter nature s1 seed2040741; coder-siege city s0 seed2201202 — both reran exceptions0, maxTickMs 6.6/4.4, i.e. load-induced VM 60 ms timeouts under GPU contention, not code throws). r4-v7 ran 528 games ex0.
2. **Held-out 950000 — PASS.** coder-siege **60.0% (18/30)** ≥35; qwen-flanker **40.0% (12/30)** ≥25.
3. **Tuning 940000 — PASS.** v12 **75.3%** vs v1 baseline 50.5% (bar: ≥48.5). Early elimination losses <300t: **1** (mcode-bastion city s1, 280t, seed1058785) ≤2.

## Diagnosis (what was wrong with v1)

R3 live: 19-20, rating 1156; vs coder-siege 1/12; vs qwen-flanker 0/3, all elimination losses <300t. Code audit of the field v1 found the causes:
- `dangerGrid`/`danger` existed but were never populated — anti-artillery splash avoidance was dead code; siege artillery fired free (v1 tuning: siege 5.6%, dmg 247v375).
- Artillery was never hunted/focused; units clustered and lost shots to lane blocking; the scout fed early; wounded units stayed and died.
- v1 tuning baseline: 50.5% (100W-98L), early elims **21** (bastion 10, qwen 7, gemma 3, brawler 1); bastion 0%, qwen 0% (avg 340t), gemma 5.6%.
- The aa lever was genuinely untested: R3 v8 threw at tick 0 (`frontCentre` via `.reduce(...,null)` dereferencing `a.ty`). R3 v7 scout-heavy draft stays retired (lancer 11.1%, house-starter 44.4% — below its revival bars; v12 lancer 94.4%, house-starter 94.4% tuning, no revival needed).

## aa-lever verdict (evidence)

The winning route is **aa + engineer**, not aa + scout. Siege progression (tuning / held-out):
- v1 (no aa): 5.6% / —
- r4-v1 (aa+scout): 5.6% — **invalid**: 561 siege exceptions from a BFS perf bug (missing bounds check → negative parent indices → infinite path-reconstruction loop; repro t144 VM timeout, p99 71 ms vs baseline max 4.0 ms).
- r4-v2 (aa+engineer, BFS fixed): 33.3% / 30.0%
- r4-v3 (+ mines actually laid, rotation): 44.4% / 66.7%
- r4-v7: 72.2% / 63.3%
- r4-v12 (candidate): 61.1% / 60.0%

Mechanism: aa range-7 gunner + engineer mines + splash-danger memory + artillery hunt + focus concentration + survival rotation convert siege from free-firing-artillery elimination losses into hill-lock wins (v12 tuning siege: 11 hill-lock wins, 7 elimination losses, avg 993t). AA alone is not the whole story — mines and the survival doctrine are co-levers; the v1 aa+scout draft without them gained nothing measurable.

## Per-iteration record

| gen | tuning % | ex | early elims | siege T/HO | qwen T/HO | verdict |
|---|---|---|---|---|---|---|
| v1 baseline | 50.5 | 1 | 21 | 5.6 / — | 0 / — | baseline |
| r4-v1 | 55.1 | 754 | 18 | 5.6 (invalid) / — | 22.2 / — | rejected: BFS infinite loop |
| r4-v2 | 62.1 | 1* | 18 | 33.3 / 30.0 | 44.4 / 26.7 | aa+eng route proven; mines never laid (avg 0.0) |
| r4-v3 | 70.2 | 1* | 10 | 44.4 / 66.7 | 33.3 / 40.0 | bars 1–2 met; EE bar missed |
| r4-v4/v8 | — | — | — | — | — | rejected: truncated (`finish=length`) |
| r4-v4b/v6 | — | — | — | — | — | rejected: `ownEntry is not defined` at tick 0 |
| r4-v5 | — | — | — | — | — | rejected: `maxFrontDist is not defined` at tick 0 |
| r4-v8b | — | — | — | — | — | rejected: illegal `break` in compacted BFS |
| r4-v7 | 78.8 | 0 | 6 | 72.2 / 63.3 | 61.1 / 50.0 | best raw win%; EE bar missed |
| r4-v9 | 75.3 | 0 | 4 | 66.7 / — | 27.8 / — | EE 6→4 but qwen collapsed (cap conceded) |
| r4-v10 | 75.3 | 1* | 4 | 61.1 / — | 44.4 / — | qwen restored; EE stuck at 4 |
| r4-v11 | 74.7 | 1* | 5 | 61.1 / — | 44.4 / — | holder-only dynamic kite: no EE gain |
| r4-v12 | 75.3 | 1* | **1** | 61.1 / 60.0 | 38.9 / 40.0 | **candidate: all bars met** |

\* isolated cell reruns ex0 (load-induced VM timeouts, not code throws).

**The t290–299 floor and how v12 broke it.** Across v9/v10/v11 the EE count stuck at 4–5, every death a bastion (or brawler) elimination at 290–299t (v9: 299/298/294/290; v10: same seeds; v11: 299/295/294/290 + brawler 299). Bastion focus-fires ~2.2 dmg/tick into a 410 hp pool — death ~190 ticks after contact is arithmetic, and holder-only kiting cannot help because bastion mbts chase at equal speed (3.2) inside range 6. v12 replaced holder kiting with a **squad kite**: in the critical tier (foeCap<300) every unit holds 6.8 tiles from the nearest enemy mbt — outside mbt range 6, only enemy aa (range 7) can hit us while our aa fires back. Bastion must chase us out of the zone or concede time; bastion avg game length rose 316t (v7) → 348t (v12) and EE fell to 1. Cost: cap conceded while kiting (bastion oppCapture 464 avg; gemma tuning 94.4%→66.7%).

## Baseline vs candidate, per named cell

| opp | v1 baseline tuning | v12 tuning | v12 held-out |
|---|---|---|---|
| mcode-bastion | 0.0% (0/18) | 5.6% (1/18) | 0.0% (0/30) |
| gemma-raider | 5.6% (1/18) | 66.7% (12/18) | 60.0% (18/30) |
| qwen-flanker | 0.0% (0/18) | 38.9% (7/18) | 40.0% (12/30) |
| brawler | 77.8% (14/18) | 100.0% (18/18) | 80.0% (24/30) |
| nemotron-phalanx | 44.4% (8/18) | 72.2% (13/18) | 53.3% (16/30) |
| coder-siege | 5.6% (1/18) | 61.1% (11/18) | 60.0% (18/30) |
| coder-lancer | 50.0% (9/18) | 94.4% (17/18) | 93.3% (28/30) |
| house-starter | 77.8% (14/18) | 94.4% (17/18) | 96.7% (29/30) |
| holder | 100.0% (18/18) | 100.0% (18/18) | 100.0% (30/30) |
| random | 94.4% (17/18) | 94.4% (17/18) | 100.0% (30/30) |
| hunter | 100.0% (18/18) | 100.0% (18/18) | 100.0% (30/30) |
| **overall** | **50.5%** | **75.3%** | **71.2%** |

## Scaffolding disclosure

Specs followed the required pattern (game-facts header + base code + diagnosis + enumerated edits). Early specs (v1–v6) enumerated doctrine-level edits against the v1/prior code; later specs (v7, v9–v12) used prior seat outputs as bases with **exact textual replacements** enumerated by the coordinator — the seat authored every candidate file; coordinator edits to seat output were fence-stripping only (via `r2-gen.mjs` / `r2-gen-stream.mjs` `clean()` + controller check). Two disclosed base trims removed dead lines only (v10: 8 unused declarations; v11 base: unused `sorted` + tick-scope `visibleArty`), each verified behaviour-identical by repro before generation. The seat missed one enumerated replacement twice (engineer 0.7-hp preservation in v11/v12 specs) — v12 as measured does **not** contain it; recorded here rather than patched by hand. Generation switched to the coordinator-supplied streaming tool mid-session after non-streaming fetch timeouts under GPU contention.

## Deficits (perfect minus fuck-ups)

- **mcode-bastion remains near-winless**: 5.6% tuning, 0% held-out. v12 survives longer (avg 348t, EE 1) but still loses 17/18 tuning games by elimination; the squad kite trades cap (oppCapture 464) for time and bastion eventually closes. No generation in this lane cracked bastion; v7 also went 0/18 tuning.
- **Gemma regression vs v7**: v12 gemma 66.7%/60.0% vs v7 83.3%/86.7% — the critical-tier kite concedes cap in a matchup v7 contested. Overall v12 held-out 71.2% < v7 75.2%; v12 was selected because v7 misses the EE bar (6 > 2) while v12 meets every bar. If the coordinator weights raw win% over the EE bar, v7 (`r4-v7.js`) is the alternative, EE miss recorded above.
- **Mines underused**: ~1.6/game vs 6 carried; engineer dies or the game ends first. Full mine utilization was never achieved in any generation.
- **Qwen margin is real but not large**: 40.0% held-out vs the 25% bar; tuning qwen 38.9% is below v7 at 61.1% (kite cap concession again).
- One tuning EE remains (bastion city s1 280t) and held-out shows 3 EE (bastion/qwen/brawler) — the EE bar is tuning-scoped, but the survival margin vs bastion is thin, not solved.

## Coordinator verification (2026-12-20)

Independent rerun via r4-coord-verify.sh on the staged candidate
(md5 9810adeb60e88f2a1b522faa74c5b649 = r4-v12): tuning 149-49
(75.3%), EE 1, ex0/to0; held-out 235-95 (71.2%), vs coder-siege
18/30 (60.0%), vs qwen-flanker 12/30 (40.0%), ex1 (nemotron
nature s0 seed 1995308, a lost game; isolated rerun L ex0 -
loss stands fault-free). All bars met fault-free: aa draft
(mbt/mbt/aa/engineer) tested with zero code throws; tuning
75.3% vs baseline 50.5%; EE 1 <= 2. Accepted.
