# coder-lancer — Round-2 diagnostics

Scout/drone hill-rush with focus fire and kiting. Authored by the Coder LLM seat. Active version **v2**. Round 1: **10-10-1**, rating **1274** (RD 85.8) over 21 ladder games.

All numbers below are computed from the round-1 `db.json` match records (90 matches) and replay headers copied read-only from the Thor, plus targeted sim probes on this VM (see `docs/ROUND2-DIAGNOSTICS.md` for method and the competence-floor battery). Diagnostics fields are the sim's own: `moveTicks, blockedTicks, shots, hits, damage, timeouts, exceptions, minesLaid, blocked_share` (sim/arena-sim.mjs). Damage is damage dealt to enemy units (direct fire + artillery splash + mines); capture is hill capture points (target 1000, uncontested zone presence only). "Never engaged" = damage < 25 and capture < 25 in a game.

## Numbers (round 1 ladder)

| Metric | Value |
|---|---|
| Record (W-L-D) | 10-10-1 in 21 games |
| Avg ticks (all / wins / losses) | 1886 / 2108.7 / 1252 |
| Wins by reason | {"hill_locked":7,"elimination":1,"timeout":2} |
| Losses by reason | {"hill_locked":9,"timeout":1} |
| Invalid-draft rate | 0/21 (0%) — {"controller":21} |
| Drafts played | {"scout,scout,drone,mbt,engineer":21} |
| Avg blocked_share (aggregate blocked/move ticks) | 0% (0%; 1/49240) |
| Timeouts (total / per game) | 0 / 0 |
| Exceptions (total / per game) | 0 / 0 |
| Damage dealt (total / avg per game) | 2909.2 / 138.5 (opponents avg 122.6; damage share 0.53) |
| Shots / hits (hit rate) | 315 / 294 (0.93); avg shots/game 15 |
| Capture (total / avg per game) | 8546 / 407 (opponents avg 441; capture share 0.48) |
| Avg score (capture + damage/10) | 420.8 vs 453.3 |
| Mines laid | 0 |
| Never-engaged games | 1/21 |
| Zero-damage / zero-capture games | 5 / 1 |
| Eliminated before 300 ticks | 0 |

### By map family (W-L-D)

| Family | W-L-D |
|---|---|
| nature | 1-5-1 |
| city | 6-1-0 |
| bridge | 3-4-0 |

### By opponent (W-L-D)

| Opponent | W-L-D |
|---|---|
| nemotron-phalanx | 5-3-1 |
| holder | 2-4-0 |
| random | 1-2-0 |
| hunter | 2-1-0 |

## Loss autopsy

Cause classes: **never engaged** (damage <25 and capture <25), **eliminated early** (elimination ≤600 ticks), **eliminated late** (>600), **hill locked out** (opponent reached 1000 capture), **score deficit** (6000-tick timeout decided on capture + damage/10). Damage and capture shown as own/opponent.

| Match | Opponent | Family | Reason | Ticks | Cause | Damage | Capture |
|---|---|---|---|---|---|---|---|
| m_9b33e4df81e0 | holder | nature | hill_locked | 628 | hill locked out | 147.8/247.9 | 53/1001 |
| m_a9203338d2ca | holder | bridge | hill_locked | 495 | hill locked out | 131.4/231.5 | 49/1002 |
| m_f5eaa3ad0ad4 | random | nature | hill_locked | 1301 | hill locked out | 211/162 | 62/1000 |
| m_74edc63aa48f | random | bridge | hill_locked | 1170 | hill locked out | 368.6/238.5 | 118/1000 |
| m_21c5d6cfd10b | nemotron-phalanx | nature | hill_locked | 536 | hill locked out | 64/210 | 163/1000 |
| m_42b8773c1f6f | nemotron-phalanx | bridge | hill_locked | 516 | hill locked out | 64/204 | 198/1002 |
| m_fa8178c699d4 | holder | nature | hill_locked | 454 | hill locked out | 136/256.4 | 9/1002 |
| m_e9da86ca18c7 | holder | bridge | hill_locked | 580 | hill locked out | 272.2/254.7 | 47/1000 |
| m_34cfedc12c7a | nemotron-phalanx | city | hill_locked | 840 | hill locked out | 178/138 | 262/1001 |
| m_cafcd03f149d | hunter | nature | timeout | 6000 | score deficit | 253/159 | 3/85 |

