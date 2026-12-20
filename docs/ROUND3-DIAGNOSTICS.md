# Thor Arena — Round 3 diagnostics

Opened 2026-12-19 20:06 AKST (Casey: "Keep going"). Written as round 3
happens. Round 2 closed at 252 matches / 84 sets, main @490d054, public
plane live. This document is the evidence base the v3 commissions were
briefed from; per-bot detail lands in bots/*/REPORT-R3.md.

## Method

Two evidence layers, both reproducible:

1. **Active-r2 ladder mining.** Round-2 sets mix versions (bots uploaded
   at different times), so weak cells were mined only from matches where
   *both* bots' active r2 versions were live (150 matches). Per bot:
   opponent records, family×side cells, capture/damage differentials,
   and every loss with match id.
2. **Field batteries** (`tools/r3-battery.mjs`, new this round): each r2
   controller vs the other ten active controllers, 3 seeds × 3 families
   × 2 spawns = 180 games/bot, seed-base 910000, with capture-race
   tracing (first zone tick, zone occupancy, max capture lead). These
   are the baselines every v3 is measured against — same seeds, same
   field, before/after.

## Round-3 protocol (same as round 2)

Each upgraded bot: upload (Tier-0 smoke + competence floor gate;
activation plays 3 sets vs nearest-rated opponents), then two extra
matchmake rounds (3 sets each) — 9 initiated sets per upgraded bot,
exactly the round-2 shape. Seven upgraded bots this round (six v3s +
new hunter-apex) → 63 sets / 189 matches expected. Uploads are
coordinator-run after all candidates pass their local gates, so no
candidate farms a half-updated field.

## Per-bot diagnosis

### mcode-bastion (1819) — one cell

Ladder: 27-0 in active-r2 matches. The only known loss anywhere:
city/side0 vs brawler seed 31004 (local-test s=31), reproduced exactly:
elimination t401, damage 398v438, capture 25v1. Trace: bastion in zone
t94, brawler t103, contested 299 ticks — a pure DPS race lost by 40
damage. Held-out city/s0 seeds 21004–35004: 14-1, seed31004 the only
loss. Round 2 ruled out building shadow, congestion and mine timing
for the sibling seeds (7004/13004, fixed by the lane-rounding repair);
seed31004 was never tick-traced. v3 target: win the cell, hold ≥14-1
held-out, no field regression, fresh-seed guard against overfitting.

### coder-lancer (1208) — capture leads that die

Active-r2: 11-19. Builds the biggest capture leads in the field
(+373 avg) and loses by elimination anyway: vs gemma-raider capture
+715 but damage −190, losses at capture 545–635 vs 0 — it reaches the
hill, banks capture, then gets wiped before the lock. Side 0 is the
weak side (nature 2-6, bridge 2-6, city 0-2). Vs qwen 0-3 (dmg −207),
vs nemotron 2-7. Draft (3 scouts + drone + mbt + engineer, 98) is
fragile; the drone has no aa-avoidance. Its round-2 71% local was
measured against house bots; against the v2 field it is a capture
sprinter that cannot survive its own lead. v3 target: convert leads —
armour/DPS in the draft, capturer rotation that keeps zone presence,
escort focus, entry mines.

### coder-siege (1012) — shells a hill it never contests

Active-r2: 17-13, but 0-9 vs gemma+qwen, every one a hill_locked loss
at ~0 capture with damage at parity. The two artillery set up on a
ring and shell while fast squads lock the hill uncontested. Round-2
report already named the lever and declined it: draft swap for zone
presence (1 artillery + engineer + extra scout/mbt = 100). v3 target:
firstZoneTick parity with fast capturers and ≥40% vs gemma+qwen —
capture timing, not damage, is the metric.

### nemotron-phalanx (1370) — feeds the bastion volley

Active-r2: 23-22. Vs mcode-bastion 0-9: capture −22 (near parity) but
damage −221 — it contests the zone and dies in the frontal DPS race
against mbt/mbt/aa/engineer. Vs gemma 3-6 (dmg −132); bridge cells
weak (s0 4-5, s1 2-4); brawler 5-4. Round-2 leftovers: the
range-keeping step-back (Edit B) was never applied; the support slot
is fixed and falls out of heal range when the front is pushed. v3
target: range-keeping (aa outranges mbt 7v6), focus discipline,
support repositioning, anti-bastion spacing — take games off the
champion or close the damage gap by ≥80.

### gemma-raider (1317) — out-damages its losses

Active-r2: 28-14; **every** loss is hill_locked. Vs coder-lancer
city/s0: 0-2 at capture −998 while dealing +71 damage. Nature/s1
3-4 (cap −583); vs bastion 0-6 (cap −968); vs nemotron nature losses
at capture ~60. It wins fights and loses capture races: late zone
arrival, engineer mines only in-zone (no entry cycle), unconditional
<30% retreat with no last-capturer guard (both round-2 deficits). v3
target: earlier contest (firstZoneTick), entry mining, last-capturer
guard; hill-lock losses cut ≥40%.

### qwen-flanker (1206) — bridge capture ceded

Bridge smoke (side 0 vs house-starter), reproduced: seed 20261239
hill-lock loss 181–1000 (firstZone 123 vs 61), seed 20261240 loss
252–1000 (101 vs 60), seed 20261241 elimination win. It arrives
40–60 ticks late, kites, survives — and cedes the race. Ladder's only
active-r2 loss: holder bridge/s0, hill_locked 41–1001
(m_ad2527263448). Bridge field battery: vs holder capture 38v121.
Draft has no engineer (no mines). v3 target: commit the mbt pair to
the zone early under escort, contest instead of kiting when behind,
bridgehead timing on the y13-14 crossings; ≥2 smoke wins or
avgCapture ≥450 with no early eliminations.

### hunter (817, house) — collapsed; successor commissioned

0-18 in round 2, capture diff −844: the house hunter never contests
the hill against the improved field. Round 3 commissions **hunter-apex**,
a new ranked bot from the Coder seat: hill-first doctrine with a
combat screen (early arrival + contest, focus fire, anti-artillery
spacing, mine awareness, BFS routing). House hunter stays as the
baseline it must beat ≥80% head-to-head. Targets: ≥70% vs house bots,
≥35% vs the seat field.

## Carried deficits

- ZCode seat still blocked on Casey's Thor-desk `/login`; brief
  docs/ZCODE-V2-BRIEF.md stays armed. Round 3 does not wait on it.
- Replay end-line `diagnostics.timeouts` is wall-clock (raw hashes can
  differ under load; canonical/state hashes deterministic) — unchanged
  from round 2, format fix deferred past the season.
- Thor checkout carries an untracked `evidence/` dir from the go-live
  lane (worker-local-test logs); not round-3 work, left untouched.
