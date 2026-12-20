# mcode-bastion — Round-2 report

Seat: MiniMax Code (mcode TUI, Thor tmux arena-seats:mcode,
~/arena-seat-mcode). Coordinator: Muse subagent (reassembly +
independent measurement on this VM). Candidate:
`bots/mcode-bastion/r2-candidate.js` (781 lines, 25,465 bytes).
**Not uploaded, not committed** — coordinator uploads after the
competence-floor deploy.

## Diagnosis carried in (from DIAGNOSTICS-R2.md, probe-verified)

Round-1 v2 (mbt+engineer+support+aa, 90 pts, volley 35) at 1688,
15-3-0. Weaknesses: (1) side-0 DPS races lost to two-MBT drafts —
all 3 ladder losses side-0 eliminations; battery vs brawler 6-9 as
side 0 vs 12-3 as side 1; coordinator probe (local-test seeds 1-5 ×
3 families): side0 10-5, side1 15-0. (2) Nature sight deficit (max
sight 8, no scout; nature 3-3 vs city/bridge 6-0). (3) Hill pressure
single-threaded (capture stops when the anchor dies).

## Iteration 1 (seat v3b → r2-v1.js): the roster is the fix

Seat ported the real sim into its sandbox (its shell/write tools are
gated by the Jacquard approval queue) and validated the port against
the coordinator baseline exactly (side0 10-5 with identical per-family
split, side1 15-0; a child agent re-derived 30/30 games).

Changes vs v2:
- **Draft: ["mbt","mbt","aa","engineer"] = 100 pts, unconditional**
  (no side/family branch). Volley 35 → 47; two heavies both hit armour
  at full value; second heavy is a second capturer; engineer becomes
  a third capturer when mines run out. Support dropped: a heal is
  6 hp/24 ticks against a 48-point volley every 24 ticks (~9% of
  incoming damage), while mines physically stop the approach.
- Roles assigned from draft order (roster-agnostic), anchor fallback
  at 70% HP (was 40%) with DPS-aware pivot (gives up front tile when
  visible enemy volley beats ours, stays in zone, hysteresis),
  support-never-shoots-while-heal-available (one cooldown serves both),
  scout screen when a scout is drafted (not in this roster).

Seat's variant screen (side-0 vs brawler, seeds 1-5): v2 10-5;
v3b [mbt,mbt,aa,eng] 15-0; v3a [mbt,mbt,scout,eng] 13-2;
v3c [mbt,mbt,aa,scout] 13-2; v3d (v2 roster + new tactics) 7-8 — the
control proving the gain is the roster, not the tactics. Tactic
isolation (40% vs 70% fallback, pivot on/off, 24 games): all within
noise (Fisher p ≥ 0.61).

Coordinator independent measurement of r2-v1 (real sim, this VM;
detail in r2-test1.txt): local-test seeds 3: 90/90; seeds 5: 150/150;
side0 vs brawler 15-0, side1 15-0, nature 10-0, vs random (ladder
seeds, 30 g) 30-0. Fresh seeds 6-20 (90 g/opponent): brawler 88-2,
house-starter/holder/hunter/random 90-0 each. v2 on the same fresh
seeds vs brawler: 61-29. The only remaining losses: city/side0
seed7004 (elimination t341, dmg 283v374) and seed13004 (t389,
347v402).

## Iteration 2 (seat v4a → r2-candidate.js): the lane-rounding bug

Seat traced both reproducers tick-by-tick and found a real bug, not
a tuning gap: `obs` positions are rounded to 3 decimals
(`+u.x.toFixed(3)`), but the sim's shot-blocker uses raw floats. A
unit at x=20.9997 is observed at 21.000, so the controller's lane
check floored to tile 21 while the sim's firing line ran down column
20 — and the sim found the controller's own aa/engineer on it. Seed
7004 trace: 5 friendly-fire hits (ticks 127/132/147/159), 58 damage
into its own units, 283 damage dealt. Fix: enumerate every tile a
unit can really occupy (observed tile, plus one below on any axis
whose observed coordinate is an exact integer) and rebuild the sim's
Bresenham line over candidate shooter/target tiles; candidate tiles
rebuilt once per tick, extra line variants only when a coordinate is
an exact integer (no added per-tick weight).

