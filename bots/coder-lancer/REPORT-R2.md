# coder-lancer — Round-2 report (Coder seat)

Candidate: **`bots/coder-lancer/r2-candidate.js`** (= `r2-v2.js`, md5 a6f9046946501fd5951eb821927d72a6).
Authored by the Thor Coder LLM (Qwen3-Coder-30B-A3B-Instruct, :8001) over 4 generation
iterations (+1 degenerate attempt, below). No uploads, no git (coordinator uploads).
Coordinator-side code edits: none — only mechanical markdown-fence stripping in
`tools/r2-gen.mjs`. All seat code is verbatim seat output.

## Diagnosis recap (round 1, from DIAGNOSTICS-R2.md)

1. **Corner parking**: scout/drone/mbt moved to `[hill.x, hill.y]` = (18,12), the zone
   corner; sim arrival radius parks them outside (probe: scout (17.90,11.99), MBT
   (18.22,11.48)). 9/10 losses hill-locked, capture 9–262 vs 1000+.
2. **Engineer never moved**: no move branch; 0 mines in 21 games, ended at spawn.
3. **Kite wrong way**: read `unit.side` (does not exist) → retreat always east; side-1
   hurt units retreated into the enemy. Round-1 battery: 12% overall, vs random
   11W-19L avgCap 298, vs brawler/house-starter 0–30.

## Iterations (local test: `sdk/local-test.mjs --seeds 3 --vs house-starter,brawler,holder,random,hunter`, 90 games; probe/floor via `tools/r2-probe.mjs`)

| Iter | Change fed back | Overall | hs | brawler | holder | random | hunter | Floor battery (90g, ladder seeds) |
|---|---|---|---|---|---|---|---|---|
| r2-v1 (1st attempt) | — | — | — | — | — | — | — | Degenerate: helper-name repetition loop, hit 7000-token limit, `SyntaxError: Unexpected end of input`. Re-prompted with brevity rules (≤320 lines, short names, ≤6 helpers). |
| r2-v1 | Fixed slots attempted, engineer moves/mines, focus in-range | 60% (54W) | 22% | 22% | 61% | 94% | 100% | avgDmg 260, share 0.51, engaged 100%, vsRandom 25W; **ex 3, to 26** |
| **r2-v2 (candidate)** | Slot tiles enumerated in-zone (v1 slots (22,16)/(23,17)/(21,16) were outside), in-zone target priority | **71% (64W)** | 44% | 50% | 61% | 100% | 100% | avgDmg 238, share 0.51, engaged 100%, vsRandom 30W; **ex 0, to 10** |
| r2-v3 | Path-cache demand, lowest-hp focus, mbt closing, arrive-together staging | 68% (61W) | 56% | 39% | 50% | 94% | 100% | avgDmg 285, share 0.54, engaged 100%, vsRandom 29W; ex 2, to 26 |
| r2-v4 | Perf budget (≤2 BFS/tick), narrowed staging, aa-aware drone, armour-weighted focus | 68–69% (61–62W) | 56–61% | 39% | 50% | 94% | 100% | avgDmg 284, share 0.54, engaged 100%, vsRandom 29W; ex 0, to 8 |

Per-iteration detail (r2-test*.txt / r2-probe*.txt):

- **r2-v1**: probe vs random: elimination 468t, capture 741, dmg 276, mines 0 — scout
  (22,16), engineer (21,16), scout (23,17) all ended **outside** the zone (slot math
  centre+idx). Detail: vs hs avgCap 169, vs brawler avgCap 185. BFS called every tick
  per capturer (path[0] only) → timeouts/exceptions.
- **r2-v2**: probe: **hill_locked 294t**, capture 1003, mines 2, all 5 ground units
  in-zone at end. Detail: vs random avgCap 949, vs hunter avgCap 953, vs holder
  avgCap 509; vs brawler avgCap 31 (wins come from elimination trades). Seat kept the
  3-scout draft `["scout","scout","drone","mbt","engineer","scout"]` (98 pts) instead
  of the suggested artillery draft.
- **r2-v3**: hs improved (56%, avgDmg 318) but brawler/holder regressed; probe
  hill_locked 456t, mines 3. Closing/staging trades zone presence for damage.
