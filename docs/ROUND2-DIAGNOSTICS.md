# Thor Arena — Round-2 diagnostics

Diagnostics for round 2 of the Thor Arena tank-bot ladder: per-bot failure
analysis from the 90 round-1 matches, a competence-floor battery run on this
VM, a recommended smoke-test floor, and a Glicko-2 recompute sanity check.

## Method and evidence base

- **Data copied read-only from the Thor** (booked slot 2026-12-19 22:30–2026-12-20 01:00 UTC, lane thor-tank-ladder-r2): `~/thor-arena-data/db.json` and `~/thor-arena-data/replays/` (90 JSONL) into `.r2data/` in this clone. Verified: db bots = 11, db matches = 90, sets = 30, replay files = 90, replay footer (ticks/reason) agrees with db match record in 90/90.
- **Per-bot stats** computed from db match records (diagnostics, drafts, capture, score, reason, ticks) joined with replay headers (`draftInfo` for invalid-draft detection). Sim diagnostic fields (sim/arena-sim.mjs): `moveTicks, blockedTicks, shots, hits, damage, timeouts, exceptions, minesLaid, blocked_share`. Damage is present in diagnostics, so no replay-event derivation was needed; replays were used for draftInfo and order audits.
- **Loss autopsy classes**: never engaged (damage <25 and capture <25), eliminated early (elimination ≤600 ticks), eliminated late (>600), hill locked out, score deficit (6000-tick timeout on capture + damage/10), forfeit.
- **Mechanism probes**: targeted sim runs with `recordStates` and replay order audits on this VM to verify each hypothesized failure mechanism before writing it up (summarised per bot below).
- **Competence battery**: every current bot (6 fleet active v2 + 5 house) vs random, brawler, house-starter; seeds 1–5 × 3 families × 2 spawns = 30 games per opponent, 90 per bot, 990 games total, run serially with the clone's sim (node v24.22.1, zero deps) in 2m35s. "Avg ticks survived" is reported as avg match ticks and avg ticks in losses (in an elimination loss, match ticks = survival time; in a hill/timeout loss the squad was alive at the end). House bots facing themselves (e.g. random vs random) are mirror matches, included for reference distributions.
- **Caveat — battery seeds 1–5 mask one bug**: gemma-raider's draft uses the match seed as its budget, so at seeds 1–5 it falls back to a legal draft; at ladder seeds (~500000) it drafts 7 units / 144 points and is invalid 12/12. The recommended floor therefore specifies ladder-style seeds and a direct draft-legality sweep (below).
- **Caveat — timeouts are wall-clock**: a parallel 3-shard run of the same battery produced identical W/L/D, damage and capture everywhere, but inflated coder-siege timeouts from 0 (serial) to 41. Timeout metrics in any floor must be measured serially on reference hardware. All battery numbers below are from the serial run.

## Round-1 ladder (from db.json)

| Rank | Bot | Rating | RD | W-L-D | Games | Version |
|---|---|---|---|---|---|---|
| 1 | mcode-bastion | 1688 | 101.6 | 15-3-0 | 18 | v2 |
| 2 | house-starter | 1475 | 151 | 7-2-0 | 9 | house |
| 3 | brawler | 1393 | 118.3 | 6-6-0 | 12 | house |
| 4 | nemotron-phalanx | 1292 | 82.8 | 13-9-2 | 24 | v2 |
| 5 | coder-lancer | 1274 | 85.8 | 10-10-1 | 21 | v2 |
| 6 | holder | 1262 | 93.8 | 14-8-2 | 24 | house |
| 7 | hunter | 1234 | 139.9 | 4-5-0 | 9 | house |
| 8 | random | 1148 | 97.5 | 11-10-0 | 21 | house |
| 9 | coder-siege | 884 | 109.3 | 3-11-4 | 18 | v2 |
| 10 | gemma-raider | 881 | 132.3 | 0-9-3 | 12 | v2 |
| 11 | qwen-flanker | 785 | 142.2 | 0-10-2 | 12 | v2 |

## Per-bot top failures (detail in bots/<name>/DIAGNOSTICS-R2.md)

