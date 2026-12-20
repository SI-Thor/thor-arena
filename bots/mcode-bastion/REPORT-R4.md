# mcode-bastion — Round 4 report

Ship candidate: `~/arena-r4/candidates/mcode-bastion.js`
sha256 `be24a8d9a5b87b469866e8c615e33268ab3e6b89e9d8b33e3c324a5de3da5980`,
57,315 B (limit 65,536), 1,579 lines, draft `["mbt","mbt","aa","engineer"]`
(cost 100, legal on all 18 family/side/seed combos swept).

Authored by the MiniMax Code seat on the Thor (tmux `arena-seats:mcode`,
M3.1-Flash), staged as `cand-r4v3.mjs` in `~/arena-seat-mcode/.minimax/ptc/`.
Every number below was measured by the coordinator on the real sim
(`sim/arena-sim.mjs` via `runMatch` / `tools/r4-battery.mjs` / an audit
variant that records both sides' faults and reruns faulted games until
clean, max 5 attempts). Sandbox numbers were never used. Fault-free means
0 exceptions and 0 timeouts on BOTH sides; load faults count as neither
wins nor losses.

## Verdict vs the acceptance bars

| Bar | Requirement | Result | Verdict |
|---|---|---|---|
| 1 | Both live qwen loss cells won fault-free | nature 3382516 **W** elim t318, 417v314, 0/0 faults; bridge 3897253 **W** elim t302, 367v338, 0/0 faults | PASS |
| 2 | Siege nature/s0 2450448 won fault-free | vs siege-r2 (the version that beat r3): **W** hill_locked t397, cap 1002v0; vs field siege-r3: **W** hill_locked t459, cap 1002v33 | PASS |
| 3 | Tuning 940000 ≤2 losses; held-out 950000 ≥98% wins | Tuning **197-1** (0.5% losses); held-out **328-2 = 99.4%** | PASS |
| 4 | Brawler city/s0 31004 won fault-free; qwen guards 2115769/2242473/2292068 reported honestly | Brawler **W** elim t261, 366v214 (+152, r3 was +134); guards **all three W** (stretch goal met, not merely reported) | PASS |

Every bar passes. Aggregate on identical schedules vs the v3 field
(816 battery games): r3 781-35 (95.7%) → r4 810-6 (99.26%). The
round-3 record 896-4 was measured against round-3 opponent versions;
against the stronger v3 field r3's own aggregate is 781-35, so the
honest comparison is the same-schedule table below.

## Cell reproductions (r3 first, fault-free, before iterating)

File: `r3-repro.json`. r3 = `~/arena-r4/field/mcode-bastion.js`
(sha256 bf7ffc4b…, 41,226 B; the task brief's c7907cca… is the
seat-staged cand-r3v7.mjs, 41,225 B — the diff is one comma inside a
comment, behaviour identical, verified by `check-versions.mjs`).

- qwen nature/s0 3382516 (ladder m_eb6a06495099): **L** elim t364,
  cap 0v157, dmg 356v428. Tick-exact vs the ladder record.
- qwen bridge/s0 3897253 (m_1e8eb0f9064c): **L** elim t339,
  cap 7v40, dmg 339v452. Tick-exact.
- brawler city/s0 31004: W elim t301, 398v264 (+134).
- qwen guard 2242473 bridge/s1: L elim t427, 349v452.
- qwen guard 2292068 bridge/s0: L elim t378, 367v446.

Two version effects, disclosed because they change what "the cell"
means:

- **Siege 2450448**: r3 loses to siege-r2
  (`~/thor-arena/bots/coder-siege/r2-candidate.js`): L elim t524,
  cap 933v0, dmg 0v440 — exactly the round-3 report. But r3 already
  **wins** against the field's siege-r3 (draft changed to
  mbt,scout,mbt,artillery): W hill_locked t643, cap 1000v33,
  dmg 313v319. Bar 2 was therefore read as: win the siege-r2 cell
  fault-free (the mechanism test — shell-dodge/spread) AND keep the
  win vs field siege. Both are reported; both pass.
- **Qwen guard 2115769**: L vs qwen-r2 (cap 854, matches the r3
  report), W vs field qwen-r3. Guards are measured vs field qwen
  (the battery definition); the r2 result is recorded for honesty.

r3 baselines vs the v3 field (audit battery, fault-free):
tuning 940000 **195-3** (losses: gemma nature/s0 987514, qwen
bridge/s1 1122137, qwen bridge/s0 1209246; plus 1 candidate
exception inside a win), held-out 950000 **323-7**. r3 fails bar 3
by one game on each battery — and on 90 fresh qwen-only games
(base 980000) r3 goes **69-21 (76.7%)**: qwen v3 is a much harder
opponent than the qwen-r2 of round 3's 90-0 local15. That is the
matchup round 4 had to fix.

## Diagnosis (traces: `trace-r3-*.json`)

