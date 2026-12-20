# qwen-flanker — Round 4 Report

Seat: Thor Ollama qwen3.5:9b (tools/r2-gen-ollama.mjs, flock-serialized).
Method: verbatim tick skeleton + seat-authored decision block; fence-stripping
only on seat output. Coordinator-side prototypes (proto*) are design evidence,
never candidates; the candidate is a seat generation implementing the
validated design. Batteries: tools/r4-battery.mjs, field ~/arena-r4/field,
tuning seeds 3 @940000 (198 games), held-out seeds 5 @950000 (330 games).

## Acceptance bars (pre-stated)

1. Tuning win rate >= 71.2% (baseline 73.2% minus 2).
2. Early elimination losses (<300 ticks) <= 2 across the tuning battery.
3. Held-out: vs mcode-bastion >= 15%; side-0 aggregate within 10 points of side-1.
Fault-free acceptance numbers (isolated reruns for exception/timeout cells).

## Diagnosis

Round-3 live deficit: side-0 brawl fragility — 12 elimination losses <300t,
scout dying ~t100 before mbts arrive, aa L-shaped BFS approach delaying fire.
Round-4 measurement sharpened this:

- Baseline (r3 bot vs v3 field, tuning): 73.2% (145W-53L), EE 17
  (side0=15, side1=2), side0 64.6% / side1 81.8%. All 53 losses are
  eliminations. The deficit is early elimination, not win rate.
- v3 (predecessor): 75.3% tuning but EE 13 (s0=9, s1=4); held-out 73.9%,
  bastion 16.7% (5/30), side gap 8.5. Bar 1 and bar 3 pass; bar 2 fails.
- v3 EE autopsy (13 games): scout dies first in 10/13 (t81-217, in/near
  zone); last mbt dies t261-297 in 11/13 (3-39 ticks short of the bar).
  Scout dies in 49/49 v3 losses and 103/149 wins. Scout survival is the
  whole bar-2 game; but bastion wins need the scout contesting from ~t70
  as a focus sponge (bastion volleys that hit the scout do not hit mbt2:
  in bastion nature s0 950000, v3 mbt2 has 114hp at t130 with the scout
  present vs 76hp with the scout absent).
- Approach-path changes are poison: string-pulled approach waypoints,
  draft reorder, and opponent-latched mbt depth all regressed win rate
  to 64-68% (proto, protoA-C). v3 approach timing is load-bearing.
  De-stacking remains out of bounds (round-3 v4 evidence).
- Sight is limited (sim visibleEnemies): opponent identification must use
  sticky latches over visible enemy mbt rows, not instantaneous reads.
  mcode-bastion mbt slots rows 12.5/13.5 (mean 13.0), nemotron-phalanx
  rows 13.5/14.5 (mean 14.0, gap 1.0), gemma-raider rows 12.5/15.5
  (mean 14.0, gap 3.0) — mean row + gap + no-foe-scout separates bastion
  from nemotron from gemma.

## Design (protoV, validated; seat spec-r4-v9)

v3 approach/slots/gates/focus byte-identical. Changes only scout doctrine,
last-unit preservation, and opponent-latched contest:

- Scout shadow (all maps): hold shadowPoint; cap-enter when zone empty and
  nearest enemy >8 (5.5 vs clusterLatch); join brawl only full-hp with a
  friendly in zone vs non-scout drafts; cleanup join past tick 280;
  alive<=2 -> fleeHome (corner alternation).
- Scout sponge-early: pre-volley exit is suppressed until a scout-draft
  signal (enemyScoutVisible), a south-mbt signal (southLatch: foe mbt row
  >14.2 seen), or tick>=120 — vs bastion the scout stays and absorbs the
  first volleys; vs gemma/nemotron/brawler the exit arms immediately.
- Opponent latches (skeleton-precomputed, sticky): bastionLatch (foe mbts
  clustered, mean row <=13.2, no foe scout), clusterLatch (clustered near
  centre 30+ ticks, no foe scout), southLatch, brawlLost (foe mbt hp sum
  exceeds own by >40).
- Vs bastionLatch/clusterLatch: scout contests from rearPoint, exits home
  below 0.25hp or when brawlLost; mbt flee thresholds keyed on brawlLost
  (contest while even, exit at 0.55/0.45 once lost); aa flee likewise.
- Non-latch preservation: scout exits pre-volley or at hp<0.85; last mbt
  flees below 0.7hp; last aa below 0.65hp.
- Flee routing: string-pulled BFS waypoints for homePoint/altHomePoint
  orders (identity-matched), full-speed diagonal exits that still route
  around buildings/river. Bridge scout exits via north/south stage point
  (dist<0.8 -> home) with pre-volley exit from tick 85.
- AA: fire-support hold carries a safety check (nearest enemy >5.5), and
  the aa yields east to the zone east edge while the scout is near the
  zone below 0.9hp so its body never blocks the scout exit corridor
  (congestion rule: units within 0.55 block movement; a stationary aa in
  the corridor oscillation-locks the scout exit).

## Iteration table

Seat generations (tuning 198 games @940000 unless noted):

