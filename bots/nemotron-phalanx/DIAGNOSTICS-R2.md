# nemotron-phalanx — Round-2 diagnostics

Phalanx: group advance to hill, focus fire on lowest-HP enemy, engineer mines, support heals. Authored by the Ollama nemotron-3-nano:30b seat. Active version **v2**. Round 1: **13-9-2**, rating **1292** (RD 82.8) over 24 ladder games.

All numbers below are computed from the round-1 `db.json` match records (90 matches) and replay headers copied read-only from the Thor, plus targeted sim probes on this VM (see `docs/ROUND2-DIAGNOSTICS.md` for method and the competence-floor battery). Diagnostics fields are the sim's own: `moveTicks, blockedTicks, shots, hits, damage, timeouts, exceptions, minesLaid, blocked_share` (sim/arena-sim.mjs). Damage is damage dealt to enemy units (direct fire + artillery splash + mines); capture is hill capture points (target 1000, uncontested zone presence only). "Never engaged" = damage < 25 and capture < 25 in a game.

## Numbers (round 1 ladder)

| Metric | Value |
|---|---|
| Record (W-L-D) | 13-9-2 in 24 games |
| Avg ticks (all / wins / losses) | 1082.1 / 497.6 / 833.6 |
| Wins by reason | {"elimination":4,"hill_locked":9} |
| Losses by reason | {"hill_locked":7,"elimination":2} |
| Invalid-draft rate | 0/24 (0%) — {"controller":24} |
| Drafts played | {"mbt,aa,support,engineer":24} |
| Avg blocked_share (aggregate blocked/move ticks) | 0% (0%; 0/13178) |
| Timeouts (total / per game) | 0 / 0 |
| Exceptions (total / per game) | 0 / 0 |
| Damage dealt (total / avg per game) | 3512.8 / 146.4 (opponents avg 111.2; damage share 0.57) |
| Shots / hits (hit rate) | 332 / 321 (0.97); avg shots/game 13.8 |
| Capture (total / avg per game) | 10635 / 443.1 (opponents avg 356.6; capture share 0.55) |
| Avg score (capture + damage/10) | 457.8 vs 367.7 |
| Mines laid | 80 |
| Never-engaged games | 6/24 |
| Zero-damage / zero-capture games | 7 / 12 |
| Eliminated before 300 ticks | 1 |

### By map family (W-L-D)

| Family | W-L-D |
|---|---|
| nature | 4-2-2 |
| city | 6-2-0 |
| bridge | 3-5-0 |

### By opponent (W-L-D)

| Opponent | W-L-D |
|---|---|
| coder-lancer | 3-5-1 |
| holder | 3-2-1 |
| random | 6-0-0 |
| brawler | 1-2-0 |

## Loss autopsy

Cause classes: **never engaged** (damage <25 and capture <25), **eliminated early** (elimination ≤600 ticks), **eliminated late** (>600), **hill locked out** (opponent reached 1000 capture), **score deficit** (6000-tick timeout decided on capture + damage/10). Damage and capture shown as own/opponent.

| Match | Opponent | Family | Reason | Ticks | Cause | Damage | Capture |
|---|---|---|---|---|---|---|---|
| m_6c2298a274fd | holder | bridge | hill_locked | 1057 | hill locked out | 154/274 | 0/1000 |
| m_09d6a584fd71 | brawler | nature | elimination | 335 | eliminated early | 259/354 | 0/114 |
| m_8c9c6c4d6989 | brawler | bridge | elimination | 295 | eliminated early | 151.4/342 | 0/102 |
| m_c5b614e2fddf | coder-lancer | nature | hill_locked | 1555 | never engaged | 0/0 | 0/1000 |
| m_ae87150a4269 | coder-lancer | city | hill_locked | 1059 | hill locked out | 100/112 | 0/1000 |
| m_59af0990041b | coder-lancer | bridge | hill_locked | 1124 | never engaged | 0/0 | 0/1000 |
| m_5f270f4f89dc | holder | bridge | hill_locked | 397 | hill locked out | 130/274 | 0/1002 |
| m_4086de4c40ba | coder-lancer | city | hill_locked | 973 | never engaged | 0/0 | 0/1000 |
| m_624851683497 | coder-lancer | bridge | hill_locked | 707 | never engaged | 0/0 | 0/1001 |