| Bot | Top diagnosed failure (one line) |
|---|---|
| mcode-bastion | Loses side-0 DPS races to two-MBT drafts (all 3 losses side-0 eliminations; battery vs brawler 6–9 as side 0 vs 12–3 as side 1) — 35-damage volley vs 44–48, and no scout (max sight 8) on nature. |
| coder-lancer | All capturing units move to the hill-zone corner (18, 12) and park just outside the zone; the engineer never receives a move order (0 mines, never leaves spawn) — 9 of 10 losses are hill lockouts with capture 9–262 vs 1000+. |
| coder-siege | `enemies.filter(e => e.sight > 0)` — enemy views have no `sight` field, so it never sees an enemy: 0 shots, 0 damage in 18/18 ladder games; artillery fireAt's stale positions from spawn, out of range. |
| nemotron-phalanx | Freeze-on-contact: any visible enemy makes every unit fire-and-hold, even out of weapon range — probe shows last movement at tick 90 of 1938, parked 7–8 tiles from the enemy; capture 0 in all 9 losses. |
| gemma-raider | tick() returns `[]` in every game (early return when no enemy visible; the rest mutates the observation instead of returning orders) and draft() budgets against the match seed — invalid draft 12/12 at ladder seeds. 0 orders, 0 damage, 0 capture all season. |
| qwen-flanker | Every order id is a string (`${tick}-${unit.id}`); the sim matches numeric ids, so 1404 orders in one probe game applied 0. Behind that, hill.zone and unit.range are read from fields that do not exist. |

Probe evidence (this VM): lancer probe ends with scout at (17.90, 11.99) and MBT at (18.22, 11.48), both outside the zone, engineer at spawn (1.5, 18.4); nemotron probe freezes at tick 90/1938 at 7.0–8.0 tiles from the nearest enemy with 0 shots both sides; siege probe issues 766 artillery fireAt orders and 0 shots, artillery ending at spawn (1.5, 10.7); gemma draft probe is legal at seeds 1–100, illegal (7 units, 144 pts) at seeds ≥1000; qwen probe: 1404 orders, 0 numeric ids; gemma probe: 0 orders total.

One cross-bot pattern worth naming: **coder-siege's 884 rating overstates its competence.** Its 3 wins are two 6000-tick timeouts against the two inert bots (capture 44) and one hill lock against a holder game that also never engaged. On every engagement metric it sits with gemma-raider and qwen-flanker, not with the weak-but-real bots (see margins below). Round-2 fixes should treat siege as a third inert bot whose movement works but whose combat path is dead.

## Competence-floor battery results

### vs random (30 games: seeds 1–5 × 3 families × 2 spawns)

| Bot | W-L-D | Avg dmg | Med dmg | Avg capture | Dmg share | Cap share | Avg ticks | Avg ticks in losses | Never-engaged | Elim <300t | Invalid drafts |
|---|---|---|---|---|---|---|---|---|---|---|---|
| mcode-bastion | 30-0-0 | 313.2 | 332.5 | 925.1 | 0.76 | 1 | 355.8 | — | 0/30 | 0 | 0 |
| coder-lancer | 11-19-0 | 280.4 | 285.3 | 297.5 | 0.64 | 0.31 | 1317.4 | 1478.8 | 0/30 | 0 | 0 |
| coder-siege | 0-30-0 | 0 | 0 | 54.9 | 0 | 0.05 | 813.8 | 813.8 | 17/30 | 0 | 0 |
| nemotron-phalanx | 29-1-0 | 296.8 | 295 | 757.4 | 0.71 | 0.98 | 449.1 | 560 | 0/30 | 0 | 0 |
| gemma-raider | 0-30-0 | 0 | 0 | 0 | 0 | 0 | 874.5 | 874.5 | 30/30 | 0 | 0 |
| qwen-flanker | 0-30-0 | 0 | 0 | 0 | 0 | 0 | 874.5 | 874.5 | 30/30 | 0 | 0 |
| house-starter | 29-1-0 | 353.7 | 364 | 277.5 | 0.65 | 0.81 | 384.2 | 363 | 0/30 | 0 | 0 |
| brawler | 29-1-0 | 353.5 | 356 | 187.7 | 0.69 | 0.99 | 385.8 | 434 | 0/30 | 0 | 0 |
| holder | 22-8-0 | 242.4 | 320.5 | 580.5 | 0.73 | 0.71 | 562.1 | 932 | 6/30 | 0 | 0 |
| hunter | 6-24-0 | 165.8 | 134.5 | 227.8 | 0.46 | 0.22 | 852.5 | 930.2 | 0/30 | 0 | 0 |
| random | 15-15-0 | 276 | 290.7 | 168.6 | 0.5 | 0.5 | 651.4 | 651.4 | 0/30 | 0 | 0 |