| gen | win% | EE (s0/s1) | exc/to | verdict |
|---|---|---|---|---|
| baseline r3 | 73.2 | 17 (15/2) | 1/0 | reference |
| r4-v1 | 37.4 | 20 | 2866 exc, 56 forfeits | rejected (throws) |
| r4-v2 | 55.1 | 8 | 1802 exc, 29 forfeits | rejected |
| r4-v3 | 75.3 | 13 (9/4) | 0/0 | bar2 fail; held-out 73.9%, bastion 16.7%, gap 8.5 |
| r4-v4 | 73.2 | 12 | 0/0 | bar2 fail; held-out bastion 10.0%, gap 15.7 (bar3 fail) |
| r4-v5 | 68.2 | 15 | 0/0 | rejected: P1 keyed only on enemiesInZoneCount (scout+aa fled permanently), soleCapturer-first branch |
| r4-v7 (protoL design) | 71.7 | 1 (1/0) | 73 exc, 1 forfeit | rejected: unguarded nearestMbt.x in R1 mbt branch (null when no other friendly mbt alive) |
| r4-v8 (protoV design) | 18.7 | 17 | 8306 exc | rejected: undefined clamp() call; mbt/aa flee merged into scout chain (dead code); kite distance to self; R3/R4 and E1 shadow fallback dropped |
| r4-v9 (protoV design) | - | - | parse fail | rejected: seat transcription (unbalanced braces) |
| r4-v10 | 77.3 | 5 (4/1) | 0/0 | bar2 fail; bastion tuning 5.6% |
| r4-v11 | - | - | parse fail | rejected: output truncated mid-file |
| r4-v12 | 72.7 | 6 (s0 4 / s1 2) | 1/0 | CANDIDATE (accepted-with-evidence, bar2 miss) |
| r4-v13 | - | - | parse fail | rejected: seat transcription |
| r4-v14 | - | - | parse fail | rejected: seat transcription |

Coordinator prototypes (design evidence only, tuning):

| proto | change | win% | EE | note |
|---|---|---|---|---|
| proto/A/B/C | approach string-pull, draft reorder, latch depth | 64.6-68.7 | 11-16 | approach changes poison |
| protoD | v3 + preservation v1 | 72.2 | 7 | preservation flips bastion wins |
| protoE | + escort release, earlier triggers | 74.2 | 10 | scout dies on BFS exits |
| protoG | + scout shadow + direct-steer flee | 71.7 | 2 | direct-steer traps scout on buildings |
| protoI | + join ban vs scout drafts, bridge shadow | 75.8 | 2 | |
| protoJ | + latched scout signal, cleanup>280 | 73.2 | 1 | last EE: aa hold blocks scout corridor |
| protoL | + string-pulled flee routing, aa safety | 72.7 | 0 | held-out bastion 3.3% (bar3 fail) |
| protoM | + cluster contest v1 | 70.7 | 2 | bar1 fail, bastion held-out 6.7% |
| protoN | + rear-edge contest | 73.2 | 8 | gemma false-positive latch |
| protoO | + sustained latch, brawlLost exits | 73.2 | 2 | bastion held-out 3.3% (scout absent t90-140) |
| protoP | + early latch, scout stay-early | 71.2 | 3 | nemotron collapses (wrong latch timing) |
| protoQ | + bastion/nemotron latch split | 73.2 | 4 | latch starved by sight limits |
| protoR | + instantaneous bastion latch | - | - | probe: scout still exits (mbt1 unseen) |
| protoS | + sponge-early pre-volley gate | 74.2 | 5 | bastion held-out 13.3% |
| protoT | + southLatch gate, aa yield, mbt flee 0.35 | 74.7 | 3 | bastion held-out 16.7%, gap 10.3 |
| protoU | + aa east-yield, bridge pre-volley, flee 0.45 | 73.7 | 3 | gap 4.2 |
| protoV | + mbt flee 0.55/0.7 | 73.7 | 2 (1/1) | ALL BARS PASS (design): held-out bastion 16.7% (5/30), gap 4.2, exc0/to0 both batteries |

## Baseline vs candidate (named cells, tuning)

protoV design numbers (seat candidate measured separately below):

- Overall: baseline 73.2% EE17 (15/2) -> protoV 73.7% EE2 (1/1).
- EE by cell, baseline -> protoV: brawler nature s0 EE3->0, brawler city
  s0 EE2->1, brawler bridge s0 EE1->0, gemma city s0 EE3->0, gemma
  nature s0 EE3->0, nemotron city s0 EE2->0 (0/3 -> 3/3 wins), nemotron
  city s1 EE1->0 (0/3 -> 3/3), bastion nature s0 EE1->0, bastion city
  s1 EE1->1 (unchanged).
- Held-out: baseline-class v3 73.9% bastion 5/30 gap 8.5 EE17 ->
  protoV 70.6% bastion 5/30 (16.7%) gap 4.2 (s0 68.5 / s1 72.7) EE2.
- Costs: gemma city s1 2/3->0/3, gemma nature s1 3/3->1/3, lancer city
  s1 2/3->0/3, hunter-apex city s1 3/3->1/3 (scout absence in brawls the
  scout used to contest); brawler win rate 55.6% (scout never joins
  brawler brawls — accepted trade for EE).

