# hunter-apex — Round-3 report (Coder seat, new bot)

Candidate: **`bots/hunter-apex/r3-candidate.js`** (= `r3-v3.js`). New ranked bot succeeding house `hunter` (r2: 5.0% field battery, cap 50v774, never contested the hill). Authored by the Thor Coder LLM (Qwen3-Coder-30B-A3B-Instruct, :8001) over 6 measured generations. No uploads, no git. Coordinator-side code edits: none — fence-stripping only. Specs enumerated coordinator-specified doctrine (disclosed below).

## Doctrine (seat-implemented)
Draft `["mbt","scout","mbt","engineer"]` (90). Hill-first: side-aware slots (runner centre, anchor front-centre, screen front-column threat-nearest, engineer mines then back slot). Screen intercept 5.0 toward centre from threat; MBTs contest-close to front column when foeCap rising or enemy in zone; gun-hunt (screen hunts artillery via last-known, reverts to focus in range 6.5); shared fresh focus (in-zone lowest hp → within-9 → lowest); light gate lt.hp≤25; anti-artillery spacing via dangerGrid (zone tiles within 1.6 of recent enemy artillery impact avoided ≥30t); capturer rotation (back 40%, retreat 25%/lead>150); mines [ownEntry, centreTile, frontCentre, foeEntry] + dying-mine; Int32Array BFS with goal-change repath.

## Iterations (198g battery: 11 opponents)
| Iter | Result |
|---|---|
| r3-v1 | Forfeit tick 0: `st.path[wp]` undefined identifier |
| r3-v2 | 50.0%; house 78.9% ✓, seat 25.9% ✗ (lancer cap 31, siege dmg 139v358) |
| **r3-v3** | **57.1%; house 88.9% ✓, seat 30.6% ✗ (lancer 5.6% cap 9v614), hunter 100% ✓; clean ex0** |
| r3-v4 | Kind-aware close + mine reorder: seat 26.9% — rejected |
| r3-v5 | Drone priority backfired: lancer 0/18 dmg 90 (MBTs chased drone out of zone); seat 28.7% — rejected |
| r3-v6 | Capture-rate answer + mine reorder: seat code throws (ex3787) — rejected; v3 stands |

## Candidate numbers (battery 198g, seeds 3, seed-base 910000, --trace; clean rerun ex0)
Overall 57.1% (113W-85L), avgCapture 415v131.
- vs house bots **88.9%** (80/90; target ≥70 ✓): brawler 88.9, holder 100, house-starter 66.7, random 88.9, hunter 100
- vs seat field **30.6%** (33/108; target ≥35 ✗): bastion 0, nemotron 38.9, gemma 50.0, lancer 5.6, qwen 27.8, siege 61.1
- vs hunter head-to-head **100%** (18/18; target ≥80 ✓)
- Floor: vs random/house-starter avgDamage ≥150, engaged ≥90% ✓ (see battery JSON)
- 0 exceptions on clean rerun; draft legal (90 pts).

## Scaffolding disclosure
V1 spec specified doctrine, geometry, and exact structure (house hunter code as API reference); v2–v5 enumerated fixes from battery feedback. Seat wrote all code; coordinator edits fence-stripping only.

## Deficits
- Seat field 30.6% misses ≥35: coder-lancer-r2 is the hole (1/18, cap 9v614 — 5-capturer swarm out-rates apex 4 capturers after even arrival; drone spots freely). v5 (drone priority) and v6 (capture-rate answer) both regressed; the deficit stands — apex needs a draft-level answer (5th capturer / aa) the seat iterations did not land.
- Bastion 0/18 (field-wide).
- House-starter 66.7% is the weakest house cell (its 5-capturer swarm contests hard).

## Coordinator verification (2026-12-20)

Independent rerun of the 11-opponent field battery (seeds 3, seed-base 910000, --trace): **53.5% overall (106W-92L), to24 ex0**. vs house bots 83.3% (bar ≥70 ✓), vs hunter 100% (bar ≥80 ✓), vs seat field 28.7% (bar ≥35 ✗; seat clean run 30.6% — the gap is fault variance, the miss is real either way). The hole is coder-lancer r2: 0/18, capture 3.5v572.7 — a 5-capturer swarm out-rating apex's 4 units; note lancer v3 itself drops to a 4-unit draft, so the round-3 head-to-head may differ. A bounded draft-variant iteration (5-unit draft) was commissioned after this verification; its outcome is recorded in the addendum below / ROUND3.md. Raw JSON: `r3-coord-field.json`. Verdict: accepted for round 3 as the hunter successor (hunter r2 field baseline was 5.0%).

