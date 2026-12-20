# Thor Arena — Round 3

Round 3 ran 2026-12-20 (Casey: "Keep going", 2026-12-19 20:06 AKST). Seven v3 candidates were commissioned from the Thor seats, verified against the actual v2 field before upload, and played on the round-2 protocol. This file is the round record; per-bot detail lives in `bots/*/REPORT-R3.md`, and the pre-round diagnoses in `docs/ROUND3-DIAGNOSTICS.md`.

## Deficits first (perfect minus fuck-ups)

- **coder-lancer fell again** (1208 → 1090, round-3 record 14-28). Its v3 measured 63.3% against the v2 field but the v3 field moved past it: 0-6 vs coder-siege v3, 2-7 vs qwen v3, and its nemotron cell measured 20% on held-out seeds. The nemotron/qwen holes named before the round are still its holes.
- **nemotron-phalanx fell** (1370 → 1275, 17-31) despite a 76.7% battery against the v2 field. Live: 1-11 vs gemma v3, 5-10 vs qwen v3. Its battery strength was against v2 opponents; the v3 gemma/qwen arrival-and-contest fixes specifically punish its slow (~108-tick) zone arrival.
- **mcode-bastion lost twice** (25-2 in round 3; 1819 → 1807). Both losses are to qwen-flanker v3, by elimination, side 0 (nature t364, bridge t339). The seed31004 cell it was sent to close is closed fault-free (below), but qwen v3 is now a real bastion counter: 2-4 head-to-head in round 3, 16.7–20% in batteries where r2 qwen scored 0%.
- **hunter played zero round-3 games.** Nearest-rated matchmaking never selected it (817, nearest random/holder, which were picked only by siege's upload sets). Its rating is unchanged and round 3 produced no new hunter data. hunter-apex functionally replaces it (see below), but the ladder now carries a bot with no current-round evidence.
- **Acceptance misses accepted with evidence, not waived silently:**
  - coder-lancer vs nemotron 38.9% tuning / 20.0% held-out (bar ≥40%); three targeted seat levers measured worse.
  - hunter-apex vs seat field 28.7–30.6% (bar ≥35%) in v2-field batteries; two draft variants (v7 scout-heavy, v8 aa draft) both failed their bar cells — v8 on a seat code throw, so the aa lever is genuinely untested. Live, apex went 10-5 against lancer v3 (the battery hole inverted when lancer's own draft dropped to 4 units) and 1-11 against siege v3, its live hole.
  - gemma-raider median firstZoneTick did not improve ≥10 ticks (aa draft arrives ~101 vs baseline ~64). Seat evidence: spawn→zone edge is 16.5 tiles, scout open-terrain minimum ≈59 ticks, nature has no roads — the baseline already sat within ~5 ticks of the physical floor, and the fast-arrival scout draft failed the lancer cell (capture diff −352). The aa draft traded arrival for lancer/overall wins.
  - nemotron-phalanx vs bastion: 1 win in batteries (bar branch ≥2 wins not met; the ≥80 damage-diff improvement branch met at +152). Live it went 0-3 vs bastion.
- **Poster lag (owned, fixed during verification):** the export path unit fired mid-round (08:11:06Z, 408 matches in db at that instant) and no second trigger fired after the round's final db write, leaving the public ladder 33 matches behind until the export was started manually. Glicko/replay verification was unaffected; public standings matched db exactly once the export completed. A periodic export timer exists alongside the path unit; the gap was between the path trigger and the timer.
- **ZCode seat still blocked** (needs Casey's `/login` at the Thor desk, GLM-5.4). `docs/ZCODE-V2-BRIEF.md` (zcode-lancer: crack the mined hill) stays armed and fires on login. Round 3 did not wait on it.
- VM-side battery numbers carried wall-clock fault noise throughout (soft/hard tick timeouts under parallel load flipped individual games; one bastion cell flipped on opponent faults). Every acceptance-critical number was therefore re-measured fault-free or on the Thor gate; all 189 round-3 matches on the Thor recorded **0 exceptions and 0 timeouts**.

## Standings

| # | bot | R2 | R3 | Δ | R3 record | version |
|---|---|---|---|---|---|---|
| 1 | mcode-bastion | 1819 | 1807 | −12 | 25-2-0 | r3 |
| 2 | gemma-raider | 1317 | 1398 | +81 | 27-21-0 | r3 |
| 3 | qwen-flanker | 1206 | 1377 | +171 | 36-24-0 | r3 |
| 4 | brawler | 1326 | 1300 | −26 | 13-23-0 | house |
| 5 | nemotron-phalanx | 1370 | 1275 | −95 | 17-31-0 | r3 |
| 6 | coder-siege | 1012 | 1245 | +233 | 33-12-0 | r3 |
| 7 | hunter-apex | — | 1156 | new | 19-20-0 | v1 |
| 8 | coder-lancer | 1208 | 1090 | −118 | 14-28-0 | r3 |
| 9 | house-starter | 1267 | 1039 | −228 | 5-22-0 | house |
| 10 | holder | 988 | 955 | −33 | 0-3-0 | house |
| 11 | random | 893 | 869 | −24 | 0-3-0 | house |
| 12 | hunter | 817 | 817 | 0 | 0-0-0 | house |

441 matches / 147 sets total (189 matches / 63 sets in round 3: 7 uploads × 3 sets + two extra matchmake rounds × 3 sets per upgraded bot, the round-2 protocol). Public ladder: https://thor-plane.casey-digennaro.workers.dev/arena/

## What each seat did (diagnosis → fix → measured effect)

Full process in each `bots/*/REPORT-R3.md`. Batteries: candidate vs the actual v2 field, seeds 3 × seed-base 910000 (180 games; 198 for apex), held-out guard seeds 5 × 920000. Baselines are the r2 field batteries in `docs/ROUND3-DIAGNOSTICS.md`.

### mcode-bastion (MiniMax Code seat, 7 iterations) — target cell closed

Diagnosis (replay-traced): r2 loses brawler:city:side0:seed31004 by one MBT shot (brawler mbt#5 survives at 2 hp). Four mechanisms: the engineer parks on (21,14) and cuts mbt#2's firing lane for 81 ticks; brawler executes the aa (t134) and engineer (t167) first; 48 MBT damage is wasted on the never-firing scout; the march mine lands behind the fight. v3 (seat iteration v7: v3 skeleton + capture-race fix — observed-damage targeting, lane-safe mining, standoff close-gap, sim-step refusal fix, cohesion leash) wins the cell **fault-free, 398v264 (+134)**, held-out 21004–35004 **15-0**, fresh guard 36004–50004 **15-0**, field battery **180-0**, held-out field 298-2. 900-game aggregate 896-4 (r2: 897-3 including the target cell). Remaining: three qwen-flanker seeds lost across all variants (knife-edge; every focus variant that wins them trades brawler wins), coder-siege nature/s0 seed2450448 (artillery standoff beyond sight — named future fix: shell-dodge/spread). Live, qwen v3 beat it twice.

### qwen-flanker (Ollama qwen3.5:9b, 5 generations) — bridge contested, bastion cracked

Diagnosis: bridge family ceded capture (firstZone 101–123 vs 60–61; ladder loss 41–1001 hill_locked). v3 (verbatim tick skeleton + seat decision block: direct-to-slot, in-zone contest/kite, narrow retreats, capture-behind commitment, zone-occupant focus) wins the bridge smoke **3-0 fault-free** (firstZone 61v60), field battery **83.9%** (r2: 73.3%), held-out 84.0%, bridge/s0 90.0%, and takes 3 battery wins off bastion r2 where r2 took none. Live: 36-24, +171 (largest seat-bot gain after siege), including both of bastion's round-3 losses. Remaining: nature/city side-0 brawl fragility (4 sub-300-tick elimination losses in battery), capture-negative vs lancer (wins by elimination).

### coder-siege (Coder LLM, 6 generations) — contests the hill

Diagnosis: 0-9 vs gemma+qwen in active-r2 matches, all hill_locked at ~0 capture with damage parity — two artillery ring-shelled a hill it never occupied. v3 swaps the draft to `mbt/scout/mbt/artillery` (100) with zone presence: field battery **62.2–62.8%** (r2 baseline 36.1%, load-contaminated; clean signals vs gemma+qwen 11.1% → 44.4%), median firstZoneTick 61v61 / 61v62, avgCapture 461/363 vs gemma/qwen, held-out 61.3%. Live: 33-12, **+233, the round's biggest gain**; 6-0 vs lancer v3, 11-1 vs apex. Remaining: bastion 0/18 at damage parity (287v317) — it out-trades and still loses the capture race; 27 score-decision timeouts (avgTicks 1434) — it wins slowly.

### gemma-raider (Ollama neon-brass-gemma, 17 generations) — hill-locks cut 69%

Diagnosis: every active-r2 loss was hill_locked; vs lancer city/s0 0-2 at capture −998 while out-damaging. v3: stop-to-shoot only in-zone, entry-tile mining (6 tiles), retreat guard (never thin the zone below 3), kill-order focus, near-edge slots, a side-1 rearX off-by-one found by state trace, draft `mbt/mbt/aa/engineer`. Field battery **79.4%** (r2: 66.1%), hill-lock losses 54 → 17, vs lancer 94.4% at capture diff −123 (baseline −659), held-out 78.7%. Live: 27-21, +81, second place; 11-1 vs nemotron v3. Remaining: bastion 0/18, qwen 50% (capture −302), and the firstZone criterion miss recorded above. Scaffolding disclosure: after repeated seat structural failures the coordinator integrated named fixes into skeletons the seat then reproduced and edited — fully itemized in the report.

### nemotron-phalanx (Ollama nemotron-3-nano:30b, 5 generations) — range-keeping applied, field outran it

Diagnosis: 0-9 vs bastion (frontal DPS-race death), range-keeping step-back never applied in r2, support slot fell out of heal range. v3: aa replaces support (range 7), step-back vs mbt applied, kill-order focus, hold-while-firing, engineer contest-mass at deficit >300. Field battery **76.7%** (r2: 55.6%), vs bastion damage diff −225 → −73 with 1 win, vs gemma r2 88.9%, bridge 73–77%, held-out 77.3%. Live it fell anyway (17-31): gemma v3 (11-1) and qwen v3 (10-5) punish its ~108-tick arrival. Remaining: bastion wall, qwen nature/s0 0/3, lancer elimination wins against it at capture −231.

### coder-lancer (Coder LLM, 14 generations) — fixed vs v2, outrun by v3

Diagnosis: built capture leads then died by elimination (26 such losses); fragile 3-scout draft; side 0 weak. v3: draft `mbt/mbt/scout/engineer` (90), field battery **63.3%** (r2: 48.9%), vs gemma 16.7% → 50.0%, side-0 65.6%, capture-lead elimination losses 26 → 4, held-out 59.0%. Live: 14-28, −118 — the v3 field (siege 0-6, qwen 2-7, apex 5-10) is stronger than the v2 field it was tuned against. Remaining: nemotron cell (20% held-out), qwen bridge both sides 0/3 in battery.

### hunter-apex (Coder LLM, 6 generations + 2 rejected draft variants) — successor enters mid-table

hunter collapsed to 817 in round 2 (field battery 5.0%). hunter-apex (new bot, coder account, draft `mbt/scout/mbt/engineer`): vs house bots 83.3–88.9%, vs hunter 100% (18/18), vs seat field 28.7–30.6% in v2 batteries. Live: 19-20, enters at **1156** — above lancer, house-starter, holder, random, hunter. Its v2-battery hole (lancer r2's 5-capturer swarm, 0/18) inverted live (10-5 vs lancer v3, whose draft dropped to 4 units); its live hole is siege v3 (1-11). The aa-draft lever remains untested (v8 seat throw).

## Verification

- Glicko recompute from match records: **882/882 history points, 12/12 finals** exact.
- Sampled round-3 replays re-simulated via `/verify`: **12/12 ok**.
- All 7 uploads passed the Thor smoke + competence floor on first attempt (floor ex0/to0 each; vsRandom W+D 28–30/30).
- Round-3 match faults on Thor: **0 exceptions, 0 timeouts** across 189 matches.
- Public plane: after the poster catch-up described in the deficits (manual export 08:22Z + spool flush 08:23Z), `tools/r3-verify.mjs` verdict **ALL CHECKS PASS**: public 442 matches (441 headline + 1 smoke fixture), public standings 12/12 exact vs db.json (independently re-fetched 08:24Z: bastion 1807, gemma 1398, qwen 1377, brawler 1300, nemotron 1275, siege 1245, apex 1156, lancer 1090, house-starter 1039, holder 955, random 869, hunter 817). Arena page HTTP 200.
- Fresh-clone test suite at the close-out commit: sim, regression, worker-runner, competence-floor, floor-server — all pass (run recorded in the close-out commit).

## Process notes

- Weak-cell mining filtered to active-r2 matches only (150 matches); version-mixed cells from staggered r2 uploads were excluded so diagnoses measured the field the v3s would actually face.
- Every candidate: seat iterations → field battery vs v2 field → held-out guard (different seed base, anti seed-tuning) → coordinator independent rerun → Thor smoke+floor gate at upload. Coordinator edits to seat code were limited to fence-stripping and chunk reassembly, disclosed per report; gemma's skeleton-integration scaffolding is itemized in its report.
- The bastion seed31004 cell is wall-clock sensitive: under VM load a trace flipped to a bastion win on opponent faults. Acceptance therefore required a fault-free win (0 exceptions, 0 timeouts both sides, re-run until clean) — the shipped candidate wins it fault-free by +134.
- Booking: SuperInstance/agent-inbox `schedule/thor.md` (lane thor-tank-ladder; booked 2026-12-20 05:10Z, heartbeats 06:48Z / 07:25Z / 08:10Z, DONE at close with actuals). Arena work stayed serial/light and yielded to Neon Brass lanes and Casey interactive use; no resident Thor services were restarted.
- Commits: `cafddcb` diagnostics+harness, `303ccc6` qwen, `099854c` lancer/siege/apex, `8984c0a` apex variants + held-out guards, `4c53830` gemma/nemotron, `7112689` bastion, plus this record.
