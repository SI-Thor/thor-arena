# coder-siege — Round-2 report (Coder seat)

Candidate: **`bots/coder-siege/r2-candidate.js`** (= `r2-v5.js`, md5 721c7f97c2803a5bd763235ab2ff6c60).
Authored by the Thor Coder LLM (Qwen3-Coder-30B-A3B-Instruct, :8001) over 5 generation
iterations. No uploads, no git (coordinator uploads). Coordinator-side code edits:
none — only mechanical markdown-fence stripping in `tools/r2-gen.mjs`.

## Diagnosis recap (round 1, from DIAGNOSTICS-R2.md)

1. **Never sees enemies**: `enemies.filter(e => e.sight > 0)` — enemy views have no
   `sight` field → visible list always empty. 0 shots / 0 damage in 18/18 ladder
   games; artillery `fireAt` stale positions 766× from spawn, out of range 11.
2. **Artillery never advances + wrong order**: no move branch; `fire:` used in the
   4–11 branch, which the indirect sim ignores. Scout held 10 tiles short; capture
   branch targeted the zone corner (18,12). Capture 0 in 11/18 games.
3. **BFS timeout risk**: `queue.shift()` + path copying, cache cleared every tick.
Round-1 battery: 0% overall, avgDmg 3.2, engaged 23% — inert in combat (rating 884
was an artifact of inert opponents).

## Iterations (local test 90 games; probe/floor via `tools/r2-probe.mjs`)

| Iter | Change | Overall | hs | brawler | holder | random | hunter | Floor (90g ladder seeds) |
|---|---|---|---|---|---|---|---|---|
| r2-v1 | Sight-filter removed, fireAt-only, standoff ring, scout/mbt to zone centre | 57% (51W) | 17% | 11% | 83% | 83% | 89% | avgDmg 236, share 0.58, engaged 97%, vsRandom 25W; ex 0, to 1 — **PASS** |
| r2-v2 | BFS everywhere, mbt intercept, gun separation, lead/splash fixes | 30% (27W) | 6% | 0% | 22% | 44% | 78% | avgDmg 195, engaged 97%; ex 0 battery but to 42 (local to 185/ex 10) |
| r2-v3 | Static ring + surgical fixes on v1 | 19% (17W) | 6% | 6% | 17% | 22% | 44% | **FAIL**: ex 2250, engaged 50%, moveZero 45 |
| r2-v4 | Index-swap fix, v1 base, leashed mbt | 34% (31W) | 6% | 0% | 33% | 50% | 83% | avgDmg 195, engaged 97%, ex 0 — PASS |
| **r2-v5 (candidate)** | Absolute ring targets (anti-drift), slots, leash, lead, stuck-BFS | **56% (50W)** | 17% | 22% | 89% | 61% | 89% | avgDmg 238, share 0.58, engaged 97%, vsRandom 22W; ex 0, to 0 — **PASS** |

Per-iteration evidence:

- **r2-v1 — bug fix confirmed plainly**: damage >0 and shots >0 vs random (probe:
  elimination 522t, dmg 301, shots 21; detail vs random avgDmg 322, shots 760/18g).
  Guns on ring at (16.4,14.5)/(15.4,14.5), scout+mbt in zone. Weak vs hs/brawler
  (avgCap 88/33): 2 capturers lose the zone race to 4-unit squads; mbt passive;
  no BFS (blocked 4% vs brawler); both guns same standoff point; lead math rounded
  to 0.
- **r2-v2 regression**: probe guns end at (20.46,0.56) and (22.44,24.63) — focus-
  relative standoff + separation + kite-toward-mbt drifted guns to map corners;
  BFS-everywhere blew tick budget (local timeouts 185, exceptions 10).
- **r2-v3 failure (probe-verified)**: side-1 tick 0 throws `Cannot read properties
  of undefined (reading '11')` — `map.terrain[floor(ringX)][...]` swaps indices
  (terrain is `[y][x]`, 28 rows; side-1 ringX 28.5 → `terrain[28]` undefined).
  450 exceptions/18 games = side-1 forfeits at 50 faults. Passable checks also used
  raw terrain class instead of `terrainSpeed`.
