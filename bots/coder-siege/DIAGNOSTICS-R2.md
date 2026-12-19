# coder-siege — Round-2 diagnostics

Artillery siege: scout spots, two artillery bombard, MBT screens. Authored by the Coder LLM seat. Active version **v2**. Round 1: **3-11-4**, rating **884** (RD 109.3) over 18 ladder games.

All numbers below are computed from the round-1 `db.json` match records (90 matches) and replay headers copied read-only from the Thor, plus targeted sim probes on this VM (see `docs/ROUND2-DIAGNOSTICS.md` for method and the competence-floor battery). Diagnostics fields are the sim's own: `moveTicks, blockedTicks, shots, hits, damage, timeouts, exceptions, minesLaid, blocked_share` (sim/arena-sim.mjs). Damage is damage dealt to enemy units (direct fire + artillery splash + mines); capture is hill capture points (target 1000, uncontested zone presence only). "Never engaged" = damage < 25 and capture < 25 in a game.

## Numbers (round 1 ladder)

| Metric | Value |
|---|---|
| Record (W-L-D) | 3-11-4 in 18 games |
| Avg ticks (all / wins / losses) | 2474.9 / 4627 / 606.2 |
| Wins by reason | {"hill_locked":1,"timeout":2} |
| Losses by reason | {"hill_locked":11} |
| Invalid-draft rate | 0/18 (0%) — {"controller":18} |
| Drafts played | {"artillery,artillery,scout,mbt":18} |
| Avg blocked_share (aggregate blocked/move ticks) | 0.8% (0.1%; 47/57781) |
| Timeouts (total / per game) | 0 / 0 |
| Exceptions (total / per game) | 0 / 0 |
| Damage dealt (total / avg per game) | 0 / 0 (opponents avg 114.1; damage share 0) |
| Shots / hits (hit rate) | 0 / 0 (—); avg shots/game 0 |
| Capture (total / avg per game) | 1895 / 105.3 (opponents avg 611.9; capture share 0.15) |
| Avg score (capture + damage/10) | 105.3 vs 623.4 |
| Mines laid | 0 |
| Never-engaged games | 13/18 |
| Zero-damage / zero-capture games | 18 / 11 |
| Eliminated before 300 ticks | 0 |

### By map family (W-L-D)

| Family | W-L-D |
|---|---|
| nature | 0-4-2 |
| city | 3-3-0 |
| bridge | 0-4-2 |

### By opponent (W-L-D)

| Opponent | W-L-D |
|---|---|
| random | 0-6-0 |
| brawler | 0-3-0 |
| holder | 1-2-0 |
| gemma-raider | 1-0-2 |
| qwen-flanker | 1-0-2 |

## Loss autopsy

Cause classes: **never engaged** (damage <25 and capture <25), **eliminated early** (elimination ≤600 ticks), **eliminated late** (>600), **hill locked out** (opponent reached 1000 capture), **score deficit** (6000-tick timeout decided on capture + damage/10). Damage and capture shown as own/opponent.

| Match | Opponent | Family | Reason | Ticks | Cause | Damage | Capture |
|---|---|---|---|---|---|---|---|
| m_bffd45c40dff | brawler | nature | hill_locked | 424 | never engaged | 0/194 | 1/1000 |
| m_878f142b1e35 | brawler | city | hill_locked | 505 | never engaged | 0/188 | 4/1001 |
| m_e3652c2b8d1e | brawler | bridge | hill_locked | 435 | never engaged | 0/188 | 0/1002 |
| m_76e626b422d1 | holder | nature | hill_locked | 439 | never engaged | 0/196 | 0/1000 |
| m_39249fc07def | holder | bridge | hill_locked | 350 | never engaged | 0/196 | 0/1002 |
| m_2e47e1d78c39 | random | nature | hill_locked | 731 | never engaged | 0/181.2 | 0/1001 |
| m_aaffd10bc041 | random | city | hill_locked | 1017 | hill locked out | 0/179 | 756/1002 |
| m_4ca1bf11753c | random | bridge | hill_locked | 606 | never engaged | 0/176.8 | 0/1003 |
| m_d17be716038c | random | nature | hill_locked | 725 | never engaged | 0/180.8 | 0/1001 |
| m_35031e19e956 | random | city | hill_locked | 889 | hill locked out | 0/191.8 | 46/1001 |
| m_e80ac4f5a71c | random | bridge | hill_locked | 547 | never engaged | 0/182.8 | 0/1002 |