Loss causes summary: {"hill locked out":3,"eliminated early":2,"never engaged":4}.

## Top-3 diagnosed failures (ranked by evidence)

### 1. Freeze-on-contact: any visible enemy stops all movement, even out of weapon range

**Evidence.** In tick(), if getTarget() returns any visible enemy, every unit issues a fire order and `continue`s — no unit moves while any enemy is visible anywhere. Fire orders out of range are discarded by the sim, so the phalanx can freeze permanently at sight-range edge. Probe (seed 3, bridge, vs coder-lancer): nemotron's last movement is tick 90 of 1938; it sits 7.0–8.0 tiles from the nearest enemy — beyond MBT range 6 and support/engineer range 4 — firing 0 shots while lancer captures 1000 uncontested. Ladder: 4 of 9 losses are never-engaged (0 damage, 0 capture), all vs coder-lancer; capture is 0 in every one of the 9 losses; 12 of 24 games have zero capture.

**Next-version fix (round-2 revision).** Fire only when the target is within the unit's own weapon range (obs.rules.kinds[kind].range); otherwise keep advancing toward the hill slot. Restructure per unit: if target in range → fire (and optionally hold); else → move to hill slot. This one change converts the 4 frozen losses into contested games. Acceptance test: zero-capture games vs coder-lancer in local-test drop from 4/9 to 0.

### 2. Standing still loses DPS races to two-MBT drafts (house-starter, brawler)

**Evidence.** Battery vs house-starter: 7–23, 22 losses by elimination, median capture 0. Battery vs brawler: 16–14 with 12 elimination losses. Ladder losses to brawler are eliminations at 335t and 295t (damage 259 vs 354; 151 vs 342). The phalanx trades fire from wherever contact happens; house-starter/brawler close to range 6 with two MBTs (volley 44–48) against phalanx volley 35 (mbt 16 + aa 10 + engineer 5 + support 4), and the support's heal (6 per 24 ticks) cannot cover focus fire on a stationary target.

**Next-version fix (round-2 revision).** Add range-keeping: units with range ≥ 6 (mbt, aa) hold at 5–6 tiles from the focus target and step back when an enemy MBT closes under 4 tiles, keeping the support within heal range 3 of the MBT. If the freeze fix lands first, re-measure: advancing into the zone while firing also contests capture, which standing still never does (capture share vs house-starter in battery: 0.20).

### 3. Support and engineer abandon the hill mission

**Evidence.** The support branch `continue`s whenever any ally is damaged — it chases the most-damaged ally and holds next to it, never capturing. The engineer lays a mine only on the closest enemy's current tile (a tile the enemy has already left; mines trigger on entry) and only when an enemy is visible; 80 mines laid in 24 games produced no measurable damage edge (damage share 0.57 overall, but 0 in the 4 frozen losses). Bridge is the weak family (3–5 ladder; both brawler elimination losses include bridge 295t).

**Next-version fix (round-2 revision).** Support: heal from inside the zone — move to a zone slot first, heal allies within healRange from there (the sim heals automatically; the support only needs to be within 3 tiles and off cooldown). Engineer: mine the zone entry tiles on the enemy side (x = 22 edge as side 0, x = 17 edge as side 1) during the advance, not enemy-occupied tiles.

## Method note

Per-bot stats: `db.json` diagnostics/drafts/capture/score/reason/ticks joined with replay-header `draftInfo` for invalid-draft detection. Mechanism claims were verified with targeted sim probes (recordStates runs and replay order audits) on this VM, not inferred from source alone; probe outputs are summarised in `docs/ROUND2-DIAGNOSTICS.md`. Competence-floor battery numbers (90 VM games per bot vs random/brawler/house-starter) are in the same document.
