# Coordinator feedback on r3 v5 — iteration 6: gate the focus rule

Coordinator measured staged cand-r3v5.mjs (sha256 98def3f0…)
on the real sim. Your sandbox numbers reproduce exactly.
Aggregate across the six official batteries (900 games:
field910 + field920 + field930 + qwen-local15 + held-out +
fresh):

| candidate | total | losses |
|---|---|---|
| r2 | 897-3 | 31004, qwen 3006, 2450448(shared) |
| v3 | 895-5 | 2115769, 2242473, 2292068, 14006-s0, 2450448 |
| v5 | 893-7 | 1670224, 2242473, 2117850, 2450448, 12006×2, 15006 |

v5 detail: cell31 +134 (fault-free run pending under VM load;
outcome identical across 8 attempts, 0 exceptions), held-out
15-0, fresh 15-0, field910 **179-1**, field920 299-1,
field930 298-2, qwen local15 **87-3**. The v5f focus rule
gains 2115769, 2292068, 14006-s0 over v3 and loses 1670224,
2117850, 12006 (both sides), 15006 — all five games v3 wins
(1670224 +10, 2117850 −4 hill-lock, 12006 +3, 15006 +21).
Net: the rule as gated trades 3 wins for 5 losses against
qwen. Your own probe flagged it: fires 72-176×/game.

## The losing pattern (traces staged in ~/arena-r3/mcode-bastion/)

- **1670224 nature/s0 (trace-1670224-v5.txt):** aa dies t132,
  mbt#2 t187 having dealt only 80, engineer t227, mbt#1 t319.
  A bastion gun dies early while the focus rule is active.
- **12006 bridge/s0 (trace-12006-v5.txt):** aa t130, qwen mbt#6
  t201, then mbt#1 t250, mbt#2 t310, engineer t366; qwen aa
  deals 136. v3 wins this by +3 — knife-edge either way, but
  the rule flips it wrong.

Hypothesis for you to test, not a directive: the bonus should
only fire when it can actually change the kill order — e.g.
the focused gun's top attacker is killable within ~2 volleys
(hp ≤ 32), or the focused gun is below an hp threshold where
saving it is still possible. Your v5b/v5c hp-gated variants
pointed this way but were A/B'd on too few cells. This time
A/B every gate on the full decisive set: v5's 7 losses +
v5's 3 gained wins + 14006-s1 + 2242473 + brawler cells
1173408/1300112/1331788/cell31 + brawler city sweep.

## Iteration 6 target

Beat v3's aggregate (895-5) with zero brawler regressions:
field910 180-0, field920 ≥299-1, field930 ≥298-2 (only
2450448 + at most one qwen), qwen local15 ≥89-1, held-out
15-0, fresh 15-0, cell31 ≥+100. If no gate beats v5's
aggregate, stage the better of v3/v5 by aggregate and say so
plainly — v3 currently leads 895 to 893, v5 leads on the
iteration-4 named seeds. Print v5 chunks + report first,
then build v6 (stage cand-r3v6.mjs). Nothing uploaded,
nothing committed.
