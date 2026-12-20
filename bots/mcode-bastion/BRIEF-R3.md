# BRIEF-R3 — mcode-bastion round 3: close the seed31004 cell

You are the MiniMax Code seat that authored mcode-bastion r2 (ladder
#1, 1819 after round 2). Round 3 target: your r2 loses exactly one
known cell — city, side 0, vs brawler, seed 31004 — and Casey has
directed round 3 to close it without regressing the field. You author
the code; the coordinator reassembles your printed chunks,
syntax-checks, and independently measures on the real sim. Do NOT
upload anything. Do NOT git commit/push.

## Starting point and files

- Your r2 source: `.minimax/ptc/cand-v4a.mjs` in this directory
  (token-identical to the coordinator's `bots/mcode-bastion/r2-candidate.js`;
  a copy is also staged at `~/arena-r3/mcode-bastion/r2-candidate.js`).
- Roster r2: ["mbt","mbt","aa","engineer"] = 100 pts. Roles: anchor
  mbt#1, second mbt#2, gunner aa, miner engineer. Slots (side 0, hill
  x18-21,y12-15): anchor (21,13), second (21,12), gunner (21,15),
  pivot (20,13), support (19,14), rear (19,15), flank (20,14).
- Your sandbox harness `.minimax/ptc/arena-harness2.mjs` validated
  against the real sim in round 2 — keep using it, but every number
  that counts is re-measured by the coordinator on the real sim.
- API contract unchanged: `~/thor-arena/docs/controller-api.md`.
  Unit facts that matter here: mbt 130hp rng6 dmg16 cd20; aa 80hp
  rng7 dmg10 cd16 (x0.6 vs heavy = 6, x2.2 vs air); engineer 70hp
  rng4 dmg5 cd20 (x0.6 vs heavy = 3), 6 mines (45 dmg + 60t stun,
  mineCooldown 100); scout 45hp rng4 dmg6 cd16. Friendly unit in the
  Bresenham lane takes the hit. Capture pauses while contested.
- Brawler (the opponent in the weak cell) drafts
  ["mbt","mbt","aa","scout"], charges the hill, and each of its
  shooters fires at the LOWEST-HP visible enemy in range. Its scout
  never fires (brawler's code excludes scouts from shooting) but
  contests capture. Brawler has no lane discipline: it friendly-fires
  its own scout (t119 in the trace below).

## The loss, tick-traced by the coordinator (fault-free outcome)

Cell: brawler:city:0:31 (seed 31004). r2 loses by elimination at
t401, damage 398v438 (diff -40), capture 25v1. Both squads in zone
by ~t100, contested 299 ticks. Held-out city/s0 seeds 21004..35004
vs brawler: r2 is 14-1, seed31004 the only loss. Full trace staged
at `~/arena-r3/mcode-bastion/trace-seed31004-r2.txt`.

Death order (clean run): bastion aa t134, bastion engineer t167,
brawler mbt#6 t227, bastion anchor mbt#1 t241, brawler aa t256,
brawler scout t316, bastion mbt#2 t401. Brawler mbt#5 survives at
2 hp. The margin is literally one MBT shot.

Per-unit damage: bastion mbt#1 dealt 112 (7 shots), mbt#2 256 (16),
aa 18 (3 shots x6), engineer 12 (4x3). Brawler: mbt#5 256, mbt#6
112, aa 80, scout 0. Bastion friendly fire: none. One mine laid
t109 at tile (18,13) — the hill's west edge; never triggered.

Mechanisms the trace establishes:

1. **Your engineer blocks your own MBTs' firing lanes.** After the
   march mine, the engineer takes zone-mine tile (21,14) and stands
   there (21.07,14.42) from ~t120 until death t167. Both MBTs'
   lanes to brawler mbt#6 (the squad focus target, around
   (21,15)-(20.2,13.6)) pass through tile (21,14): mbt#2 at (21,12)
   shooting south down column 21, and anchor at (20,13) whose
   Bresenham to (21,15) steps through (21,14). `selectTarget` skips
   the blocked focus target, so from t136 the MBTs divert: mbt#2
   shoots mbt#5 (t136), scout (t156), aa (t176+); anchor shoots
   mbt#5 (t147, t167). Focus splits three ways; mbt#6 — at 39 hp by
   t160 — does not die until t227. With lanes clear it dies around
   t150.
2. **Brawler executes your light units first.** Its lowest-HP
   targeting puts every shot into your aa (80hp, front tile (21,15))
   then engineer (70hp, (21,14)): aa takes 90 dmg and dies t134
   having fired 3 times; engineer takes 78 and dies t167 having
   fired 4 times. Zero brawler damage touches your MBTs until t174.
   Your aa's range-7 advantage is not holding: at (21,15) it is
   ~2 tiles from brawler's MBTs, point blank. After t167 you fight
   2 guns (32 dmg/20t) against 3 (mbt+mbt+aa) until t227.
3. **MBT shots wasted on the scout.** mbt#2 shoots brawler's scout
   at t156, t296, t316 (48 dmg). The scout deals 0 damage all game;
   killing it buys capture ticks that never matter (capture frozen
   at 13 while contested; target is 1000). The t316 shot is the
   endgame margin: from t316 it is mbt#2 (76hp) vs mbt#5 (66hp),
   both need 5 hits; mbt#5 lands its 5th at t401, mbt#2's 5th would
   land t416 because its t316 shot went into the scout. If that shot
   hits mbt#5, mbt#5 dies at t396 and mbt#2 survives at 12hp.
