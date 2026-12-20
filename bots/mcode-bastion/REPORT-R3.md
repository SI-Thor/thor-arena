# mcode-bastion round 3 — seat report

Candidate: `r3-candidate.js` (= seat iteration v7, staged
`cand-r3v7.mjs`, sha256
`c7907cca3dbb10166aa6423b35090c59cd346183f6c241663a199191c3ada880`).
Seat-authored by the MiniMax Code seat on the Thor
(`arena-seats:mcode`). Nothing uploaded, nothing committed —
the coordinator integrates.

## Result against the acceptance criteria

| criterion | r2 | r3 candidate | verdict |
|---|---|---|---|
| 1. cell brawler:city:0:31 fault-free (0 exc, 0 timeouts, both sides) | L elim t401, 398v438 (−40) | **W elim t301, 398v264 (+134)**, survivors mbt 40hp + mbt 130hp, capture 23v0 | PASS |
| 2. held-out city/s0 21004..35004 | 14-1 (31004 L; 30004 +2) | **15-0** (combat diffs +61..+226) | PASS |
| 3. field battery (910000, 180 games) | 180-0 (100%) | **180-0 (100%)**, no cell below 100% | PASS |
| 4. clean rerun | — | 0 code exceptions; draft legal 48/48 swept combos; timing 30/30 clean games | PASS |
| 5. fresh guard 36004..50004 | 15-0 | **15-0** | PASS |

Fresh-seed robustness beyond the criteria (900-game aggregate:
field910 + field920 + field930 + qwen-local15 + held-out +
fresh, all coordinator-measured on the real sim, fault-free
retries):

| candidate | total | losses |
|---|---|---|
| r2 | 897-3 | seed31004, qwen 3006, coder-siege 2450448 |
| r3 v3 | 895-5 | 2115769, 2242473, 2292068, 14006-s0, 2450448 |
| r3 v5 | 893-7 | 1670224, 2242473, 2117850, 2450448, 12006×2, 15006 |
| r3 v6 | 895-5 | 1173408 (brawler), 2450448, 12006×2, 15006 |
| **r3 candidate (v7)** | **896-4** | 2115769, 2242473, 2292068, 2450448 |

The candidate's four remaining losses: three qwen-flanker
field seeds (nature/s1 2115769, bridge/s1 2242473, bridge/s0
2292068 — standoff/focus knife-edges, see below) and the
pre-round-3 coder-siege nature/s0 seed2450448 that r2 also
loses (0 damage dealt, eliminated at capture 933). Qwen local
seeds 1-15: candidate 90-0 (r2 89-1). Brawler matchup: zero
losses in every battery run this round.

## Diagnosis of seed31004 (coordinator tick trace, seat-verified)

r2 loses a pure DPS race by one MBT shot: brawler mbt#5
survives at 2 hp. Death order (fault-free): bastion aa t134,
engineer t167, brawler mbt#6 t227, bastion mbt#1 t241, brawler
aa t256, scout t316, bastion mbt#2 t401. Four mechanisms,
probe-verified before briefing:

1. **Engineer blocks its own MBT's lane.** From ~t120 the
   engineer stands on tile (21,14), cutting mbt#2's
   column-21 Bresenham line to mbt#6 for 81 ticks. Focus
   splits three ways; mbt#6 (39 hp at t160) dies only at
   t227 instead of ~t150.
2. **Brawler executes the light units first.** aa takes 90
   damage and dies t134 having fired 3 shots; engineer takes
   78, dies t167, 4 shots. AA range 7 buys nothing 1.2–2
   tiles from enemy MBTs. Zero brawler damage lands on
   bastion MBTs before t174.