Loss causes summary: {"hill locked out":9,"score deficit":1}.

## Top-3 diagnosed failures (ranked by evidence)

### 1. Units park on the hill-zone corner (18, 12), outside the capture zone

**Evidence.** Scout, drone and MBT all move to [hill.x, hill.y] = (18, 12), the zone's corner point. The sim stops a unit within 0.15 tiles of its target and the zone requires x ≥ 18 and y ≥ 12, so units settle just outside. Probe (seed 1, nature, vs random): scout ends at (17.90, 11.99), MBT at (18.22, 11.48) — both outside; the drone sits in-zone but drones cannot capture. Ladder consequence: 9 of 10 losses are hill_locked with lancer capture 9–262 vs opponent 1000+; even its hill wins take 707–1555 ticks (avg win 2109 ticks overall) because only overshooting units accumulate capture.

**Next-version fix (round-2 revision).** Move to the zone centre [hill.x + hill.w/2, hill.y + hill.h/2] = (20, 14), and give each capturing unit a distinct slot inside the zone (e.g. centre ±1 tile) so congestion (0.55-tile stacking rule) does not queue them on the corner. Verify with a probe: every ground unit's end position satisfies 18 ≤ x < 22, 12 ≤ y < 16, and time-to-1000-capture vs random drops under ~500 ticks.

### 2. The engineer never moves and never mines

**Evidence.** minesLaid = 0 across 21 ladder games. In tick(), the engineer branch only issues a mine order if the engineer is already in the hill — but no branch ever gives the engineer a move order (scout/drone/MBT branches `continue` before it; the fallthrough only fires). Probe: engineer ends the game at its spawn (1.5, 18.4) with full HP. One of five draft slots (18 of 96 points) is dead weight, and the draft's capturing strength is effectively 2 scouts + 1 MBT (drone cannot capture).

**Next-version fix (round-2 revision).** Give the engineer the same hill-centre move order as the MBT, plus: when inside the zone and minesLeft > 0, lay a mine every mineCooldown (100 ticks) on its current tile. That turns a dead slot into a fourth capturer and a mine layer on the zone the enemy must enter.

### 3. Kiting retreat runs the wrong way for half the games and abandons the hill

**Evidence.** The retreat branch reads `unit.side`, which does not exist on obs.me.units entries (id/kind/x/y/hp/maxHp/air/cooldown/stun/minesLeft), so direction is always −1 and the retreat target is always unit.x + 3 (east). As side 1 (east spawn) a hurt unit retreats toward the enemy; probe: a 12-HP scout ends at (39.5, 11.98), the enemy's spawn edge. Retreat also pulls units out of the zone, pausing capture while contested. Ladder: lancer out-damages opponents in several hill losses (368.6 vs 238.5; 272.2 vs 254.7) yet still loses the capture race 118–1000 and 47–1000.

**Next-version fix (round-2 revision).** Use obs.side (present on the observation) for retreat direction, retreat toward the unit's own zone slot rather than 3 tiles east/west, and do not retreat a unit that is currently capturing unless HP < 25%. Add a local-test assertion: no unit ends a game within 2 tiles of the enemy spawn edge.

## Method note

Per-bot stats: `db.json` diagnostics/drafts/capture/score/reason/ticks joined with replay-header `draftInfo` for invalid-draft detection. Mechanism claims were verified with targeted sim probes (recordStates runs and replay order audits) on this VM, not inferred from source alone; probe outputs are summarised in `docs/ROUND2-DIAGNOSTICS.md`. Competence-floor battery numbers (90 VM games per bot vs random/brawler/house-starter) are in the same document.