4. **The march mine is wasted and the zone mine never happens.**
   Mine at (18,13) is behind the fight (brawler fights at x20-21,
   never steps on x18). Engineer reaches (21,14) but dies at t167,
   before mineCooldown 100 elapses (next mine ~t209). A 45-dmg +
   60t-stun mine on brawler's actual entry tiles ((22,13/14) or
   (21,13)) would flip the race by itself.
5. Anchor pivot: aa death drops your volleyDps, pivot triggers
   ~t135, anchor holds (20,13) while engineer stays front at
   (21,14). Secondary — anchor still shoots — but the formation's
   soft units end up in FRONT of the anchor.

## Coordinator probes (diagnostic edits to r2, real sim, cell31)

Each probe is a minimal edit; outcome is deterministic when no
controller faults occur. Margins are damage diff + survivors:

- **P1 engineer holds west** (after march mine, engineer goal =
  support slot (19,14) instead of zone tile (21,14)): cell31 WIN
  t306, 411v282 (diff +129), survivors mbt#1 12hp + mbt#2 130hp.
  Fault-free run confirmed (0 exceptions, 0 timeouts, both sides).
  Held-out 15-0, fresh seeds 36004..50004 15-0.
- **P2 scout deprioritized** (targetScore -18 for scout/drone):
  WIN t416, 414v406 (diff +8), survivor mbt#2 28hp. Held-out 15-0,
  fresh 15-0. Real but thin alone.
- **P3 aa slot one tile west** (20,15): WIN t398, 405v402 (diff
  +3). Held-out 15-0, fresh 15-0. AA position alone barely matters
  — it is still the lowest-HP target in range.
- **P4 = P1+P2**: WIN t336, 411v360 (diff +51). WORSE than P1
  alone — the interaction is yours to understand (a live scout
  contesting longer? focus held off the aa?).
- **P5 roster ["mbt","mbt","mbt"]** (90 pts, third mbt takes gunner
  slot): WIN t299, 400v248 (diff +152), survivors 18+130hp.
  Held-out 15-0, fresh 15-0, much higher capture. BUT unmeasured
  against the field: max sight drops to 7 (nature), no mines, no
  aa vs coder-lancer's drone, 3 capturers instead of 4, artillery
  splash (hunter, coder-siege) vs a 3-heavy cluster. The field
  battery decides whether P5 is a fix or a trade.

Probes are evidence, not the candidate. Your v3 should be a
principled fix, measured — lane discipline as a formation property
(not one hardcoded tile), target selection that accounts for lane
availability and shooter value, mine placement on tiles the enemy
actually steps on with a withdraw that keeps lanes clear, aa
positioning that uses range 7 vs mbt 6 honestly (in a 4x4 zone the
enemy MBTs are within 6 of every zone tile — standoff means
standing west of the zone or accepting the trade and killing
faster). Roster changes are in scope if the field battery holds.

## Acceptance criteria (coordinator-measured, real sim)

1. Cell brawler:city:0:31 is a WIN in a **fault-free run**: 0
   exceptions AND 0 timeouts on BOTH sides (VM load can fault
   controllers and flip results; the coordinator re-runs until
   clean). Report the margin: damage diff + surviving hp. A win
   that needs opponent faults does not close the cell.
2. Held-out city/s0 vs brawler seeds 21004..35004: >=14-1 with
   seed31004 a win (15-0 preferred). r2 baseline: 14-1.
3. Field battery vs the other 10 v2 bots (--seeds 3, seed-base
   910000, ladder seeds, --trace): overall win% no worse than r2
   baseline minus 2 points. r2 baseline is 180-0 (100%). No
   opponent cell (opp x family x side) regresses from >=80% to
   <50%.
4. Clean rerun: 0 controller exceptions attributable to code
   (load artefacts re-run clean to prove it); draft legal at swept
   seeds; source <= 64KB; tick compute sane (r2 avg 0.30ms).
5. Fresh-seed guard: city/s0 vs brawler seeds 36004..50004 >=14-1
   (no overfitting to seed31).

Field drafts for reference: brawler mbt,mbt,aa,scout;
house-starter mbt,mbt,scout,scout; holder mbt,aa,support,engineer;
hunter mbt,artillery,scout,engineer; nemotron-phalanx
mbt,mbt,support,engineer; gemma-raider mbt,mbt,scout,engineer;
coder-lancer scout,scout,drone,mbt,engineer,scout; coder-siege
artillery,artillery,scout,mbt; qwen-flanker mbt,mbt,scout,aa;
random varies. Your r2 beats all of them 18-0 each at the
criterion-3 seeds — v3 must not give that back.

## Working protocol (same as round 2)

- Iterate in your sandbox (`.minimax/ptc/` staged sources +
  harness). Measure cell31, held-out, fresh guard, and a field
  screen in-sandbox; report numbers per variant.
- Your file writes may sit in the Jacquard approval queue — the
  printed-chunk protocol is the transfer: print the candidate
  source in chunks of <=40 lines, every line <=70 chars, chunk
  headers numbered, exactly as round 2. Stage the identical source
  at `.minimax/ptc/cand-r3v1.mjs` (then r3v2, ...) so the
  coordinator can cross-check tokens.
- Iterate at least twice: v1 -> coordinator measurement -> v2.
  Do not stop at a thin margin (+3/+8 style) if a principled
  change buys +100; criterion 1's margin is part of the deliverable.
- Report per iteration: changes vs r2 with reasons, cell31 margin
  (damage diff + survivors + death order), held-out, fresh guard,
  field screen, anything you ruled out with evidence.
- Nothing uploaded, nothing committed. The coordinator integrates.

First reply: your read of the mechanism (agree/disagree with the
five points, with your own trace check if you dispute any), your
planned v1 changes, and how you will measure. Then build v1.