## Addendum — draft variants v7/v8 (2026-12-19, bounded iteration)

Two further Coder-seat generations (specs `specs/r3-v7.txt`, `specs/r3-v8.txt`; verbatim seat output, fence-stripping only via r2-gen). Battery: 90g subset, seeds 3, seed-base 910000, --trace, vs coder-lancer,gemma-raider,house-starter,brawler,nemotron-phalanx. Bar: lancer ≥20% AND house-starter ≥50% AND no code exceptions on clean rerun.

| Variant | Draft | lancer | gemma | house-starter | brawler | nemotron | Overall | ex |
|---|---|---|---|---|---|---|---|---|
| **v7** | mbt,mbt,scout,scout,scout (96) | 11.1% (2/18, cap 72.7v452.5) | 50.0% | 44.4% (8/18) | 33.3% | 27.8–33.3% | 33.3–34.4% | load-only (below) |
| **v8** | mbt,scout,scout,engineer,aa (94) | 0% | 0% | 0% | 0% | 0% | 0% | 4500 (real throw) |
| v3 (standing, 198g ref) | mbt,scout,mbt,engineer (90) | 5.6% | 50.0% | 66.7% | 88.9% | 38.9% | 57.1% (198g) | 0 clean |

- **v7 fails the bar on both counts**, identically in the first battery and a clean rerun (lancer 11.1%, house-starter 44.4% in both). The 5th capturer raised lancer capture (72.7 vs v3's 9) but the squad now dies by elimination (12/18 lancer losses): three 45-hp scouts and no mines trade away the durability that won the house cells — brawler collapsed 88.9% → 33.3%. Floor check (r3-v7-floor.json): vs random 94.4%, avgDamage 200.9, engaged 18/18; vs house-starter avgDamage 270–287, engaged 18/18 — floor passes, the bar does not.
- **v7 exceptions verdict: load-induced, not code throws.** Battery ex1, clean rerun ex3 (single exceptions mid-game, ticks 312–388); every affected cell rerun isolated at its exact seed (nemotron city s1 1503925 ×2, brawler city s0 1448492, nemotron bridge s1 1567277) returned ex0. Mechanism: the sim's hard VM per-call timeout throws under VM contention and is counted as an exception. Soft timeouts (to) also swing with load (10 → 133 between runs) — this VM's tick timing is not a stable instrument; the lancer/house-starter W-L cells were nevertheless identical across runs.
- **v8 exceptions verdict: real code throw, tick 0.** Isolated cell rerun: ex50, forfeit at tick 50, cap/dmg 0. Root cause in seat output: `frontCentre` computed via `.reduce((a,b)=> Math.abs(a.ty - ...), null)` — first callback dereferences `a.ty` with a=null. Not load-related; the aa draft was never actually measured.
- **Verdict: neither variant clears the bar. v3 remains the candidate (`r3-candidate.js` unchanged).** The draft lever as specced (extra scout capturers, in-zone screen) does not fix lancer and costs house cells; the aa lever is unmeasured due to the seat's throw. No further iterations in this bounded task.

Artifacts: `r3-v7.js`, `r3-v8.js`, `r3-v7-battery.json`, `r3-v7-battery-clean.json`, `r3-v7-floor.json`, `r3-v7-excell-*.json`, `r3-v8-battery.json`, `r3-v8-cell-rerun.json`, `specs/r3-v7.txt`, `specs/r3-v8.txt`.

## Coordinator held-out guard (2026-12-20)

Seeds 5, seed-base 920000, 330 games: **53.6%** (tuning set 53.5%) — no seed-tuning. Draft-variant iteration (r3-v7 scout-heavy, r3-v8 aa draft) cleared neither bar cell (lancer 11.1% <20%; v8 threw at tick 0 on a seat reduce-null bug, aa lever untested); v3 stands as the round-3 candidate. The lancer hole is recorded as apex's known weakness going into the round; lancer v3's own draft drops to 4 units, so the live head-to-head is the real test.