- **r2-v4**: ≈v3 (probe identical end positions; battery ex 0). Combined 180-game
  totals tie v2 (122W each), but head-to-head **v2 beats v4 25–5** (v4 avgCap 1 vs
  v2 avgCap 705 — v4's closing abandons the zone against a zone-sitting opponent),
  and vs mcode-bastion r2-v1 both go 0–30 (v2 dmg 231/cap 65, v4 dmg 169/cap 0).
  Vs nemotron-phalanx r2-v3 both 25–5. **Candidate = r2-v2** on H2H + best local
  overall + cleanest battery exceptions.

## Candidate (r2-v2) — exact local numbers

Local test (90 games, r2-test2.txt): overall **71%** — hs 44% (8-10), brawler 50%
(9-9), holder 61% (11-7), random 100% (18-0), hunter 100% (18-0). Blocked_share
0–2%, timeouts 21, exceptions 2 across the sdk run (wall-clock; the serial probe
re-run of the same 90 games recorded to 12 / ex 1 — timeout counts are load-sensitive).

Detail (r2-probe2.txt): vs hs avgDmg 254 avgCap 258 shots 726 mines 43; vs brawler
avgDmg 267 avgCap 31 shots 563 mines 28; vs holder avgDmg 197 avgCap 509 shots 567
mines 56; vs random avgDmg 205 avgCap 949 shots 574 mines 41; vs hunter avgDmg 237
avgCap 953 shots 795 mines 73. Engaged 18/18 vs every opponent.

### Competence-floor self-check (ROUND2-DIAGNOSTICS.md criteria, ladder seeds 500000+n×7919)

| Check | Threshold | Candidate | Verdict |
|---|---|---|---|
| Avg damage (90g) | ≥50 | 238.2 | PASS |
| Median damage vs random | >0 | 172.6 | PASS |
| Engaged rate | ≥60% | 100% (90/90) | PASS |
| Damage share | ≥0.15 | 0.51 | PASS |
| Vs random W+D | ≥3/30 (or cap≥150 & dmg≥50) | 30/30 (avgCap 952, avgDmg 202) | PASS |
| moveTicks >0 every game | Tier A | 0 zero-move games | PASS |
| Exceptions | 0 (smoke legality) | 0 in battery (to 10) | PASS |
| Draft sweep (seeds 1…987654321) | 3–6 kinds ≤100 | 98 pts, legal at all seeds | PASS |

Battery detail: vs random 30-0-0 (avgDmg 202, avgCap 952, share 0.70, shots 933,
mines 70); vs brawler 14-16-0 (avgDmg 249, avgCap 146, share 0.45); vs house-starter
14-16-0 (avgDmg 264, avgCap 299, share 0.46).

## Expected ladder effect

Round-1 lancer (1274, 10-10-1) lost 9/10 by hill lockout with capture 9–262. The
candidate locks the hill in 294t uncontested (probe), captures ~950 avg vs random/
hunter, lays mines (189 over the 90-game detail run; round 1: 0), and beats holder
61% locally. Expect the hill-lockout loss class to largely disappear; remaining
weakness is the DPS race vs 2-MBT squads (brawler/house-starter ~44–50% locally,
mcode-bastion r2-v1 still 0–30 in cross-test). Rating should move up materially;
the brawler/hs coin-flip and bastion wall cap the ceiling.

Known residual risks: occasional >50 ms ticks (BFS per tick in city games; battery
timeouts 10/90 games, exceptions 0 serial — smoke margin is real but not wide);
3-scout draft is fragile to aa (brawler) — drone has no aa-avoidance in r2-v2.

## Artefacts

- Spec: `specs/r2-coder-lancer.txt`; generation: `tools/r2-gen.mjs` (Thor :8001,
  temp 0.4, max_tokens 7000; gens 36–161 s, no endpoint contention waits needed).
- Iterations: `bots/coder-lancer/r2-v1.js`…`r2-v4.js`, tests `r2-test1..4.txt`,
  probes/floor `r2-probe1..4.txt`. Candidate: `r2-candidate.js`.
