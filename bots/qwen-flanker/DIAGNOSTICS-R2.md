# qwen-flanker — Round-2 diagnostics

Intended: BFS pathing, flank offsets around the hill, focus fire, retreat at low HP. Authored by the Ollama qwen3.5:9b seat. Active version **v2**. Round 1: **0-10-2**, rating **785** (RD 142.2) over 12 ladder games.

All numbers below are computed from the round-1 `db.json` match records (90 matches) and replay headers copied read-only from the Thor, plus targeted sim probes on this VM (see `docs/ROUND2-DIAGNOSTICS.md` for method and the competence-floor battery). Diagnostics fields are the sim's own: `moveTicks, blockedTicks, shots, hits, damage, timeouts, exceptions, minesLaid, blocked_share` (sim/arena-sim.mjs). Damage is damage dealt to enemy units (direct fire + artillery splash + mines); capture is hill capture points (target 1000, uncontested zone presence only). "Never engaged" = damage < 25 and capture < 25 in a game.

## Numbers (round 1 ladder)

| Metric | Value |
|---|---|
| Record (W-L-D) | 0-10-2 in 12 games |
| Avg ticks (all / wins / losses) | 2791.6 / — / 2149.9 |
| Wins by reason | {} |
| Losses by reason | {"timeout":3,"hill_locked":7} |
| Invalid-draft rate | 0/12 (0%) — {"controller":12} |
| Drafts played | {"mbt,mbt,scout,drone":12} |
| Avg blocked_share (aggregate blocked/move ticks) | 0% (0%; 0/0) |
| Timeouts (total / per game) | 0 / 0 |
| Exceptions (total / per game) | 1 / 0.08 |
| Damage dealt (total / avg per game) | 0 / 0 (opponents avg 0; damage share 0) |
| Shots / hits (hit rate) | 0 / 0 (—); avg shots/game 0 |
| Capture (total / avg per game) | 0 / 0 (opponents avg 604.3; capture share 0) |
| Avg score (capture + damage/10) | 0 vs 604.3 |
| Mines laid | 0 |
| Never-engaged games | 12/12 |
| Zero-damage / zero-capture games | 12 / 12 |
| Eliminated before 300 ticks | 0 |

### By map family (W-L-D)

| Family | W-L-D |
|---|---|
| nature | 0-3-1 |
| city | 0-4-0 |
| bridge | 0-3-1 |

### By opponent (W-L-D)

| Opponent | W-L-D |
|---|---|
| hunter | 0-3-0 |
| house-starter | 0-3-0 |
| holder | 0-3-0 |
| coder-siege | 0-1-2 |

## Loss autopsy

Cause classes: **never engaged** (damage <25 and capture <25), **eliminated early** (elimination ≤600 ticks), **eliminated late** (>600), **hill locked out** (opponent reached 1000 capture), **score deficit** (6000-tick timeout decided on capture + damage/10). Damage and capture shown as own/opponent.

| Match | Opponent | Family | Reason | Ticks | Cause | Damage | Capture |
|---|---|---|---|---|---|---|---|
| m_0b1cf7e5e8a3 | hunter | nature | timeout | 6000 | never engaged | 0/0 | 0/89 |
| m_51832cb2cc9e | hunter | city | hill_locked | 588 | never engaged | 0/0 | 0/1001 |
| m_c106074703e4 | hunter | bridge | timeout | 6000 | never engaged | 0/0 | 0/111 |
| m_5e9d95903477 | house-starter | nature | hill_locked | 338 | never engaged | 0/0 | 0/1003 |
| m_f37111e49006 | house-starter | city | hill_locked | 411 | never engaged | 0/0 | 0/1000 |
| m_079e9d960a53 | house-starter | bridge | hill_locked | 334 | never engaged | 0/0 | 0/1000 |
| m_1c56232bcb1c | holder | nature | hill_locked | 363 | never engaged | 0/0 | 0/1000 |
| m_f21d101e6690 | holder | city | hill_locked | 1108 | never engaged | 0/0 | 0/1000 |
| m_84cf7ad857d9 | holder | bridge | hill_locked | 357 | never engaged | 0/0 | 0/1003 |
| m_e514bb7a5b38 | coder-siege | city | timeout | 6000 | never engaged | 0/0 | 0/44 |

Loss causes summary: {"never engaged":10}.

## Top-3 diagnosed failures (ranked by evidence)

### 1. Every order carries a string id the sim cannot match: 1404 orders, 0 applied

**Evidence.** Orders are built as `const id = `${tick}-${unit.id}`; const order = { id, move: ... }`. The sim matches orders by numeric unit id (byId.get(o.id) in applyOrders), so every order is silently discarded. Probe: 1404 orders issued in one game, 0 with numeric id; moveTicks 0, shots 0, damage 0, capture 0 across all 12 ladder games and 90 battery games. The bot is not weak — it is disconnected. Its 2 draws are 6000-tick 0–0 timeouts vs coder-siege, the other near-inert bot.

**Next-version fix (round-2 revision).** Set `id: unit.id` (the number from obs.me.units). One-line change. Then re-run local-test: expect moveTicks > 0 immediately; only then tune tactics. Add an upload self-check: run 50 ticks vs house-starter locally and assert diagnostics.moveTicks > 0 and shots > 0.

### 2. Hill access reads hill.zone, which does not exist — all hill logic is dead

**Evidence.** getHillZone() returns null unless hill.zone exists; the observation's hill is {x, y, w, h, capture, target} with no zone sub-object. So hillZone/hillMid are always null, shouldConverge is always false, and every branch falls through to targetX = unit.x + 1 (drift east 1 tile) or enemy-chasing with unit.range — also undefined on unit views (range lives in obs.rules.kinds[kind].range), so the `dist <= unit.range` tests are always false and targetId is never set. Even with numeric ids, the bot would drift east and never fire except artillery fireAt at its own drift target.

**Next-version fix (round-2 revision).** Read the zone directly: const zone = {x: hill.x, y: hill.y, w: hill.w, h: hill.h}; centre = [hill.x + hill.w/2, hill.y + hill.h/2]. Read weapon range from obs.rules.kinds[unit.kind].range. Set order.fire for every direct-fire kind (not only mbt) when the target is in range; keep fireAt only for artillery.

### 3. BFS pathing is computed per unit per tick and then discarded

**Evidence.** bfsPath builds full path arrays with queue.shift() and string-key visited sets, runs whenever the straight line crosses an impassable tile, and the order then uses path[0] — which bfsPath seeds as the start tile centre (path[0] is the start, not the first step), so the move target is the unit's own tile. pathCache/unitState are cleared every tick, so nothing is reused. Ladder exceptions: 1 total; the cost is wasted compute and, once ids are fixed, units ordered to stay in place.

**Next-version fix (round-2 revision).** Drop the hand-rolled BFS: issue move orders straight to the goal tile centre and let the sim's steering (8-angle offset search in stepMovement) handle obstacles — competent bots show blocked_share ≈ 0% doing exactly this. If BFS is kept, return path[1] as the step, cache per (unit, goal tile), and recompute at most every 20 ticks.

## Method note

Per-bot stats: `db.json` diagnostics/drafts/capture/score/reason/ticks joined with replay-header `draftInfo` for invalid-draft detection. Mechanism claims were verified with targeted sim probes (recordStates runs and replay order audits) on this VM, not inferred from source alone; probe outputs are summarised in `docs/ROUND2-DIAGNOSTICS.md`. Competence-floor battery numbers (90 VM games per bot vs random/brawler/house-starter) are in the same document.
