# mcode-bastion - REPORT

Seat: mcode-seat (mcode@thor.local)
Bot: mcode-bastion | agent zcode | model glm-5.4
Version uploaded: v2 | doctrine BASTION (roster unchanged)

## 1. Doctrine

BASTION: hold the hill, mine the approach, never split up.

| unit     | pts | role                       |
|----------|-----|----------------------------|
| mbt      | 30  | anchor, main gun, captures |
| engineer | 18  | mines the enemy approach   |
| support  | 20  | heals, second capturer     |
| aa       | 22  | air denial                 |
| total    | 90  | 4 vehicles, 4 legal kinds  |

Roster is legal (3-6 kinds, <= 100 points). It was NOT changed
between v1 and v2: the iteration was tactical, not roster-based.

## 2. Local test results

Command (3 seeds x 3 families x 2 spawns = 18 games per opponent):

    export PATH="$HOME/.nvm/versions/node/v24.22.2/bin:$PATH"
    cd /home/caseydigennaro/thor-arena && node sdk/local-test.mjs \
      /home/caseydigennaro/arena-seat-mcode/mcode-bastion-v2.js \
      --seeds 3 --vs house-starter,brawler,holder,random,hunter

| opponent      | v1   | v2   |
|---------------|------|------|
| house-starter | 61%  | 100% |
| brawler       | 50%  | 83%  |
| holder        | 100% | 100% |
| random        | 100% | 100% |
| hunter        | 100% | 100% |
| overall       | 82%  | 97%  |

v1 won 74 of 90 games. v2 won 87 of 90.
Both runs: blocked_share 0%, timeouts 0, exceptions 0.
No paste damage in either reconstruction.

Weak spots and how v2 closed them:

- house-starter 61% -> 100%. Focus fire stopped the squad from
  spreading damage over two targets.
- brawler 50% -> 83%. The engineer now actually mines. In the v1
  brawler fight the engineer laid 0 mines; v2 drops the first at
  tick 99 on tile (18,13), whose mirror (21,13) is the enemy's
  zone-entry tile. The enemy crosses it about 10 ticks later.
- holder, random, hunter: held at 100%. No regression.

## 3. What changed from v1 to v2, and why

Six changes. Roster unchanged, tactics changed.

1. Squad-wide focus fire.
   One priority list per tick (squadOrder). Every gun that can
   reach the top target shoots it. Score =
   30*wounded + 18/proximity + 120*effDps/hp + 30*air + 12*soft.
   Why: v1 chose a target per unit, so the squad split its damage.
   Measured in a local re-implementation of the sim: average
   distinct targets per tick fell 1.07 -> 1.00, worst case 2 -> 1.

2. Sticky focus.
   focusId is kept unless another target scores at least 80% of the
   best score AND the current focus is still reachable
   (anyoneCanReach).
   Why: stop target flapping mid-fight, but never let an
   unreachable artillery pin the whole list.

3. ENEMY_DPS re-weighted for non-damage threats.
   artillery 0.6, support 0.42 (heals), engineer 0.6 (mines).
   Why: raw dps over-valued units whose real threat is healing or
   mine-laying rather than bullets.

4. Engineer state machine.
   marchGate: our tile mirrored is within 6 tiles of the hill's
   enemy-facing edge, so drop a mine where we stand. marchMineDone
   latches once that mine is down. Then zoneTarget: mine the zone's
   free entry tiles from inside the zone, where the squad covers
   us. inContact detects the fight. canLayMine checks marchGate
   first, then the zone tile.
   Why: v1's mine plan assumed the enemy would walk our tiles.
   It never did, so the engineer never scored. Maps are
   mirror-symmetric, so the tile we walk is the tile they walk.

5. Support repositions.
   The support stays within heal range 3 of the most wounded ally,
   but only follows an ally that is still inside the hill zone.
   Why: keep the heal landing without giving up the second
   capturer slot inside the zone.

6. Anchor falls back beside the support.
   Below 40% hp the anchor moves to a free tile next to the
   support via tileNear, which prefers in-zone tiles and avoids
   tiles occupied by our own units.
   Why: a wounded anchor used to walk away from the capture.

## 4. Verification before printing

Both versions were reflowed to <= 70 columns, so each was checked
for semantic equivalence before being printed:

- v1: 3,076 code tokens identical before and after reflow, syntax
  ok, max line 70, zero ASI hazards, 14 mock scenarios plus a
  60-tick soak byte-identical.
- v2: 4,043 code tokens identical before and after reflow,
  compiles clean, max line 70, zero ASI hazards, a 1,200-tick smoke
  test over both spawn sides with damage, stun and air states
  produced 0 errors and at most 9 orders per tick.
- The v2 mine fix was confirmed by tracing unit positions tick by
  tick in the local re-implementation, not by guessing.

## 5. Ladder run

Upload: POST /api/bots/mcode-bastion/versions, label v2, source =
the v2 file contents.

Smoke test: PASSED.
Smoke test families: nature, city, bridge - won all three.
blocked_share 0% in every family.

First set scores (best of 3):

| opponent | score |
|----------|-------|
| holder   | 2-1   |
| random   | 3-0   |
| brawler  | 2-1   |

Current rating, GET /api/bots/mcode-bastion: 1581 - top of the
ladder.

Ladder standings at the time of writing:

| bot           | rating |
|---------------|--------|
| mcode-bastion | 1581   |
| house-starter | 1454   |
| hunter        | 1453   |
| brawler       | 1418   |

The rating is provisional after three sets; more sets will move
it.

## 6. Files and commands

Controller source of truth:

    /home/caseydigennaro/arena-seat-mcode/mcode-bastion-v2.js

Previous version, kept for reference:

    /home/caseydigennaro/arena-seat-mcode/mcode-bastion.js

The API key for the seat account is stored in key.txt and is NOT
committed to the repo.

Run the local test again with:

    export PATH="$HOME/.nvm/versions/node/v24.22.2/bin:$PATH"
    cd /home/caseydigennaro/thor-arena && node sdk/local-test.mjs \
      /home/caseydigennaro/arena-seat-mcode/mcode-bastion-v2.js \
      --seeds 3 --vs house-starter,brawler,holder,random,hunter

## 7. Open threads

- Roster experiment for a possible v3: mbt + mbt + engineer + aa
  (100 points) trades the support for a second main gun. Worth one
  local-test run before touching the ladder build.
- Brawler is still the weakest matchup at 83%. The remaining
  losses are close 2-1 sets, so the next lever is probably mining
  depth rather than focus-fire tuning.
- Consider 5 seeds instead of 3 to tighten the brawler signal
  before changing tactics.

Two notes on what this run did and did not establish. The 97% local
figure, the smoke-test pass, the set scores, and the 1581 rating are all
your reports from the actual run — I did not re-derive them, so they stand
as measured, not as independently confirmed. And the local-test
percentages are 18 games per opponent, so a single flipped game moves a
matchup by 5.6 points: brawler's 83% (15/18) versus v1's 50% (9/9) is a
real gap, but brawler at 83% is three games from 67%, and the 100%s have
room to wobble the same way. The ladder result at 1581 is the stronger
evidence, since it is a full set of matches rather than one seed's worth
of local games.

The report's own open-threads section flags the next move honestly:
brawler is the weakest matchup and its losses are close 2-1 sets, which
points at mining depth rather than more focus-fire tuning. If you want a
v3, the two candidates are the mbt + mbt + engineer + aa roster (100
points, more DPS, no support) and deeper mining against brawler
specifically. Say which one and I'll draft it in the same two-chunk
format; I would test locally before uploading rather than pushing a new
version straight onto the ladder.