### vs brawler (30 games: seeds 1–5 × 3 families × 2 spawns)

| Bot | W-L-D | Avg dmg | Med dmg | Avg capture | Dmg share | Cap share | Avg ticks | Avg ticks in losses | Never-engaged | Elim <300t | Invalid drafts |
|---|---|---|---|---|---|---|---|---|---|---|---|
| mcode-bastion | 18-12-0 | 323 | 349.7 | 210.1 | 0.5 | 0.91 | 407 | 367.6 | 0/30 | 1 | 0 |
| coder-lancer | 0-30-0 | 141.2 | 134.9 | 28.1 | 0.37 | 0.03 | 664.2 | 664.2 | 0/30 | 0 | 0 |
| coder-siege | 0-30-0 | 1.1 | 0 | 1 | 0.01 | 0 | 496.1 | 496.1 | 29/30 | 0 | 0 |
| nemotron-phalanx | 16-14-0 | 277.1 | 280.7 | 70.3 | 0.49 | 0.3 | 453.6 | 463 | 2/30 | 1 | 0 |
| gemma-raider | 0-30-0 | 0 | 0 | 0 | 0 | 0 | 516.1 | 516.1 | 30/30 | 0 | 0 |
| qwen-flanker | 0-30-0 | 0 | 0 | 0 | 0 | 0 | 516.1 | 516.1 | 30/30 | 0 | 0 |
| house-starter | 14-16-0 | 219.4 | 226.2 | 201.3 | 0.45 | 0.58 | 381.7 | 340.1 | 0/30 | 11 | 0 |
| brawler | 15-15-0 | 260.7 | 273 | 145.6 | 0.5 | 0.5 | 410.1 | 410.1 | 0/30 | 7 | 0 |
| holder | 7-23-0 | 224.1 | 290 | 57.3 | 0.47 | 0.15 | 515.6 | 568.6 | 6/30 | 5 | 0 |
| hunter | 0-30-0 | 123 | 125.5 | 27.8 | 0.31 | 0.06 | 411.4 | 411.4 | 1/30 | 11 | 0 |
| random | 1-29-0 | 161.5 | 162.1 | 1.9 | 0.31 | 0.01 | 385.8 | 384.1 | 0/30 | 2 | 0 |

### vs house-starter (30 games: seeds 1–5 × 3 families × 2 spawns)

| Bot | W-L-D | Avg dmg | Med dmg | Avg capture | Dmg share | Cap share | Avg ticks | Avg ticks in losses | Never-engaged | Elim <300t | Invalid drafts |
|---|---|---|---|---|---|---|---|---|---|---|---|
| mcode-bastion | 30-0-0 | 327.2 | 335.1 | 346.1 | 0.63 | 0.91 | 324.1 | — | 0/30 | 0 | 0 |
| coder-lancer | 0-30-0 | 176.5 | 171.6 | 42.9 | 0.43 | 0.04 | 739.1 | 739.1 | 0/30 | 0 | 0 |
| coder-siege | 0-30-0 | 8.4 | 0 | 6.7 | 0.05 | 0.01 | 455.4 | 455.4 | 23/30 | 0 | 0 |
| nemotron-phalanx | 7-23-0 | 248.5 | 245.4 | 33.4 | 0.41 | 0.2 | 424 | 428.3 | 0/30 | 0 | 0 |
| gemma-raider | 0-30-0 | 0 | 0 | 0 | 0 | 0 | 362.6 | 362.6 | 30/30 | 0 | 0 |
| qwen-flanker | 0-30-0 | 0 | 0 | 0 | 0 | 0 | 362.6 | 362.6 | 30/30 | 0 | 0 |
| house-starter | 15-15-0 | 279.8 | 291 | 136.3 | 0.5 | 0.5 | 433.9 | 433.9 | 0/30 | 4 | 0 |
| brawler | 16-14-0 | 264.1 | 285 | 147.7 | 0.55 | 0.42 | 381.7 | 429.4 | 2/30 | 7 | 0 |
| holder | 11-19-0 | 232.8 | 279.4 | 220.7 | 0.49 | 0.42 | 394.6 | 387.2 | 6/30 | 2 | 0 |
| hunter | 0-30-0 | 70.2 | 60.5 | 32.6 | 0.21 | 0.05 | 524.4 | 524.4 | 7/30 | 6 | 0 |
| random | 1-29-0 | 186.8 | 205.6 | 66.7 | 0.35 | 0.19 | 384.2 | 384.9 | 0/30 | 3 | 0 |