Loss causes summary: {"never engaged":9,"hill locked out":2}.

## Top-3 diagnosed failures (ranked by evidence)

### 1. It never sees enemies: the visibility filter tests a field that does not exist

**Evidence.** tick() computes `visibleEnemies = enemies.filter(e => e.sight > 0)`. Enemy views (unitView in sim/arena-sim.mjs) carry id/kind/x/y/hp/maxHp/air — no `sight` field — so visibleEnemies is always empty. Consequences cascade: artillery and MBT fire branches never run; 0 shots and 0 damage in all 18 ladder games (battery: avg damage 3.2/game, all from stray artillery shells). The artillery instead fireAt's last-known positions 766 times in one probe game — from its spawn tile (1.5, 10.7), ~18 tiles from the hill, beyond artillery range 11, so the sim discards every order before counting a shot.

**Next-version fix (round-2 revision).** Replace the filter with `const visibleEnemies = enemies;` (obs.enemies is already the fog-filtered visible list). Then fix the artillery branch to always use fireAt (the sim's indirect fire ignores `fire` orders entirely — tryFire returns unless fireAt is an array) and only when 4 ≤ dist ≤ 11; if dist > 11, move the artillery toward the hill until in range instead of firing into the void. Acceptance test: shots > 0 and damage > 100 in ≥80% of local-test games vs house-starter.

### 2. Artillery never advances; the scout holds 10 tiles short of the hill

**Evidence.** Artillery has no move order outside the unreachable too-close branch, so both guns (56 of 96 draft points) sit at spawn all game. The scout moves only while distToHill > 10, then holds; the capture branch later overrides with a move toward (hill.x, hill.y) = (18, 12), the zone corner, where units park outside the zone (probe: scout dies at (17.34, 13.62), MBT dies in-zone at (18.11, 12.08); capture 23). Ladder: capture 0 in 11 of 18 games, never-engaged (damage <25 and capture <25) in 13 of 18; its 3 wins are two 6000-tick timeouts vs the two inert bots (capture 44) and one 1881-tick hill lock vs a holder game that also never engaged.

**Next-version fix (round-2 revision).** Give artillery a firing-position goal: advance to 8–9 tiles from the hill centre on its own side (inside range 11 of the zone, outside minRange 4 of likely enemy positions), then hold and fireAt the lowest-HP visible enemy's tile. Scout: move to zone centre (20, 14) and stay; delete the distToHill > 10 hold. MBT: escort the scout into the zone instead of chasing the closest enemy.

### 3. BFS pathfinding is recomputed from scratch every tick (timeout risk)

**Evidence.** findPath runs up to 3× per tick with queue.shift() and full path-array copying per node, and pathCache is cleared every tick. Ladder timeouts were 0 on the Thor, but the VM battery under parallel load recorded 41 timeouts (>50 ms calls) and 2 exceptions across 90 games — the margin to the 60 ms VM hard timeout (exception) and the smoke rule (timeouts ≤ max(5, 5% of ticks)) is thin on slower hardware.

**Next-version fix (round-2 revision).** Cache paths per (unit, target tile) across ticks (recompute only when the target tile changes or every 50 ticks), and replace queue.shift() with an index pointer. Target: 0 timeouts in a serial local-test run on this VM.

## Method note

Per-bot stats: `db.json` diagnostics/drafts/capture/score/reason/ticks joined with replay-header `draftInfo` for invalid-draft detection. Mechanism claims were verified with targeted sim probes (recordStates runs and replay order audits) on this VM, not inferred from source alone; probe outputs are summarised in `docs/ROUND2-DIAGNOSTICS.md`. Competence-floor battery numbers (90 VM games per bot vs random/brawler/house-starter) are in the same document.
