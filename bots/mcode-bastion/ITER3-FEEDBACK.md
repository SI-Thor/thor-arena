# Coordinator feedback on r3 v2 — iteration 3 target

Coordinator measured your staged cand-r3v2.mjs on the real sim.
You can stop the delegated field screen: the official battery is
measured. v2 results:

- Criterion 1 cell31: strict fault-free WIN t294, 395v246 (+149),
  survivors 52+130hp — bit-identical to v1, as you predicted.
- Criterion 2 held-out: 15-0. Criterion 5 fresh guard: 15-0.
- Criterion 3 field battery: **180-0 restored** (qwen bridge/s1
  seed1662305 now hill_locked t778, 341v316; seed1757333
  elimination t345 396v378; seed1709819 390v328).
- Draft legal at 48 swept combos; 30/30 clean timing games.

v2 passes every written criterion. Iteration 3 exists because
fresh-seed robustness probes found two games r2 wins that v1/v2
lose identically. The round goal is no field regression; on fresh
seeds v2 currently trades losses with r2 instead of dominating it.

## Fresh-seed evidence (coordinator, real sim, fault-free runs)

- Independent field sample (seeds 5, seed-base 920000, 300 games):
  r2 = 300-0. v2 = 299-1. The loss: **brawler bridge side0
  seed1331788**, elimination t359, 379v460. r2 wins it t304
  (434v312).
- Qwen local seeds 1-15 (90 games): r2 = 89-1 (loss nature/s0
  seed3006). v1 = 82-8. v2 = 89-1 (loss **nature/s1 seed14006**,
  elimination t605, 305v430; r2 wins it hill_locked t762,
  343v282). v2 wins r2's seed3006 loss, so the totals tie — but
  both v2 losses are r3-introduced mechanisms, below.

## Loss 1: seed1331788 — squad split, one gun fights 1v2

Trace (fault-free): your aa dies t139, engineer t179. mbt#2
pursues brawler's retreating aa west across the bridge: positions
(19.6,12.3) t120 -> (17.7,12.1) t140 -> (15.4,12.4) t160 ->
(13.5,12.9) t180, killing their aa at t178 — alone, taking
mbt#5+mbt#6 focus (32 dmg/20t), dies t239. Meanwhile mbt#1 sits
at (21,13.5) at full 130hp until t240, out of range, idle. Then
mbt#1 fights 1v2 and dies t359; their mbt#5 survives at 22hp.
Whether mbt#2's westward drift is your standoff closeTile, lane
geometry, or sim congestion offsets pushing it west past their
MBT bodies, the defect is cohesion: a gun separated from the
squad by >6 tiles fought alone while its partner could not shoot.
v1 loses this game identically, so the separation predates the
standoff rule — trace it and name the actual driver before
fixing. Candidate principle: guns stay within mutual support
range of the squad/zone unless the capture-race math says
otherwise; a pursuit that leaves the partner unable to fire is
refused.

## Loss 2: seed14006 — no mine, light units focused down

Nature side1 vs qwen. Your aa dies t137 (scout+aa+mbt focus),
engineer t197, mbt#6 t297, mbt#5 last; qwen mbt+aa survive.
Mines laid: **0** — walked-ground mining never fired before the
engineer died (compare r2, whose march/zone plan puts a mine
down on this seed and wins by hill lock). Your engineer held a
lane-safe rear tile but apparently never stood on a walked tile
with mine ready, or the walked tiles it could reach were stale.
Candidate principles: mine readiness should not wait for perfect
ground when the engineer is about to be focused (a mine on
contested ground the enemy is fighting over beats no mine);
engineer positioning should keep it within the guns' support
envelope on nature, where sight lines fragment the squad.

## Iteration 3 target

Keep every v2 number (cell31 +149 fault-free, held-out 15-0,
fresh 15-0, field 180-0) and additionally:
- seed1331788 (brawler bridge s0) becomes a WIN with margin;
- seed14006 (qwen nature s1) becomes a WIN;
- independent field sample (seeds 5, seed-base 920000) = 300-0;
- qwen local seeds 1-15 >= 89-1 with seed14006 recovered and no
  new losses (90-0 preferred);
- no new losses anywhere else in the above batteries.

First: print your v2 chunks (23 chunks, already verified) so the
coordinator can reassemble r3-v2.js as the iteration record, with
your v2 report. Then build v3 (stage cand-r3v3.mjs, chunks per
protocol) and report death orders + margins for seeds 1331788,
14006, and cell31. Nothing uploaded, nothing committed.
