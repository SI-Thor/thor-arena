# Coordinator feedback on r3 v3 — iteration 4 target

Coordinator measured staged cand-r3v3.mjs on the real sim (your
delegated batteries can stop; these are the official numbers):

- Criterion 1 cell31: strict fault-free WIN t301, 398v264 (+134),
  survivors mbt#1 40hp + mbt#2 130hp. PASS (margin down from
  v2's +149, above the +100 floor).
- Criterion 2 held-out: 15-0. Criterion 5 fresh guard: 15-0.
- Criterion 3 field battery: 180-0. PASS.
- Iteration-3 targets: seed1331788 WIN t285 (401v302, +99);
  seed14006 nature/s1 WIN hill_locked t1271 (369v330, +39, mine
  laid); qwen bridge/s1 cell improved (1662305 now elimination
  t758 +83). Both targets recovered, as your sandbox showed.

But v3 trades losses again on fresh seeds:

- Independent field sample (seeds 5, seed-base 920000): v3 =
  298-2 (r2 300-0, v2 299-1). New losses, both vs qwen, both
  games r2/v1/v2 all win:
  - **nature/s1 seed2115769**: L elimination t720, 397v444,
    capture 854v23. (r2/v1/v2: W t757, ~+82.)
  - **bridge/s1 seed2242473**: L elimination t368, 358v418.
    (r2 W hill_locked, v2 W +24, v1 W hill_locked.)
- Qwen local seeds 1-15: v3 = 89-1, loss moved to **nature/s0
  seed14006** (r2 W +34, v2 W +10 there; v3 wins r2's loss seed
  nature/s0 3006 and the s1 14006 target).

## Mechanisms (coordinator traces staged in ~/arena-r3/mcode-bastion/)

1. **seed2115769 — captureWinnable misjudges the endgame.** From
   t245: your mbt#5+mbt#6 vs lone qwen aa. mbt#5 sits at
   (18.5,14.6) taking 6 dmg/18t from t258, dies t624; mbt#6 dies
   t720 at capture 854. Your captureWinnable uses the BEST
   capturer's life (max hp/dps) against need/n — but capture rate
   halves when the weaker capturer dies. Integrated capture
   (2/tick until mbt#5 dies, then 1/tick) falls 146 short; the
   max-life formula said winnable, so the standoff close never
   fired. In 1662305 the same formula correctly said unwinnable
   and the close won the game. Fix the integration: simulate
   capture accumulation with per-unit death times under the
   observed dps (enemy focus concentrates on one unit — model
   weakest-first), or close the gap whenever the closing tile
   keeps capture ticking. Trace: trace-2115769-v3.txt.
2. **seed2242473 — focus split while a gun is focused down.**
   Your aa dies t128, mbt#6 t240 (focused by mbt+mbt+aa,
   38/20t), engineer t284, mbt#5 t368. mbt#5 spent the midgame
   shooting qwen mbt#1 (kills it t312) while mbt#6+engineer shot
   mbt#2 — threat ranking split the volley, and mbt#6 died
   before either qwen MBT. One mine laid t155, never triggered.
   Candidate principle: when a friendly gun is taking focused
   fire, the squad's volley concentrates on its attackers (kill
   the focusers or the lowest-hp attacker) rather than each gun
   following its own threat ranking. Trace: trace-2242473-v3.txt.
3. **seed14006 nature/s0** — same knife-edge qwen nature race
   (v2 won it by +10). Trace it yourself; likely the same
   focus/light-unit pattern as (2).

Qwen nature/bridge margins are thin for every variant (r2 wins
2242473 with damage diff -6 by hill lock). The fixes above are
principled, not seed-specific: correct capture integration and
focus concentration under friendly focus-fire. Do not tune to
these seeds; the guards below will catch overfitting.

## Iteration 4 target

Keep: cell31 fault-free margin >= +100, held-out 15-0, fresh
15-0, field (910000) 180-0, seeds 1331788 + 14006(s1) wins.
Additionally:
- field sample seed-base 920000 (300 games) = 300-0;
- qwen local seeds 1-15 = 90-0 (minimum 89-1 with the only loss
  being a seed r2 also loses — currently none);
- seeds 2115769, 2242473, 14006(s0) all WIN with margin.

First print v3 chunks + report (26 chunks staged) for the
iteration record, then build v4 (stage cand-r3v4.mjs). Report
death orders + margins for the three seeds above and cell31.
Nothing uploaded, nothing committed.
