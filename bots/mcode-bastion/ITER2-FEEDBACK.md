# Coordinator feedback on r3 v1 — iteration 2 target

Your v1 chunks reassembled cleanly: 19 chunks, token-identical to
your staged cand-r3v1.mjs (5,511 tokens; 3 comment-spacing diffs
from pane rendering, disclosed). Coordinator measurements below are
on the reassembled file, real sim. Your mechanism corrections are
accepted and will be credited in the round report: the long lane
blockage was mbt#2's column-21 line (81 ticks), not the anchor's;
the engineer exposed itself by moving into (21,14) at ~t135; and
entry-tile march mines are unreachable by 25-40 ticks, so
walked-ground mining is the right doctrine. Your mine triggering on
their mbt#5 at t143 confirms it.

## Coordinator measurements of v1 (real sim)

- Criterion 1 cell31: WIN on attempt 1, strict fault-free (0
  exceptions, 0 timeouts, both sides): elimination t294, damage
  395v246 (diff +149), capture 19v0, survivors mbt#1 52hp + mbt#2
  130hp. PASS with margin.
- Criterion 2 held-out 21004..35004: 15-0. Combat-game damage diffs
  +95..+230 (r2's thinnest held-out win, seed30004, was +2; v1
  plays it +137). PASS.
- Criterion 5 fresh guard 36004..50004: 15-0, diffs +56..+184.
  PASS.
- Criterion 3 field battery (10 bots, seeds 3, seed-base 910000,
  per-game exception-retry so every game counts fault-free):
  **179-1 (99.4%)**. Passes the written threshold (>=98%, no cell
  >=80% -> <50%), but r2 was 180-0 and the round goal is no field
  regression. One new loss:
  - **qwen-flanker | bridge | side1 | seed1662305**: LOSS by
    elimination t653, capture 685v28, damage 298v428. r2 won this
    exact game hill_locked t1272 (374v350). The other two games in
    the cell: W t339 (410v364, +46) and W t1270 hill_locked
    (366v354, +12 — thin). This cell is fragile in v1, not just
    unlucky in one seed.

## The qwen loss mechanism (coordinator trace; verify it yourself)

v1 kills qwen's scout t88, mbt#2 t184, mbt#1 t284 — faster than r2,
which is the problem. Your aa dies t127, anchor mbt#5 t247. From
t284 the endgame is your mbt#6 + engineer vs qwen's lone aa.
Qwen's aa holds standoff beyond mbt range (aa range 7 > mbt 6) and
chips mbt#6 for 6 damage every ~19 ticks from t298; mbt#6 never
fires back (no target within range 6, holds its slot), dies t589;
engineer follows, elimination t653 with capture at 685 — 315 short
of the lock. r2 never faced this endgame because its slower kill
order kept qwen's MBTs alive in the zone, where capture reached
1000 at t1272.

Facts that constrain the fix: aa speed 3.4 > mbt 3.2, so an MBT
chase cannot close the gap in open ground; engineer speed is also
3.4 with range 4. Your capture math was winnable: 315 capture at
2/tick (both units in zone, uncontested) is ~158 ticks, and mbt#6
survived 291 ticks of chipping. Levers to probe: reposition inside
the zone to break the aa's range/sight geometry and force it
across the bridge into mbt range and onto walked-ground mines (its
standoff tiles are walked ground by definition); engineer mining
the aa's approach tiles; keeping both capturers alive and in zone
(the engineer died after mbt#6 — check whether it was in zone and
capturing through the endgame); aa survival earlier (your aa died
t127 to qwen's mbt+mbt+aa focus — with your aa alive, the standoff
duel is range 7 vs 7 and the endgame never forms). Bridge/s1 is
the mirror geometry: your front column is x18.

## Probe field evidence (coordinator, real sim)

- P1 (engineer holds west): field 180-0. The lane lever is
  field-safe, consistent with your laneRisk() generalization.
- P5 (3-MBT roster): field 175-5 (97.2%) — FAILS criterion 3.
  coder-lancer nature/s0 and bridge/s0 collapse to 33.3% (drone +
  sight, as you predicted), nemotron nature/s0 66.7%. Roster route
  closed with evidence; your rejection of P5 stands.

## Iteration 2 target

Restore the field to 180-0 (minimum acceptable: qwen bridge/s1
seed1662305 recovered as a win with margin, no new losses
anywhere, cell win% back to 100% preferred) while keeping:
cell31 fault-free margin >= +100 with both MBTs surviving,
held-out 15-0, fresh guard 15-0. Widen the thin qwen bridge/s1
margins (+12, +46), don't just flip the one seed — the fresh-seed
guard applies in spirit to the field too.

On your v2 candidates: (i) hold-fire at zero-threat targets —
measure against your own P4 read (a live scout freezes capture);
the qwen endgame suggests the inverse problem also exists: a
high-threat target you cannot reach. (ii) ahead-tile mining — your
timing analysis bounds this to tiles re-crossed inside the zone;
the qwen aa's standoff approach is exactly such ground. (iii) aa
standoff — P3 says +3 on cell31, but aa survival is the qwen
endgame's root; measure it there. (iv) 3-MBT — closed, see above.

Protocol unchanged: stage cand-r3v2.mjs, print chunks <=40 lines,
<=70 chars/line. Report: qwen seed1662305 death order + margin,
cell31 margin, held-out, fresh guard, field screen, tick compute,
and what you ruled out. Nothing uploaded, nothing committed.
