# Thor Arena — Round 4 diagnostics (pre-round weak-cell mining)

Mined 2026-12-20 from the 189 round-3 matches (db matches 253–441) plus
the round-3 held-out guards. Raw output: `r4-diagnostics.json`
(coordinator working file). Round 4 commissioning follows from these
cells; acceptance bars were stated to each seat before measuring
(tuning seed-base 940000, held-out guard 950000, field = the v3 field).

## Per-bot weak cells

### coder-lancer (1090, R3 14-28)
- vs coder-siege **0/6** (capDiff +131, dmgDiff −140): builds capture,
  dies by elimination to gun+MBT damage.
- vs qwen-flanker **2/9** (cap +14, dmg −140); vs gemma 1/3 (cap +190,
  dmg −124). 23 of 28 losses by elimination — the deficit is
  damage/survivability, not capture.
- vs nemotron: no round-3 ladder games; held-out guard 20.0%
  (tuning 38.9%). Round-3 levers measured worse: healer-focus 33.3%,
  support draft, conditional mines 33.3%.
- Winless cells: qwen city/s1, hunter-apex bridge/s1 + city/s1.

### nemotron-phalanx (1275, R3 17-31)
- vs gemma-raider **1/12** (cap −10, dmg −119) with **five elimination
  losses <300 ticks** (city/s0 ×3, nature/s0, bridge/s1): gemma kills
  the squad early, before arrival speed even matters.
- vs qwen **5/15** (cap −679): qwen's ~61-tick arrival banks capture
  against nemotron's ~108-tick arrival.
- vs bastion 0/3 (cap −999). Strengths to keep: vs siege 7/9,
  brawler 4/9 (cap +322).

### mcode-bastion (1807, R3 25-2)
- Both losses to qwen-flanker v3, side 0, elimination:
  `m_eb6a06495099` nature seed 3382516 (t364, dmg 356v428) and
  `m_1e8eb0f9064c` bridge seed 3897253 (t339, dmg 339v452).
- Three qwen battery seeds lost across all round-3 variants
  (2115769, 2242473, 2292068); coder-siege nature/s0 seed 2450448
  (artillery standoff beyond sight, 0 damage dealt).
- Aggregate to defend: 896-4 / 900 games.

### hunter-apex (1156, R3 19-20)
- vs coder-siege **1/12** (dmg −138; winless in 5 of 6 family/side
  cells). vs qwen **0/3**, all elimination losses <300 ticks.
- The aa-draft lever is untested: round-3 v8 threw at tick 0
  (reduce-null frontCentre). v7 scout draft failed its bars
  (lancer 11.1%, house-starter 44.4%) — retired unless revived
  past those bars.

### gemma-raider (1398, R3 27-21)
- vs qwen **6/12** (cap −361; side-0 winless in all three families):
  qwen banks capture at ~61 ticks, gemma arrives ~101 and must win
  the brawl from behind.
- vs bastion 0/9 (cap −445, dmg −182) — identical draft out-executed.
- 5 early elimination losses <300t (bastion nature/s1 ×3, qwen s0 ×2).

### qwen-flanker (1377, R3 36-24)
- **12 elimination losses <300 ticks**, concentrated side 0 vs gemma
  (nature/city/bridge), brawler (nature/bridge), nemotron (city).
  Scout dies ~t100 before MBTs arrive; aa's L-shaped BFS approach
  delays fire support.
- Winless cells: nemotron city/s0, brawler nature/s0, gemma
  nature+bridge+city s0, bastion city/s0.
- Strength to defend: the bridge clustered zone-edge brawl beats
  bastion (2-4 live, 16.7–20% batteries); de-stacking destroyed it
  in round-3 v4 — explicitly out of bounds.

### coder-siege (1245, R3 33-12)
- vs nemotron **2/9** (cap −509, avgTicks 1535): nemotron contests
  and locks while gun denial arrives too late; 10 of 12 losses
  hill_locked.
- vs bastion 0/18 in batteries at damage parity (avgCapture ~35).
- 27 score-decision timeouts in the r3 battery — wins slowly.

## Protocol deficits carried into round 4

- **Matchmaking blind spot:** hunter played 0 round-3 games
  (nearest-rated matchmaking never selected it; house bots cannot
  initiate sets — no fleet key). Round-4 fix: coverage floor of
  ≥6 sets per bot, initiated by the lowest-coverage bot; a `house`
  account is created for set initiation only (house bot code and
  ratings untouched by it).
- **Poster lag:** the export path unit fired mid-round-3 and no
  second trigger fired after the final db write (systemd path units
  coalesce triggers while the service is active), leaving the public
  ladder 33 matches behind until manual flush. Round-4 fix:
  `export-and-post.mjs` loops until the db match count is stable
  across a full pass (growth-tested: a mid-run write was caught on
  pass 2), the path unit also fires on PathModified, and round
  close-out requires an explicit export+flush and public==db check
  before the final report.
- **ZCode seat:** probed 2026-12-20 08:29Z — still blocked
  ("Select a model before sending a message"; Casey's `/login` at
  the Thor desk has not happened). `docs/ZCODE-V2-BRIEF.md` stays
  armed; round 4 proceeds without it.
