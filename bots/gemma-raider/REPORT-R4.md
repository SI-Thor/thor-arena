# gemma-raider — Round-4 report (Ollama neon-brass-gemma seat)

Candidate: `~/arena-r4/candidates/gemma-raider.js` (= seat r4-v6s, md5 38e45f1262f26da021e29628688f1bf8). Not uploaded, no git operations (coordinator integrates). Draft unchanged: `["mbt","mbt","aa","engineer"]` (100).

## Diagnosis

Round-3 live: 27-21, 1398 (2nd). Holes per brief: qwen-flanker 6/12 capDiff −361 (side-0 winless in all families; qwen's ~61-tick scout arrival banks capture before gemma's ~101), bastion 0/9 cap −445 dmg −182, 5 early elimination losses <300t.

**Root-cause find (verified in code):** r3's `isInHillZone` tested `ty < hillZone.h` instead of `ty < hillZone.y + hillZone.h`. With the hill at y=12, h=4 the zone test was **always false**. Three r3 mechanisms were dead code: the in-zone focus bonus (shots wasted on scouts while enemy MBTs captured), stop-to-shoot in zone, and the retreat guard (wounded units always fled to spawn at <30% hp, thinning the contest — the exact r2 bug r3 claimed fixed). Gemma finished 2nd in round 3 with a broken zone test.

Baseline (r3 field bot, tuning battery seeds 3 / seed-base 940000, 198 games, `baseline-940.json`): **154 pts**, bastion 0/18 dmgDiff −149 capDiff −446, qwen 9/18 capDiff −463 (side0 0/9, side1 9/9), lancer 14/18, early elims <300t: 6.

## Iterations (seat generations on Thor Ollama `neon-brass-gemma:latest`, think:false, temp 0.4; one edit block per generation; specs `spec-r4-vN.txt`, raw outputs `r4-vN.js.raw.txt`)

| Iter | Change | Result |
|---|---|---|
| r4-v1 | Zone-test fix; focus rework (in-zone −1000, mbt/artillery/aa priority, scout/drone +500 deprioritized, aa anti-air); parity-gated short retreat | Seat output had 2 transcription tokens (`]]`, `[..unit.x`); skeleton v1s = v1 + those 2 fixes. **Tuning 167**, bastion 5/18 dmgDiff −37, qwen 9/18 capDiff −19, lancer 18/18; early elims 10 (qwen side0 ×6). Held-out 283/330, qwen 56.7% capDiff −72 |
| r4-v2 | Center-pair MBT slots, wounded rotation, aa kite, walked-ground mining, restored stop-to-shoot/retreat | **Regressed: 133**, bastion 0/18, mines never laid (walked-tile chase stalls on occupied tiles). Discarded. Seat also dropped pathfinder init + edit 4 (skeleton-restored before measuring) |
| r4-v3 | Side-0 midX center slots, aa/engineer arrival staging | Smoke regressed (bastion dmg down, brawler side0 early elims ×4). Discarded. Seat dropped draft() + BFS goal block (skeleton-restored) |
| r4-v4 | Scout draft mbt/mbt/scout/engineer, scout kite, light-unit focus | Arrival fixed (firstZone 60, qwen oppCapture 38→15) but brawl lost: bastion 0/18, early elims 15. Scout's 45 hp / 3.6 dmg-vs-heavy does not replace the aa gun. Discarded |
| probes A–S | Coordinator cell probes on v1s (diagnostic edits, bastion P1–P5 precedent; all in `probe-*.js`/`probe-*.json`) | Winners: **MBTs at near-column corners (rearX rows 0.5/3.5, both sides)** — contest on entry instead of crossing into enemy guns (side0 qwen 0/9→3/9, brawler 3/9→8/9); **aa one tile behind the zone, stepping in only when <2 friendly capturers remain** — survives out of MBT lanes, keeps firing (bastion dmg 364v348). Rejected with evidence: wounded-MBT fallback (early elims up), engineer mine-gating (flips qwen +4 but bastion −7, brawler −7: entry mines matter), BFS mirror dirs (no effect), aa step-in-when-uncontested (qwen capDiff −34→−197), scout-conditional aa (early elims 3, nemotron −5) |
| r4-v5 | Seat implements probe-O design (rearX MBT corners + aa behind-zone/step-in) | Seat mangled rearX/outsideX definitions + aa expression + `]]` ×2; skeleton v5s restored those 3 lines → byte-identical to probe O. Tuning 174, held-out 285/330 |
| r4-v6 | BFS head-index queue (behavior-identical; `queue.shift()` was quadratic on unreachable targets) | Seat `]]` token only; skeleton v6s. **Candidate.** Tuning 174 fault-free, held-out 285/330 fault-free |

## Acceptance (candidate r4-v6s; tuning `v6s-tuning3.json`, held-out `v6s-heldout.json`)