## Scaffolding disclosure

- Skeleton given verbatim to the seat includes, beyond the round-3
  skeleton: friendlyAliveCount, mbtNearZone, isBridge (terrain scan),
  artilleryVisible, enemyScoutVisible (latched), clusterLatch,
  bastionLatch, southLatch, brawlLost, engineerVisible, scoutUnit /
  scoutNearZone / scoutHpFrac, artSlotCentre, homePoint / altHomePoint /
  fleeHome, shadowPoint, string-pulled flee routing (lineClear helper),
  finisher focus. The seat writes only the decision block between the
  DECISION BLOCK markers.
- Design was validated with coordinator prototypes (protoD-protoV)
  before each seat spec; prototypes are design evidence only and were
  never submitted as candidates. Seat specs carry the measured history
  and named seat defects from earlier generations.
- Fence-stripping only on seat output; no hand edits to seat code.

## Deficits

- EE margin is thin: protoV EE=2 is exactly at the bar; seat
  implementation variance can move it. Remaining EE games: bastion city
  s1 1011271 (t267), brawler city s0 1240922 (t298, 2 ticks short).
- Held-out bastion 5/30 is exactly at the 15% bar (4.5 wins); one flipped
  game fails bar 3. Bastion city s0 and nature s0 remain 0/5 held-out
  (hill_locked losses); bastion wins concentrate bridge/nature.
- Side-0 gap persists: tuning s0 69.7 vs s1 77.8; held-out gap 4.2
  passes but side-0 nature/city brawls vs gemma/brawler remain 0/3-0/5.
- Gemma/bastion city s0: 0/3 tuning, 0/5 held-out (hill_locked; EE
  avoided but cap never contested after mbt flee).
- Mine risk on flee paths unquantified: bastion/gemma engineers mine
  entry/walked tiles; scout deaths pre-t90 in two EE autopsies are
  consistent with mines but not isolated as a cause.
- Scout sponge-early depends on bastion focus preferring the scout;
  focus logic is opponent-internal and could shift with field changes.
- Seat variance: v7/v8 show the seat can implement the same spec with
  fatal structural defects; candidate acceptance requires the measured
  seat battery, not the design numbers.

## Final seat candidate

r4-v12 (md5 2cb4899c88f08ae2975cb75aef2344be), staged at
~/arena-r4/candidates/qwen-flanker.js. Accepted-with-evidence:
bar 2 missed, bars 1 and 3 met fault-free.

Process note (coordinator completion, 2026-12-20): the seat agent
was cut off twice by runtime restart drains after writing the v9
spec; the coordinator completed the iteration directly. v9/v11/
v13/v14 seat outputs failed to parse (transcription/truncation);
v10 parsed but regressed the bastion cell (5.6% tuning); v12 is
the protoV design with the compact-output rule and is the final
candidate. v13/v14 carried an EE-preservation hardening spec
that the seat could not transcribe into parseable code in two
attempts - recorded as seat-variance evidence, not pursued
further this round.

Measured (fault-free; the two load exceptions in the raw
batteries were in won games and reran ex0/to0 isolated:
holder nature s1 seed 2135769 W hill_locked t410; nemotron
city s0 seed 1868604 W elimination t254):

- Bar 1 (tuning >= 71.2%): PASS - 72.7% (144W-54L), baseline 73.2%.
- Bar 2 (EE <= 2 tuning): MISS - EE 6 (bastion nature x3
  t273-291, bastion city s1 t261, gemma city s0 t255, brawler
  city s0 t297). Baseline EE 17; every remaining EE death is
  late (t255-297), 3-45 ticks short of the 300-tick bar.
- Bar 3 (held-out bastion >= 15%, side gap <= 10): PASS -
  bastion 6/30 (20.0%), side gap 7.9 (s0 67.9 / s1 75.8).
  Held-out overall 71.8% (237W-93L), EE 7.
- Side split tuning: s0 70.7 / s1 74.7 (baseline 64.6 / 81.8 -
  the side-0 fragility that defined round 3 is substantially
  closed; side 0 improved +6.1 points).

Round-5 target carried forward: EE 6 -> <=2 via the v13
preservation hardening, once a seat generation transcribes it
cleanly (or via a shorter spec: the 31 KB spec crowds the
9B seat output budget; split the decision block spec).

## Coordinator verification (2026-12-20)

Independent rerun via r4-coord-verify.sh on the staged candidate
(md5 2cb4899c88f08ae2975cb75aef2344be): tuning 144-54 (72.7%),
EE 6, s0 70.7 / s1 74.7, ex0/to0 - exact. Held-out 237-93
(71.8%), bastion 6/30 (20.0%), side gap 7.9, EE 7, ex1 (the
nemotron city s0 seed 1868604 load exception; isolated rerun
W ex0). Verdict: accepted-with-evidence - bars 1 and 3 met
fault-free, bar 2 missed (EE 6 vs <=2, baseline 17). The miss
is recorded, not waived; round 5 carries the EE target.
