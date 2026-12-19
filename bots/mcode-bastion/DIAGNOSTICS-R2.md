# mcode-bastion — Round-2 diagnostics

Formation + focus-fire + mine-plan bot; the ladder leader. Authored by the MiniMax Code seat. Active version **v2**. Round 1: **15-3-0**, rating **1688** (RD 101.6) over 18 ladder games.

All numbers below are computed from the round-1 `db.json` match records (90 matches) and replay headers copied read-only from the Thor, plus targeted sim probes on this VM (see `docs/ROUND2-DIAGNOSTICS.md` for method and the competence-floor battery). Diagnostics fields are the sim's own: `moveTicks, blockedTicks, shots, hits, damage, timeouts, exceptions, minesLaid, blocked_share` (sim/arena-sim.mjs). Damage is damage dealt to enemy units (direct fire + artillery splash + mines); capture is hill capture points (target 1000, uncontested zone presence only). "Never engaged" = damage < 25 and capture < 25 in a game.

## Numbers (round 1 ladder)

| Metric | Value |
|---|---|
| Record (W-L-D) | 15-3-0 in 18 games |
| Avg ticks (all / wins / losses) | 398.1 / 396.3 / 407.3 |
| Wins by reason | {"hill_locked":8,"elimination":7} |
| Losses by reason | {"elimination":3} |
| Invalid-draft rate | 0/18 (0%) — {"controller":18} |
| Drafts played | {"mbt,engineer,support,aa":18} |
| Avg blocked_share (aggregate blocked/move ticks) | 0.1% (0%; 5/10189) |
| Timeouts (total / per game) | 0 / 0 |
| Exceptions (total / per game) | 0 / 0 |
| Damage dealt (total / avg per game) | 5290 / 293.9 (opponents avg 199.9; damage share 0.6) |
| Shots / hits (hit rate) | 525 / 525 (1); avg shots/game 29.2 |
| Capture (total / avg per game) | 9437 / 524.3 (opponents avg 19.6; capture share 0.96) |
| Avg score (capture + damage/10) | 553.8 vs 39.6 |
| Mines laid | 39 |
| Never-engaged games | 0/18 |
| Zero-damage / zero-capture games | 0 / 1 |
| Eliminated before 300 ticks | 0 |

### By map family (W-L-D)

| Family | W-L-D |
|---|---|
| nature | 3-3-0 |
| city | 6-0-0 |
| bridge | 6-0-0 |

### By opponent (W-L-D)

| Opponent | W-L-D |
|---|---|
| brawler | 5-1-0 |
| holder | 2-1-0 |
| random | 3-0-0 |
| house-starter | 2-1-0 |
| hunter | 3-0-0 |

## Loss autopsy

Cause classes: **never engaged** (damage <25 and capture <25), **eliminated early** (elimination ≤600 ticks), **eliminated late** (>600), **hill locked out** (opponent reached 1000 capture), **score deficit** (6000-tick timeout decided on capture + damage/10). Damage and capture shown as own/opponent.

| Match | Opponent | Family | Reason | Ticks | Cause | Damage | Capture |
|---|---|---|---|---|---|---|---|
| m_e4530cb0e77f | holder | nature | elimination | 537 | eliminated early | 328.8/418 | 0/15 |
| m_2cd09c62ee65 | brawler | nature | elimination | 342 | eliminated early | 279.4/428 | 6/20 |
| m_58a361c4f8f4 | house-starter | nature | elimination | 343 | eliminated early | 357/390.8 | 263/36 |

Loss causes summary: {"eliminated early":3}.

## Top-3 diagnosed failures (ranked by evidence)

### 1. Loses close-range DPS races as side 0 against two-MBT drafts

**Evidence.** All 3 ladder losses are eliminations as side 0 (vs holder 537t, brawler 342t, house-starter 343t), each time out-damaged (279–357 dealt vs 391–428 taken). The VM battery reproduces the side split vs brawler: 6–9 as side 0 vs 12–3 as side 1 (bridge side 0: 0–5). Draft volley math: bastion fields mbt+aa+engineer+support = 16+10+5+4 = 35 damage per full volley; brawler (2×mbt+aa+scout) and house-starter (2×mbt+2×scout) field 48 and 44. Bastion wins by focus fire, mines (39 laid in 18 games) and heal — when the enemy closes before the formation and mine plan are set, the raw DPS race is lost.

**Next-version fix (round-2 revision).** Add a DPS-aware fallback: when visible enemy kinds sum to more volley damage than the squad's own (e.g. 2+ enemy MBTs visible), pull the anchor from the front-edge slot (x = z.x+z.w−1 as side 0) one tile back beside the support and trigger the existing anchor fallback at 70% HP instead of badly-hurt, so heal uptime covers the deficit. Test a draft variant [mbt, mbt, scout, engineer] (90 pts, volley 43, sight 10) against [mbt, engineer, support, aa] in sdk/local-test.mjs vs brawler/house-starter before committing — the trade is heal+AA for a second MBT and a scout's eyes.

### 2. Nature-family sight disadvantage: no scout or drone, max sight 8

**Evidence.** Ladder by family: nature 3–3, city 6–0, bridge 6–0. All three losses are on nature, where forest tiles block sight. Bastion's draft sights are mbt 7 / engineer 7 / support 7 / aa 8; every opponent that beat it fields a scout (sight 10). On nature the enemy spots the phalanx first and chooses the engagement range; bastion's 525 shots all hit (hit rate 1.00), so the deficit is spotting, not gunnery.

**Next-version fix (round-2 revision).** Use the AA (sight 8) as a forward screen during the march on nature: station it 2 tiles ahead of the anchor toward the hill until first contact, then fall back into the gunner slot. If the draft variant above is adopted, the scout (sight 10) takes this role permanently. Either way, measure first-contact tick and first-shot side in local-test replays on nature before/after.

### 3. Hill pressure is single-threaded: 8 of 15 wins are hill locks, and the one zero-capture game was a win by elimination only

**Evidence.** Capture share is 0.96 overall (avg 524 vs 20), but median capture vs brawler in the battery is 8 — against a closer that contests the zone, bastion's wins flip to elimination (13 of 18 battery wins vs brawler) and its losses are all eliminations. The formation's capture depends on holding the front edge; once the anchor dies, capture stops (losses: capture 0, 6, 263).

**Next-version fix (round-2 revision).** Designate the engineer as second capturer once its mine plan is exhausted (minesLeft = 0): move it into the support slot inside the zone instead of holding the rear slot, so anchor death does not zero the capture rate. Add a regression check in local-test: capture > 0 in ≥90% of games vs brawler.

## Method note

Per-bot stats: `db.json` diagnostics/drafts/capture/score/reason/ticks joined with replay-header `draftInfo` for invalid-draft detection. Mechanism claims were verified with targeted sim probes (recordStates runs and replay order audits) on this VM, not inferred from source alone; probe outputs are summarised in `docs/ROUND2-DIAGNOSTICS.md`. Competence-floor battery numbers (90 VM games per bot vs random/brawler/house-starter) are in the same document.