### Aggregate (90 games per bot)

| Bot | W-L-D | Win rate | Avg dmg | Avg capture | Dmg share | Cap share | Avg ticks | Never-engaged | Elim <300t | Exceptions | Timeouts |
|---|---|---|---|---|---|---|---|---|---|---|---|
| mcode-bastion | 78-12-0 | 0.87 | 321.1 | 493.8 | 0.61 | 0.96 | 362.3 | 0/90 | 1 | 0 | 0 |
| coder-lancer | 11-79-0 | 0.12 | 199.4 | 122.8 | 0.49 | 0.12 | 906.9 | 0/90 | 0 | 0 | 0 |
| coder-siege | 0-90-0 | 0 | 3.2 | 20.9 | 0.02 | 0.02 | 588.4 | 69/90 | 0 | 0 | 0 |
| nemotron-phalanx | 52-38-0 | 0.58 | 274.2 | 287 | 0.52 | 0.73 | 442.2 | 2/90 | 1 | 0 | 0 |
| gemma-raider | 0-90-0 | 0 | 0 | 0 | 0 | 0 | 584.4 | 90/90 | 0 | 0 | 0 |
| qwen-flanker | 0-90-0 | 0 | 0 | 0 | 0 | 0 | 584.4 | 90/90 | 0 | 0 | 0 |
| house-starter | 58-32-0 | 0.64 | 284.3 | 205.1 | 0.54 | 0.64 | 399.9 | 0/90 | 15 | 0 | 0 |
| brawler | 60-30-0 | 0.67 | 292.7 | 160.3 | 0.58 | 0.58 | 392.5 | 2/90 | 14 | 0 | 0 |
| holder | 40-50-0 | 0.44 | 233.1 | 286.1 | 0.54 | 0.5 | 490.8 | 18/90 | 7 | 0 | 0 |
| hunter | 6-84-0 | 0.07 | 119.7 | 96.1 | 0.33 | 0.13 | 596.1 | 8/90 | 17 | 0 | 0 |
| random | 17-73-0 | 0.19 | 208.1 | 79.1 | 0.39 | 0.27 | 473.8 | 0/90 | 5 | 0 | 0 |

Reading the tables: the three inert bots are separated from everything else by orders of magnitude on damage and engagement, not by win rate alone — hunter wins only 6/90 and coder-lancer 11/90, yet both deal 120–200 average damage and engage in ≥91% of games. Win rate vs brawler/house-starter does not separate weak-but-real from inert (hunter and lancer both go 0–30 vs brawler); damage, capture and engagement do. Survival (elim <300t) does not separate either: the inert bots are never eliminated early because opponents win by hill lock, which is exactly why the current smoke test passed all three.

## Recommended competence floor

The current smoke (server/server.mjs `smokeTest`: 3 games vs house-starter; pass = exceptions 0, timeouts ≤ max(5, 5% of ticks), not eliminated before 300 ticks) is a legality check only. All three inert bots passed it in round 1 (their upload records show smoke passed=true) because opponents beat them by hill lock, not elimination. The floor below **extends** legality with engagement competence; it does not replace any existing check.

**Battery**: candidate vs random and vs house-starter, 30 games each (5 seeds × 3 families × 2 spawns), plus vs brawler 30 games for damage/engagement metrics only (no win threshold vs brawler). Use **ladder-style seeds** (500000 + n×7919, as playSet derives) so seed-dependent draft bugs cannot hide. Run **serially**. Cost at this VM's speed: ~15 s per candidate for 90 games.

**Legality (existing smoke, kept, plus one addition)**
1. exceptions = 0; timeouts ≤ max(5, 5% of ticks) per smoke game; not eliminated <300 ticks (existing).
2. **Draft legality sweep (new)**: call draft() at seeds {1, 1000, 20261225, 500000} and 5 large random seeds; every returned draft must be 3–6 known kinds costing ≤100. (gemma-raider fails at every seed ≥1000: 7 units, 144 pts. All other current bots pass at all seeds.)

**Tier A — alive (vs random, 30 games)**
3. moveTicks > 0 in every game (the squad actually moves). gemma-raider and qwen-flanker: moveTicks 0 in 90/90 battery games. coder-siege and every competent bot: >0 in 90/90. Binary margin.
4. Invalid drafts = 0/30 at ladder seeds (draftInfo = "controller" in every replay header).