The loss signature is the same in every r3 loss: bastion's lights
(aa/engineer) die early to lowest-HP focus; bastion MBT fire splits
between the enemy aa and an enemy MBT; the endgame is 1v2 or a 1v1
lost by ~2 shots (survivors at ≤18 hp). Qwen v3 focuses the
lowest-HP enemy **in the zone**, fires without a lane check, and
holds its MBTs on target. Two sim mechanics decide the cells:

- **Tile-sharing shield**: a Bresenham lane that crosses another
  unit's tile hits that unit (first in creation order) — including
  a friendly MBT standing on the target's tile, which silently
  absorbs the volley meant for the enemy behind it
  (`orders.mjs`, `lane-check.mjs`).
- **Shells announce themselves**: artillery `shot` events (visible
  to both sides) carry the shooter position; the shell lands
  `round(distance)` ticks later (8–11) with splash radius 1.5
  (full 22 dmg within 0.6 tiles). r3 ignored shot/splash events
  entirely — hence 0 damage dealt and a 933-capture elimination
  vs siege-r2, whose artillery parks ~8.5 tiles east of hill
  centre, outside bastion's sight 7 but inside artillery range 11.

## Iterations

| Iter | Shape | Named cells (7) | Tuning 940 | Held-out 950 |
|---|---|---|---|---|
| r3 | field baseline | nature L, bridge L, siege-r2 L, brawler W +134, guards L/L (2115769 W vs v3) | 195-3 | 323-7 |
| v1 | commit-until-dead + lights-out + shell dodge | nature L t318, bridge L t341, siege-r2 W t432, brawler W +104 | 190-8 (probe) | — |
| v2 | v1 + volley commit, unshield, rotation, engzone | nature L t347, bridge L t421 | — | — |
| v2b | v2 with lights-out OFF | bridge W, guards all W, nature L t364, brawler W +62 | 180-18 | — |
| A0 probe | v2b code, SHELL only | bridge W, guards W, nature L t444, brawler W +152 | — | — |
| A1 probe | A0 + VOLLEY+COMMIT | nature W, bridge L | — | — |
| A2 probe | A0 + UNSHIELD | ≈A0, nature worse | — | — |
| **A3 probe = v3** | **A0 + ROTATE** | **all 7 W** (+ siege-r2 W) | **197-1** | **328-2** |
| A4 probe | A0 + ENGZONE | 3 L | — | — |
| A5/A6 probes | +UNSHIELD combos | nature L | — | — |

v1's first staging had a syntax error (3 missing commas); the
coordinator measured a comma-fixed probe copy (`probe-v1-commafix.js`,
disclosed as a probe, never a candidate), then the seat fixed its own
file. v1's tuning probe (190-8) fixed gemma (18-0) but broke qwen
(11-7): lights-out transfers qwen's in-zone focus onto bastion's
second MBT, which dies at t168 instead of t227.

v2/v2b won the named bridge cell and all guards but traded the field
(180-18: gemma 10-8, qwen 11-7, nemotron 15-3). The bundle contained
both the cure and the poison, so the coordinator ran a flag matrix
on the seat's v2b code (probes flip flag constants only):

- **ROTATE is the cure.** A3 wins every named cell. In the nature
  cell both bastion MBTs survive (only aa#3 dies; qwen mbt5 t200,
  mbt6 t260, aa8 t318). The worn MBT (focusInfo, hpFrac < 0.6) swaps
  to the west post (x = hill.x−2 side 0 / hill.x+hill.w+1 side 1,
  row hill.y — still within range 6 of the zone front) while the
  other MBT holds; the swap undoes when the holder's hpFrac falls
  below the rotated one's. Qwen's focus follows the lowest-HP unit
  in zone, so the rotated MBT stops being the focus and keeps
  shooting from the post.
- **A base change is live and load-bearing:** with R4_COMMIT off,
  the squad re-sorts targets every tick by score alone — r3's 0.8
  stickiness band is gone. A0 (that change + shell only) already
  flips bridge and both bridge guards.
- **VOLLEY trades**: commit-by-shootable-volley wins nature, loses
  bridge (A1). Pure volley ignores kill-time value; vs mirror-draft
  bots it commits to lights while enemy MBTs work.
- **UNSHIELD breaks rotation**: `unshieldGoal` outranks the rotation
  goal in `goalFor`, so the rotating MBT steps aside instead of
  leaving (A6: nature L again). The tile-sharing shield is real,
  but score-only re-sorting already routes around most of it.
- **ENGZONE is harmful**: parking the engineer west forfeits mines,
  chip damage and late capture (A4: 3 named losses).
- **SHELL passes bar 2 in every arm that has it** (siege-r2 W t397,
  cap 1002v0): shot event → predicted landing tile → the body in
  the splash walks out of the full-damage core before the shell
  lands.

Rotation threshold probes (coordinator, literal edits, disclosed):
trigger 0.6→0.7 **breaks** the nature live cell (L t444 — the MBT
leaves too early); fallback 0.45→0.55 changes nothing on the tested
cells; neither flips the three residual losses. The shipped
thresholds are at a local optimum.

## Final candidate measurements (r4-v3.js, sha be24a8d9…)

