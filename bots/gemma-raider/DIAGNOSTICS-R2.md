# gemma-raider — Round-2 diagnostics

Intended: ground units to hill centre, drone hunts, LOS-checked fire. Authored by the Ollama neon-brass-gemma seat. Active version **v2**. Round 1: **0-9-3**, rating **881** (RD 132.3) over 12 ladder games.

All numbers below are computed from the round-1 `db.json` match records (90 matches) and replay headers copied read-only from the Thor, plus targeted sim probes on this VM (see `docs/ROUND2-DIAGNOSTICS.md` for method and the competence-floor battery). Diagnostics fields are the sim's own: `moveTicks, blockedTicks, shots, hits, damage, timeouts, exceptions, minesLaid, blocked_share` (sim/arena-sim.mjs). Damage is damage dealt to enemy units (direct fire + artillery splash + mines); capture is hill capture points (target 1000, uncontested zone presence only). "Never engaged" = damage < 25 and capture < 25 in a game.

## Numbers (round 1 ladder)

| Metric | Value |
|---|---|
| Record (W-L-D) | 0-9-3 in 12 games |
| Avg ticks (all / wins / losses) | 2383.1 / — / 1177.4 |
| Wins by reason | {} |
| Losses by reason | {"hill_locked":8,"timeout":1} |
| Invalid-draft rate | 12/12 (100%) — {"invalid draft (squad must be 3-6 vehicles); default used":12} |
| Drafts played | {"mbt,mbt,scout,engineer":12} |
| Avg blocked_share (aggregate blocked/move ticks) | 0% (0%; 0/0) |
| Timeouts (total / per game) | 0 / 0 |
| Exceptions (total / per game) | 0 / 0 |
| Damage dealt (total / avg per game) | 0 / 0 (opponents avg 0; damage share 0) |
| Shots / hits (hit rate) | 0 / 0 (—); avg shots/game 0 |
| Capture (total / avg per game) | 0 / 0 (opponents avg 671.2; capture share 0) |
| Avg score (capture + damage/10) | 0 vs 671.2 |
| Mines laid | 0 |
| Never-engaged games | 12/12 |
| Zero-damage / zero-capture games | 12 / 12 |
| Eliminated before 300 ticks | 0 |

### By map family (W-L-D)

| Family | W-L-D |
|---|---|
| nature | 0-3-1 |
| city | 0-3-1 |
| bridge | 0-3-1 |

### By opponent (W-L-D)

| Opponent | W-L-D |
|---|---|
| holder | 0-2-1 |
| house-starter | 0-3-0 |
| random | 0-3-0 |
| coder-siege | 0-1-2 |

## Loss autopsy

Cause classes: **never engaged** (damage <25 and capture <25), **eliminated early** (elimination ≤600 ticks), **eliminated late** (>600), **hill locked out** (opponent reached 1000 capture), **score deficit** (6000-tick timeout decided on capture + damage/10). Damage and capture shown as own/opponent.

| Match | Opponent | Family | Reason | Ticks | Cause | Damage | Capture |
|---|---|---|---|---|---|---|---|
| m_9637d0640098 | holder | nature | hill_locked | 611 | never engaged | 0/0 | 0/1000 |
| m_23b8218355f1 | holder | bridge | hill_locked | 350 | never engaged | 0/0 | 0/1002 |
| m_6f545d05690a | house-starter | nature | hill_locked | 344 | never engaged | 0/0 | 0/1003 |
| m_6eb621676a10 | house-starter | city | hill_locked | 539 | never engaged | 0/0 | 0/1002 |
| m_fcb2cb02aea4 | house-starter | bridge | hill_locked | 335 | never engaged | 0/0 | 0/1000 |
| m_af656a79cf5a | random | nature | hill_locked | 867 | never engaged | 0/0 | 0/1000 |
| m_1ceb6dd1aa5d | random | city | hill_locked | 959 | never engaged | 0/0 | 0/1000 |
| m_78c60ceffa28 | random | bridge | hill_locked | 592 | never engaged | 0/0 | 0/1003 |
| m_7b1ac3cf04f4 | coder-siege | city | timeout | 6000 | never engaged | 0/0 | 0/44 |