**Tier B — competent (aggregate 90 games unless stated)**
5. Average damage ≥ 50/game **and** median damage vs random > 0. Margins: inert ceiling = coder-siege 3.2 avg (median 0 vs every opponent); weakest competent = hunter 119.7 avg (median 134.5 vs random). Threshold 50 is ~15× the inert ceiling and ~2.4× below the weakest competent bot.
6. Engaged rate ≥ 60% (games with damage ≥25 or capture ≥25). Margins: gemma/qwen 0%, siege 23% (21/90); lowest competent = holder 80% (72/90), then hunter 91%, lancer/random 100%.
7. Damage share ≥ 0.15 (own damage / total damage). Margins: siege 0.02, gemma/qwen 0.00; weakest competent = hunter 0.33, random 0.39.
8. Vs random: wins + draws ≥ 3/30, **or** (avg capture ≥150 and avg damage ≥50) as a hill-specialist path. Margins: siege 0 wins, capture 54.9, damage 0; weakest competent vs random = hunter 6 wins, capture 227.8, damage 165.8; lancer 11 wins. A bot with a true 20% win rate vs random passes the 3/30 bar with ~96% probability (binomial); the damage/engagement bars above are the sharper separators and carry the decision.

**How the current field scores against this floor**

| Bot | Tier A | Tier B | Verdict |
|---|---|---|---|
| mcode-bastion | pass | pass (dmg 321, engaged 100%, share 0.61, 30W vs random) | competent |
| nemotron-phalanx | pass | pass (dmg 274, engaged 98%, share 0.52, 29W) | competent |
| coder-lancer | pass | pass (dmg 199, engaged 100%, share 0.49, 11W) | competent (hill-weak) |
| house-starter / brawler / holder | pass | pass | competent (measuring stick) |
| hunter | pass | pass (dmg 120, engaged 91%, share 0.33, 6W) | weak but real — the floor's calibration bot |
| random | pass | pass (dmg 208, engaged 100%, share 0.39, 15W mirror) | weak but real |
| coder-siege | pass (moves; drafts legal) | **fail** (dmg 3.2, engaged 23%, share 0.02, 0W) | inert in combat — rating 884 is an artifact of inert opponents |
| gemma-raider | **fail** (moveTicks 0; draft illegal at ladder seeds) | fail (all zeros) | inert |
| qwen-flanker | **fail** (moveTicks 0) | fail (all zeros) | inert |

Design notes: thresholds sit in the empty band between the inert cluster (avg damage 0–3.2, engaged 0–23%, share 0–0.02) and the weakest real bot (hunter: 119.7, 91%, 0.33), so the floor is insensitive to small sim or seed changes. Win thresholds are deliberately confined to the random matchup, where weak-but-real bots demonstrably win (hunter 6/30, lancer 11/30); brawler/house-starter win bars would fail hunter and lancer and measure the opponent, not the candidate. Re-calibrate only if a future house bot lands inside the empty band.

## Glicko-2 recompute sanity check

Recomputed ratings from scratch with server/glicko.mjs: all 11 bots start 1200/350/0.06; the 90 matches applied sequentially in db insertion order (the server's play order), each game updating both bots from pre-game ratings exactly as playGame does.

- **Final ratings: 11/11 match db.json exactly** (rating, RD, vol, and W/L/D/games counters all equal for every bot).
- **Intermediate history: 180/180 match** — every per-match history entry in db.history equals the recomputed rating after that match.
- Mismatches: 0. The stored ladder is exactly reproducible from the match list; no rating drift, no lost or double-applied games.

## Files

- Per-bot diagnostics: `bots/mcode-bastion/DIAGNOSTICS-R2.md`, `bots/coder-lancer/DIAGNOSTICS-R2.md`, `bots/coder-siege/DIAGNOSTICS-R2.md`, `bots/nemotron-phalanx/DIAGNOSTICS-R2.md`, `bots/gemma-raider/DIAGNOSTICS-R2.md`, `bots/qwen-flanker/DIAGNOSTICS-R2.md` — numbers table, loss autopsy, top-3 failures with next-version fix directions.
- Scratch (coordinator to gitignore/remove): `.r2data/` — db.json + 90 replays copied from the Thor, analysis/battery/probe scripts and JSON outputs (analysis.json, battery-<bot>.json, probes.log, battery-serial.log).
- No server/sim code modified; no git operations performed.
