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