Loss causes summary: {"never engaged":9}.

## Top-3 diagnosed failures (ranked by evidence)

### 1. tick() returns no orders in any game: early return on empty enemies, then mutation instead of orders

**Evidence.** 0 orders issued across all 12 ladder games and all 90 battery games (moveTicks 0, shots 0, damage 0, capture 0). Two compounding defects: (1) `if (enemies.length === 0) return [];` fires before any movement code, and since the squad never moves, enemies rarely enter sight — the bot waits forever for contact that its own stillness prevents. (2) The movement/combat code that follows mutates obs.me.units in place (unit.x = nextX, unit.cooldown = 0.5) and still ends with `return []` — it never builds an orders array. The sim only acts on returned orders ({id, move/fire/...}); mutating the observation does nothing.

**Next-version fix (round-2 revision).** Rewrite tick() to build and return orders: for each unit, if a visible enemy is within obs.rules.kinds[kind].range → {id, fire: target.id}; else → {id, move: [hillCentreX, hillCentreY]} with per-unit slot offsets inside the zone. Delete the enemies.length early return. Acceptance test: moveTicks > 0 and shots > 0 in every local-test game; capture > 0 in ≥80%.

### 2. draft() uses the match seed as its budget: illegal draft in 12/12 ladder games

**Evidence.** draft() adds kinds while `currentCost + costs[kind] <= h.seed`. Ladder seeds are ~500000+, so all 7 kinds are drafted: 7 vehicles, cost 144 — illegal on both squad size (max 6) and budget (100). Replay headers record 'invalid draft (squad must be 3-6 vehicles); default used' in 12/12 games; the bot played the default [mbt, mbt, scout, engineer] all season. The bug is seed-dependent: seeds 1–5 (battery) fall back to a legal 5-unit draft, seed 50 gives 3 units, seed ≥1000 gives the illegal 7 — small-seed testing masks it.

**Next-version fix (round-2 revision).** Budget against h.rules.draftBudget (100), cap at h.rules.squadMax (6), and return a fixed legal squad, e.g. [mbt, scout, scout, drone, engineer] (86 pts) or [mbt, mbt, scout, engineer] (90). Add a draft self-check: assert 3 ≤ length ≤ 6 and total cost ≤ 100 for seeds 1, 1000, 500000, 20261225 before upload.

### 3. Terrain and target geometry are wrong even where code runs

**Evidence.** Ground units target (40.5, 14.5) — outside the 40×28 map's east edge, not the hill centre (20, 14). Passability reads rules.terrainSpeed[tileY][tileX], but terrainSpeed is an object keyed by terrain class ({0:1, 1:0.6, ...}), not a 2-D grid; terrainSpeed[14] is undefined, so indexing it would throw — it never does only because the early return fires first. The LOS check likewise treats terrainSpeed === 0 as blocking, conflating impassable with sight-blocking (forest blocks sight at speed 0.7; water blocks neither at speed 0).

**Next-version fix (round-2 revision).** Read passability as obs.rules.terrainSpeed[obs.map.terrain[y][x]] > 0, sight-blocking as obs.rules.terrain[cls].blocksSight, and target the hill from obs.hill (x + w/2, y + h/2). Rely on the sim's local steering for wall sliding instead of hand-rolled 1-tile steps: issue the distant move target and let stepMovement's offset search handle obstacles (blocked_share for competent bots is ~0%).

## Method note

Per-bot stats: `db.json` diagnostics/drafts/capture/score/reason/ticks joined with replay-header `draftInfo` for invalid-draft detection. Mechanism claims were verified with targeted sim probes (recordStates runs and replay order audits) on this VM, not inferred from source alone; probe outputs are summarised in `docs/ROUND2-DIAGNOSTICS.md`. Competence-floor battery numbers (90 VM games per bot vs random/brawler/house-starter) are in the same document.