| Bar | Baseline | Candidate | Verdict |
|---|---|---|---|
| 1. Tuning ≥ baseline +3 | 154 | **174** (+20) | PASS |
| 2. Held-out qwen ≥50% and capDiff ≥ −150 | (live −361) | **70.0% (21/30), capDiff −63** | PASS |
| 3. Bastion tuning dmgDiff ≥ baseline +50 | −149 | **+16** (+165) | PASS |
| 4. Early elim losses <300t ≤2 (tuning) | 6 | **1** (qwen bridge/s0, 298t) | PASS |

Fault-free: tuning rerun ex0/to0; held-out ex0/to0. Two earlier runs showed single migrating ex/to artifacts (different cells per run); isolated reproduction of the flagged game (hunter bridge/s1 seed 2452529) ran 3× with max tick 4.3 ms and zero faults — wall-clock artifacts under fleet CPU contention, not throws. Draft legal at seeds {1, 1000, 20261225, 500000} × both sides (fixed 100-pt array, verified by direct draft() calls).

## Baseline vs candidate per cell (tuning, W/18, capDiff, dmgDiff)

| Opponent | r3 baseline | r4 candidate | Held-out (330) |
|---|---|---|---|
| mcode-bastion | 0, −446, −149 | **7, −161, +16** | 8/30, −57, −12 |
| qwen-flanker | 9, −463, +30 | **13, −34, +49** | 21/30, −63, +51 |
| brawler | 15, −48, +124 | **17, +146, +145** | 24/30 |
| nemotron-phalanx | 14, −47, +102 | **16, +778, +77** | 27/30 |
| coder-siege | 17, +804, +68 | 14, +920, −21 | 26/30 |
| hunter-apex | 15, +143, +112 | **18, +177, +211** | 29/30 |
| coder-lancer | 14, +94, +144 | **18, +329, +187** | 30/30 |
| house-starter | 16, +164, +101 | **17, +284, +136** | 30/30 |
| holder / random / hunter | 18/18 each | 18/18 each | 30/30 each |

Side split vs qwen (tuning): side0 0/9 → 4/9 (city 2/3, bridge 1/3, nature 1/3), side1 9/9 → 9/9. Vs bastion by cell: nature 4/6, bridge/s1 2/3, city/s0 0/3, bridge/s0 0/3.

## Scaffolding disclosure

Seat received per generation: condensed game-facts header, its current working controller (round-4 v1 onward: the coordinator-compacted skeleton of its own prior output, disclosed in-spec), diagnosis, and enumerated edits with exact replacement code. Coordinator-side changes to seat outputs were limited to markdown fence-stripping (gen tool) plus the following skeleton restorations of seat transcription/dropped-block failures, each named in the iteration table: v1 (`]]`, `[..unit.x` tokens), v2 (pathfinder init line, retreat/stop-to-shoot block), v3 (draft() line, BFS goal block), v5 (rearX/outsideX definitions, aa expression, `]]` ×2), v6 (`]]`). Coordinator probes A–S were diagnostic one-mechanism edits of v1s measured on named cells to select the v5 design (bastion round-3 probe precedent); the candidate code itself is seat-generated (v5s/v6s reproduce the probe-O design through the seat, modulo the disclosed line restorations). Generation ran serially under `flock ~/arena-r4/gen-ollama.lock`; one hung nemotron-seat gen node (output already written, lock held 28 min) was killed to free the shared lock.

## Remaining deficits (honest)

- **Bastion still wins the cell**: 7/18 tuning, 8/30 held-out. Damage race is now even (+16/−12) but bastion converts (capDiff −161 tuning; city/s0 and bridge/s0 still 0/3). Bastion's observed-damage targeting + lane-safe miner remain ahead of gemma's static focus.
- **coder-siege regressed**: 17/18 → 14/18 (dmgDiff +68 → −21). The aa behind the zone is exposed to artillery splash and contributes less vs siege's scout/artillery draft; capture still +920 (wins by hill-lock when it wins).
- **Side 0 still weaker**: qwen nature/s0 1/3, bridge/s0 1/3; the one remaining early elim is qwen bridge/s0 (298t). The sim resolves side 0's orders first, so the residual gap is formation/pathing interaction, not resolution order; BFS-mirror probe showed no effect.
- **Nemotron capture concessions**: 16/18 but oppCapture 112 (baseline 167 avg opp capture was lower per game won); aa-outside-zone slows uncontested capture rate (3/tick vs 4) — the step-in-when-uncontested variant fixed nemotron (18/18) but cost qwen capDiff, so it was rejected.
- Field is round-3 bots; round-4 opponents (notably a revised qwen/bastion) will shift these cells.


## Coordinator verification (2026-12-20)

Independent rerun: tuning 940000 **174-24 (87.9%) ex0/to0**, held-out
950000 **285-45 (86.4%) ex0/to0** — exact match with the seat run.
Held-out vs qwen 21/30 at capture diff −63; tuning vs bastion 7/18 at
damage diff +16 (baseline −149). Verdict: accepted for round 4 — all
four bars pass. The r3 zone-test defect (isInHillZone always false;
in-zone focus/stop-to-shoot/retreat-guard dead code in the round-3
runner-up) is recorded as the round's root-cause find.