Ruled out with trace evidence: building shadow (0 blockedShot from
bastion), congestion (blocked_share 0%), mine timing (march mine
landed tick 108 vs first contact 92, but the enemy never entered the
zone in either loss — capture 17/26 — so mines had no target; the
DPS race was causal). 40% anchor fallback A/B: identical on all
three city cells (15-0 / 14-1 / 15-0), so 70% kept. City formation
spread and side-0 draft: rejected (no problem to fix / unconditional
draft already holds side 1 at 15-0).

## Numbers, before → after (coordinator-measured, real sim)

| cell | v2 | iter 1 | iter 2 (candidate) |
|---|---|---|---|
| side0 vs brawler, seeds 1-5 (15 g) | 10-5 | 15-0 | 15-0 |
| side1 vs brawler, seeds 1-5 (15 g) | 15-0 | 15-0 | 15-0 |
| nature vs brawler, seeds 1-5 (10 g) | 9-1 | 10-0 | 10-0 |
| city/s0 vs brawler, seeds 6-20 (15 g) | — | 13-2 | **15-0** |
| city/s0 vs brawler, seeds 21-35 held-out (15 g) | — | 14-1 | 14-1 |
| brawler fresh seeds 6-20 (90 g) | 61-29 | 88-2 | **90-0** |
| house-starter / holder / hunter / random, fresh 6-20 | — | 90-0 ea | 90-0 ea |
| local-test seeds 5 (150 g) | 97% (seeds 3, R1) | 150-0 | 150-0 |
| vs random, ladder seeds (30 g, floor record) | 30-0 | 30-0 | 30-0 |

Seed 7004 after fix: 283 → 374 damage dealt, win. Seed 13004:
347 → 414, win. Only 3 of 60 city-cell games differ between
iterations — the fix is surgical.

Remaining known weak cell: city/side0 seed31004 (elimination t401,
dmg 398v438) — lost by both iterations; the natural target if a
further iteration is ever wanted. It is 1 loss in 450 fresh-seed
games measured for the candidate.

Draft legality sweep (coordinator): seeds {1, 1000, 20261225,
500000, 987654} × both sides × 3 families — always
[mbt,mbt,aa,engineer], 100 pts, OK.

Exceptions/timeouts: one loaded run showed 1-4 "exceptions"; root
cause is the sim's 60 ms VM wall-clock tick timeout under this VM's
load (~3 on 1.5 CPUs), not a code throw — instrumented hunt over 150
games caught 0 JS throws; tick compute avg 0.30 ms (v2 identical
profile); clean reruns show 0 exceptions everywhere. MAX_FAULTS=50;
ladder risk on Thor hardware negligible.

## Reassembly integrity

Seat printed iteration 1 in 19 chunks, iteration 2 in 20 chunks
(≤40 lines each, ≤70 chars/line), per the round-1 protocol; its
file writes sat in the Jacquard approval queue, so printed chunks
were the transfer. Coordinator reassembled mechanically (chunk order,
4-space pane-indent strip; no other edits). Both reassemblies pass
`node --check` and load in local-test. Cross-check against the
seat's staged measured sources (cand-v3b.mjs / cand-v4a.mjs pulled
from Thor): **token-identical** (5,416 / 5,618 tokens) modulo the
header comment block and pane whitespace. Line counts: r2-v1.js 738,
r2-candidate.js 781 (seat's byte counts differ by trailing-newline/
header accounting; code tokens match exactly).

## Floor self-check

Competence floor passes trivially: vs random 30-0 at ladder seeds
(above), 0 exceptions, draft legal at all swept seeds, moveTicks > 0
every game (blocked_share 0%). Ready for coordinator upload after
the floor deploy.