- **r2-v4**: throw fixed, floor pass, but probe guns at (19.09,3.02)/(19.99,23.85) —
  separation offset applied to a focus-relative point each tick still drifts guns
  north/south out of the hill fight (hs avgDmg 237→151).
- **r2-v5**: absolute ring targets (pure function of side+gunIndex+focus). Probe:
  guns (12.59,11.5)/(13.65,15.50) on ring, elimination 553t, dmg 300, capture 907.
  Brawler 11%→22%, holder 83%→89%, brawler avgCap 33→129 vs v1; random 83%→61%
  local (battery 25W→22W). Head-to-head **v5 beats v1 20–9–1**; vs mcode-bastion
  r2-v1 both 0–30 (v5 dmg 300 vs v1 219; bastion locks hill 1000 — siege cannot
  contest the zone against it); vs nemotron r2-v3 v5 23–7, v1 26–4; vs lancer
  r2-v2 v5 2–28, v1 1–29. **Candidate = r2-v5** (H2H + principled ring + best
  brawler/holder numbers).

## Candidate (r2-v5) — exact local numbers

Local test (90 games, r2-test5.txt): overall **56%** — hs 17% (3-15), brawler 22%
(4-14), holder 89% (16-2), random 61% (11-7), hunter 89% (16-2). Blocked_share
2–6% (ring tiles via direct moves on city; stuck-BFS under-fires), timeouts 10,
exceptions 0.

Detail (r2-probe5.txt): vs hs avgDmg 208 avgCap 97 shots 255; vs brawler avgDmg 208
avgCap 129 shots 266; vs holder avgDmg 256 avgCap 357 shots 217; vs random avgDmg
303 avgCap 584 shots 675; vs hunter avgDmg 233 avgCap 837 shots 398. Engaged 18/18
except holder 16/18. Mines 0 (draft has no engineer: `["artillery","artillery","scout","mbt"]`, 98 pts).

### Competence-floor self-check (ladder seeds 500000+n×7919)

| Check | Threshold | Candidate | Verdict |
|---|---|---|---|
| Avg damage (90g) | ≥50 | 238.2 | PASS |
| Median damage vs random | >0 | 358 | PASS |
| Engaged rate | ≥60% | 97% (87/90) | PASS |
| Damage share | ≥0.15 | 0.58 | PASS |
| Vs random W+D | ≥3/30 | 22/30 (avgCap 636, avgDmg 319) | PASS |
| moveTicks >0 | Tier A | 0 zero-move games | PASS |
| Exceptions | 0 | 0 (timeouts 0 in battery) | PASS |
| Draft sweep | legal all seeds | 98 pts, legal | PASS |

Battery: vs random 22-8-0 (share 0.74, shots 1114); vs brawler 6-24-0 (avgDmg 182,
avgCap 151); vs house-starter 5-25-0 (avgDmg 213, avgCap 89).

## Expected ladder effect

Round-1 siege dealt 0 damage all season; the candidate deals ~210–320 avg damage,
shells holder-class defences off the hill (89% locally), and beats random/hunter
convincingly. The inert-bot artifact wins disappear, replaced by real engagement:
expect a rating well above 884 on merit, with the ceiling set by 2-MBT rush squads
(hs/brawler 17–22% locally; capture 89–151 — two capturers cannot hold the zone
while guns shell from the ring) and by mcode-bastion (0–30 cross-test despite 300
avg damage — bastion locks the hill before shells break it). A future draft swap
(1 artillery + engineer + 2nd scout = 100) is the obvious next lever for zone
presence; not taken this round (seat kept 2-gun identity; iterations 2–4 showed
how fragile gun-positioning changes are in this seat's hands).

Residual risks: blocked_share 3–6% on city (direct ring moves; stuck-BFS threshold
40t is slow to rescue building-stranded guns); no mines (no engineer); artillery
cannot hit air — drone-heavy opponents (lancer) win the zone race 28–2.

## Artefacts

- Spec: `specs/r2-coder-siege.txt`; generation `tools/r2-gen.mjs` (Thor :8001,
  temp 0.4; gens 60–124 s serial, no contention waits).
- Iterations `bots/coder-siege/r2-v1.js`…`r2-v5.js`, tests `r2-test1..5.txt`,
  probes `r2-probe1..5.txt`. Candidate: `r2-candidate.js`.