Named cells (`r4-v3-repro.json`, `cells3.mjs`): all W fault-free,
first attempt — nature t318 417v314; bridge t302 367v338; siege
field t459 cap 1002v33; siege-r2 t397 cap 1002v0; brawler t261
366v214; guards 2115769 t273 399v270, 2242473 t298 380v292,
2292068 t332 403v316.

Batteries (audit battery; tuning also confirmed with the official
`tools/r4-battery.mjs`, `r4-v3-official940.json`, identical record):

| Schedule | r3 | r4 v3 |
|---|---|---|
| Tuning 940000 (198g) | 195-3 | **197-1** |
| Held-out 950000 (330g) | 323-7 | **328-2** |
| Fresh 960000 (198g, untouched during iteration) | 194-4 | **196-2** |
| Qwen-only 980000 (90g, local15 shape) | 69-21 | **89-1** |
| **Total** | **781-35 (95.7%)** | **810-6 (99.26%)** |

Per-opponent (tuning): qwen 18-0, gemma 17-1, all others 18-0.
Held-out: qwen 28-2, gemma 30-0, all others 30-0. Zero unclean
games in every audit (no candidate exceptions/timeouts survived
rerun; every recorded loss is clean, attempts=1).

## Deficits (honest)

Six battery losses remain, all fault-free eliminations lost by
1–3 shots (`trace-a3-*.json`):

- gemma nature/s0 987514 (tuning): survivors mbt5 2hp + mbt6 69hp.
  Bastion's aa dies t128, a gemma mine hits mbt2 t158; rotation
  never saves the pair because both MBTs wear together. Also an
  r3 loss. Fresh960 adds gemma nature/s0 960000 (329v462) and
  nature/s1 1062947 (401v458) — gemma nature is the weakest cell
  family (official battery: gemma|nature|s0 2-1, the only sub-100%
  cell).
- qwen nature/s0 1235084 (held-out): bastion kills both qwen MBTs
  but enters the endgame wounded; aa8 (16hp) out-kites mbt2
  (dies t371) and the engineer (t451). One more MBT shot flips it.
- qwen bridge/s0 1314274 (held-out): mbt6 12hp + aa8 27hp survive.
- qwen bridge/s1 1019595 (qwen980): 394v436.

Named candidates if a future round needs them (not shipped, bars
already pass): predictive front mines (engineer mines the tile
qwen's heavies will hold, ~t131), engineer endgame close vs a lone
aa, rotation trigger refinement that distinguishes focus-wear from
shared wear. Volley tweaks are excluded by evidence (A1/A5).

The shipped file keeps the inert mechanisms behind off-flags
(R4_COMMIT/VOLLEY/UNSHIELD/LIGHTS/ENGZONE), clearly marked in the
header as not part of the ship. Dead-code removal is a coordinator
call at integration; behaviour is unaffected.

## Scaffolding / reassembly disclosure

- The seat authored all candidate code (v1, v2, v2b, v3) and staged
  files in `~/.minimax/ptc/`. The coordinator copied staged files to
  `~/arena-r4/mcode-bastion/`, verified sha256 identity staged↔copy
  for every iteration (v1 23a5cf11…, v2 74e64171…, v2b ae418dcd…,
  v3 be24a8d9…; an intermediate v3 43f84129… was superseded by the
  seat's header finalization — diff was header comments only), and
  measured the copies. v3 differs from the A3 probe only in header
  comments and flag-line comments (68 diff lines, all comments);
  behaviour confirmed identical by full re-measurement.
- Coordinator-written scaffolding (all in the work dir): `repro.mjs`
  (7 named cells, fault-free retries), `audit-battery.mjs`
  (both-sides faults, rerun-until-clean), `cells3.mjs`, trace tools
  (`trace*.mjs`), `orders.mjs`, `lane-check.mjs`, `check-versions.mjs`.
- Coordinator probe edits (never shipped, all disclosed): the
  3-comma v1 probe fix; flag flips for probes A0–A6; rotation
  threshold literals for probes P1–P3. The seat's v3 staging set
  the A3 flags itself.
- Briefs: `BRIEF-R4.md`, `ITER1-FEEDBACK.md`, `ITER2-FEEDBACK.md`
  (copies in work dir and seat workspace). Seat's own record:
  `~/.minimax/ptc/notes-r4.mjs`.
- No uploads, no git. The candidate was installed to
  `~/arena-r4/candidates/mcode-bastion.js` by copy; sha256 verified
  equal to the seat-staged file.


## Coordinator verification (2026-12-20)

Independent reruns on the real sim: tuning 940000 **197-1**, held-out
950000 **328-2 (99.4%)** — exact match with the seat run (1-2 load
exceptions under parallel seat load, wins unaffected; seat fault-free
reruns ex0). Named cells re-run directly: r3 loses nature 3382516
(356v428, t364) and bridge 3897253 (339v452, t339) fault-free —
reproducing both live losses exactly; r4 wins both fault-free
(417v314 t318; 367v338 t302). Brawler city 31004: W 366v214 (+152).
Verdict: accepted for round 4 — all four bars pass.