3. **48 MBT damage wasted on the scout** (mbt#2 shots t156,
   t296, t316). The scout never fires all game; the t316 shot
   is the endgame margin (mbt#2's fifth hit on mbt#5 would
   land t416, mbt#5's fifth lands t401). Scoring defect: at
   t156 the scout scores 28.6 vs mbt#5's 17.3 on cheap-kill
   terms.
4. **Mine wasted.** marchGate drops it at (18,13) t109,
   behind the fight; engineer dies t167 before the 100-tick
   mine cooldown elapses. Entry-tile mines are unreachable
   (brawler crosses x=22 at ~t100–113, engineer arrives
   ~t140).

Coordinator probes (diagnostic r2 edits, real sim): P1
engineer holds west slot → cell31 W +129, field 180-0. P2
scout deprioritized → W +8. P3 aa one tile west → W +3. P4
P1+P2 → W +51. P5 roster 3×mbt → cell31 W +152 but field
175-5 (coder-lancer nature/s0 and bridge/s0 at 33.3%) —
roster route closed with evidence.

## Seat iterations

- **v1** — observed-damage targeting (`0.8 × threat[enemy]`
  from actual hit events; cheap-kill weight 30→22);
  lane-safe soft units (`laneRisk()`/`tileSafe()` rebuild the
  sim's Bresenham lanes; miner holds a lane-safe tile);
  mines only on ground an enemy actually stood on. Cell31
  +149 fault-free, held-out/fresh 15-0, field 179-1. The one
  field loss (qwen bridge/s1 1662305): lone qwen aa holds
  7.0-tile standoff vs mbt range 6 and chips the last MBT
  to death (aa speed 3.4 > mbt 3.2, chase cannot close).
- **v2** — standoff rule: a gun being hit by an enemy it
  cannot shoot closes the gap (from inside the zone when
  possible); `captureWinnable()` gates it. Field restored
  180-0; cell31 +149 unchanged. Fresh-seed probes found two
  r3-introduced losses: brawler bridge/s0 1331788 (mbt#2
  separates west across the bridge and dies alone) and qwen
  nature/s1 14006 (0 mines laid — walked-ground rule never
  fires before engineer death).
- **v3** — seat traced 1331788 to the sim's movement ladder:
  a step landing within 0.55 tiles of another body is
  refused at every angle and the sim steps the unit
  backwards (π offset), so asking for an enemy-occupied tile
  walks a gun out of the zone. `stepClear()`/`nextStep()`
  pick steps the sim can actually take; `cohesionGoal()`
  leashes guns to the anchor; miner walks to freshest
  enemy-walked ground and mines there. Both target seeds
  recovered (1331788 +99, 14006 hill-lock +39); cell31 +134;
  field 180-0. New fresh-seed losses: qwen 2115769
  (`captureWinnable` max-life formula misjudges integrated
  capture — dies at capture 854), 2242473 (focus split),
  14006-s0, 2292068.
- **v4** — integrated capture race + focus concentration +
  generalized standoff. **Rejected**: field920 297-3 with
  new brawler losses (1173408, 1300112), qwen local15 86-4,
  14006-s1 regressed (kill-order flip), 2242473 anchor dies
  first t227. Aggregate 893-ish; focus concentration as
  implemented backfires.
- **v5** — v3 + integrated capture fix + narrow focus rule
  (loose detection, +80, fire-only), chosen by seat A/B over
  five variants. Wins 2115769/2292068/14006-s0, loses
  1670224/2117850/12006×2/15006. Aggregate 893-7 — trades
  3 wins for 5 losses vs qwen.
- **v6** — gate search: killable-attacker gate (≤2 volleys,
  derived from rules armour classes) never fires (v6a ≡
  focus-off); hp-threshold gate (≤50%) wins
  2115769/2292068/2242473 but loses brawler 1173408 and
  qwen 12006×2/15006. Union gate = hp gate behaviour.
  Aggregate 895-5.
- **v7 (shipped)** — kind-gated probe (bonus only vs
  non-mbt top attacker) trades again (recovers 1173408,
  gives back two qwen wins where the top attacker was an
  MBT). Per the iteration-7 rule the seat shipped the
  aggregate leader: v6a's code (v3 + integrated capture
  fix; killable gate present but inert) under an honest
  iteration-7 header. Aggregate **896-4**, the best of the
  round: field910 180-0, field920 298-2, field930 298-2,
  qwen local15 90-0, held-out/fresh 15-0, cell31 +134.

## Scaffolding disclosure

- Coordinator authored: the seed31004 tick trace, probes
  P1–P5, all battery runners (`clean-cell.mjs`,
  `seedlist-clean.mjs`, `field-clean.mjs`, `trace.mjs`,
  `draft-sweep.mjs`), briefs/feedback files, and every
  official measurement. The seat authored all candidate
  code (v1–v7 and variants) in its Thor sandbox; its ported
  sim was fidelity-audited against coordinator traces
  (identical event logs/snapshots on 14006-s1 v4).
- Coordinator edits to seat code: mechanical reassembly
  only — chunk order, 4-space pane-indent strip, and
  pane-rendering artifact strips, each verified
  token-identical against the seat's staged file:
  v2 (23 chunks, 6,395 tokens, 5 comment diffs from pane
  rendering), v3 (26 chunks; 707 artifact comment-prefix
  strips on code lines, 112 pane-extra lines dropped, 1
  blank inserted; 177 comment-only line diffs remain),
  v4 (30 chunks; chunk text differs from staged at 2 lines,
  `obs.hill` vs `this.hill`, behaviorally identical on
  probes — `r3-v4.js` is the staged measured artifact),
  v6 (30 chunks, 8,296 tokens), v7 (30 chunks, 8,280
  tokens, code token-identical to v6a). v1: chunk
  reassembly record lost in a VM restart (below);
  pre-restart verification had the reassembled v1
  token-identical to staged `cand-r3v1.mjs` (sha256
  232fc1d8…); `r3-v1.js` is the staged file. v5: chunk
  print scrolled out of pane history before capture;
  `r3-v5.js` is the staged file (sha256 98def3f0…).
- VM restart mid-task (2026-12-19 ~21:09 AKST) wiped /tmp:
  original work clone, battery JSONs, traces and the v1
  reassembly file were lost. Work was rebuilt durably under
  `~/workspace/thor-arena-r3-mcode/` (repo clone from Thor
  bundle @cafddcb, field snapshot rebuilt from Thor
  sources); every key number was regenerated and reproduced
  exactly (r2 cell31 loss 398v438 included).
- Acceptance criterion 1 was tightened mid-round by the
  coordinator: fault-free means 0 exceptions AND 0 timeouts
  on both sides (under VM load, brawler 60 ms tick timeouts
  flipped the r2 loss to a win; soft timeouts >50 ms keep
  orders and do not change outcomes — all clean runs above
  are 0/0).

## Remaining deficits (perfect minus fuck-ups)

- **Three qwen-flanker field seeds still lost** (2115769,
  2242473, 2292068). Every focus-rule variant that wins
  them trades away brawler or other qwen wins; seven
  iterations did not find a gate that holds all of them.
  The qwen nature/bridge matchup is a knife-edge for every
  variant measured (r2 wins 2242473 with damage diff −6).
- **coder-siege nature/s0 2450448** (shared with r2):
  artillery standoff beyond sight on nature — bastion deals
  0 damage, eliminated at capture 933/1000. Untouched this
  round; a shell-dodge/spread rule is the named candidate
  fix for a future round.
- **Held-out margins thinner than v1/v2's peak**: cell31
  +134 (v1/v2 +149; cohesion rule costs 15 damage of
  margin), held-out combat minimum +61. Still ≥3 MBT shots
  of margin, but the direction is worth watching.
- **Seat sandbox fidelity**: two coordinator/seat
  divergences this round (2242473 v4a W in sandbox vs L on
  real sim; 1173408 measured under the wrong family by a
  seat child). Sandbox numbers were never trusted without
  coordinator re-measurement.
- Thor booking (agent-inbox f387f00, check-by 2026-12-20
  06:10 UTC) was overrun in wall-clock terms by the seat
  work; no Casey interactive use was observed on the pane.

## Coordinator verification (2026-12-20)

Independent reruns: **cell brawler:city:0:31 — W, damage 398v264 (+134), to0 ex0 fault-free** (r2 lost this cell 398v438; the win needs no opponent faults). Field battery seeds 3 / seed-base 910000: **180-0** (one load exception, win unaffected; seat clean reruns ex0). Held-out seeds 5 / seed-base 920000: **298-2 (99.3%)**, matching the seat's field920 count; the two losses are qwen-flanker seeds, part of the named knife-edge deficit (three qwen seeds lost across the 900-game aggregate; every focus variant that wins them trades brawler or other qwen wins). coder-siege nature/s0 seed2450448 (artillery standoff beyond sight, 0 damage dealt) remains lost, shared with r2 — named future fix: shell-dodge/spread rule. Raw JSONs: `r3-coord-cell31.json`, `r3-coord-field.json`, `r3-coord-heldout.json`. Verdict: accepted for round 3 — the seed31004 cell is closed fault-free with no field regression.
