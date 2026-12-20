# coder-lancer — Round-4 report (Coder seat)

Candidate: **`~/arena-r4/candidates/coder-lancer.js`** (= `r4-v7.js` in this directory, md5 `cdb3323925c4618b6d7135513d588a6a`, byte-identical copy verified). Authored by the Thor Coder LLM (Qwen3-Coder-30B-A3B-Instruct, :8001) over 8 measured generations. No uploads, no git (coordinator integrates). Coordinator-side code edits: none — markdown-fence stripping in `tools/r2-gen.mjs` only. All candidate code is verbatim seat output; specs enumerated coordinator-specified edits, including exact helper code blocks in v4/v6 specs (disclosed per iteration below).

## Diagnosis (round-3 live + r4 tuning baseline, seeds 940000)
R3 lancer (mbt/mbt/scout/engineer, 90 pts) measured 50.0% tuning (99-99) and 45.8% held-out (151-179) vs the r3 field. Damage/survivability deficit, not capture: vs qwen 0/18 tuning (capture 0.2v257.8, damage 213v393, first death ~tick 95 — qwen aa range 7 free-fires while scout/engineer range 4 cannot reply); vs gemma 1/18 (damage 224v387); vs siege 2/18 (artillery splash vs clustered zone slots; MBTs never close on the gun — closing rule required rectDist<=2); vs nemotron 8/18 tuning but 36.7% held-out. Engineer is the weak slot: mineCooldown 100, ~1 mine/game, 0.25 DPS. Held-out baseline cells: nemotron 36.7%, siege 6.7%, qwen 10.0%.

## Seat changes (final candidate, cumulative)
- Draft `["mbt","scout","mbt","aa"]` (94): engineer replaced by aa (80hp, range 7); scout in spawn slot 2 (y=12.9) restores tick-~64 zone arrival (slot 3 cost ~30 ticks).
- Roles: anchor/screen MBTs on own-half zone tiles (anchor prefers top row, screen bottom row, tie-break max min-distance to enemies — off gemma mined front column); gunner aa on rear own-column tile with kite (enemy within 5.0 → retreat 4 tiles toward spawn, holding 6.5-7.0 band); runner scout rushes centreTile, then safest zone tile, with retreat-out at hp<50% when capIn>=3.
- Screen intercept only vs shooter threats (mbt/aa/artillery); MBT anti-outranger closing vs aa/artillery (dist<=10.5, goal rectDist<=3.0 from hill); MBT role swap when anchor <45% hp and screen healthier by >40; endgame push to front column when only <=2 visible enemy MBTs remain (tick>=350).
- Shared threat-weighted focus (score = hp - bonus; mbt 25, aa 30, artillery 35, scout 10, support 15) with per-unit fire fallback (first in-range, lane-clear candidate instead of holding fire).
- Rotation: aa back-tile at hp<55% (capIn>=2); MBT back-tile <40% (capIn>=2), retreat-out <25% (capIn>=3, lead>150); last capturer never retreats.
- Perf: BFS buffer reuse + static geometry cache (hill/map static) after vm 60ms tick-timeout faults under load (see Deficits).

## Iterations (tuning 198g seeds 940000 unless noted; held-out 330g seeds 950000)
| Iter | Result |
|---|---|
| r4-v1 | aa draft + kite + anti-outranger + focus + rotation. REJECTED: 5,231 exceptions (ReferenceError: inZone scope bug at screen condition; 50-fault forfeits). Siege signal 44.4% despite faults. |
| r4-v2 | Fix-only (inZone at tick scope): 55.6% ex0. Siege 38.9, qwen 27.8, gemma 0/18. Scout safest-tile thrash delayed arrival to tick 91. |
| r4-v3 | Scout-rush + fire fallback + own-half: REJECTED, 0% — throws every tick (d2(t, threat) with threat null in own-half reduce; scout logic inverted). |
| r4-v4 | Rebuilt from v2 with exact helper code (ownHalfGoal, pickShot): 70.7% tuning, 66.4% held-out (nemotron 50, siege 66.7, qwen 26.7). Arrival still tick ~92 (scout spawn slot 3). |
| r4-v5 | Draft order mbt/scout/mbt/aa + BFS buffers + geo cache + anti-outranger cap + role swap: 71.2% tuning, 70.3% held-out (nemotron 56.7, siege 66.7, qwen 30.0 — qwen bar missed). |
| r4-v6 | Artillery draft (mbt/scout/mbt/artillery, ring 8.5, splash-centroid fire): 63.1% tuning — REJECTED (3 capturers collapse zone presence; oppCapture 351 avg; qwen 22.2). Siege 88.9. Held-out not run (rejected on tuning). Note: a duplicate queued generation later overwrote r4-v6.js on disk; r4-v6-tuning.json corresponds to the first v6 output. |
| **r4-v7** | **aa kite 5.0/4-tile + scout retreat-out + endgame push + focus bonuses: 68.2% tuning ex0; held-out 67.9% (qwen 36.7, nemotron 40.0, siege 53.3). All bars met; ships.** |
| r4-v8 | Push gate (tick>=500, lead>150) + scout contest priority when behind: 69.7% tuning ex0, 67.9% held-out ex0 — but qwen held-out fell to 23.3% (bar missed); siege recovered to 70.0. REJECTED as candidate; v7 stands (all bars met). |

## Candidate numbers vs bars (fault-free acceptance runs)
Bar 1 — tuning >= baseline+5 (55.0%): **68.2%** (135-63; baseline 50.0) ✓
Bar 2 — held-out cells: nemotron **40.0%** (12/30; bar >=40) ✓ · siege **53.3%** (16/30; bar >=35) ✓ · qwen **36.7%** (11/30; bar >=35) ✓
Bar 3 — fault-free: tuning ex0/to0 (candidate-path verify run identical). Held-out: first run ex2; same-schedule rerun ex0/to0 with identical W/L in every game (acceptance numbers from that rerun: 67.9%, 224-106). Two further candidate-path held-out runs showed ex2 in different cells with identical results; isolated reruns of all six faulted cells (exact battery seeds, 3 reps each) were ex0/to0 with identical diagnostics every rep. Faults are vm 60ms wall-clock tick timeouts under parallel host load, not code throws (no stack ever captured; ~0.25ms/tick average cost; see Deficits).
- Tuning per-opponent: bastion 16.7, gemma 22.2, qwen 33.3, brawler 83.3, nemotron 50.0, siege 55.6, apex 100, house-starter 88.9, holder 100, random 100, hunter 100.
- Held-out per-opponent: bastion 0, gemma 50.0, qwen 36.7, brawler 80.0, nemotron 40.0, siege 53.3, apex 96.7, house-starter 90.0, holder 100, random 100, hunter 100.
- Baseline held-out for reference: 45.8% overall; nemotron 36.7, siege 6.7, qwen 10.0.

## Scaffolding disclosure
Specs enumerated coordinator-specified design throughout (draft, roles, slot geometry, kite/closing/rotation rules, focus bonuses). v4 and v6 specs contained exact helper code blocks (ownHalfGoal/pickShot; gunRingTile/gunFire) for the seat to insert verbatim after v1/v3 scope/null failures; v2 spec contained the exact inZone line. Battery feedback (per-opponent W/L, capture/damage, firstZone/firstDeath, exceptions with stack traces) fed each next spec. Coordinator edits to seat output: fence-stripping only (tools/r2-gen.mjs). No hand-edits to any candidate file.

## Deficits
- Bastion 0/30 held-out (field-wide wall; tuning 3/18). Qwen bridge/s1 0/5 and nature/s1 1/5 held-out remain the weakest named cells; qwen bar met by one win (11/30 vs 10.5 needed).
- Nemotron held-out exactly at bar (12/30); v5 measured 56.7% there — v7 traded nemotron/siege aggregate for the qwen bar. v8 targets recovering that trade.
- vm tick-timeout faults: TICK_TIMEOUT_MS=60 in sim loadController (vm runInContext timeout); under parallel load (other seats batteries/generations on the shared 14-core Thor) a tick occasionally exceeds 60ms wall-clock and vm throws, counted as an exception. Evidence it is scheduling, not code: faults move between cells across reruns with identical game results; isolated reruns of every faulted cell (exact seeds, 3 reps) are ex0/to0 with identical diagnostics; 10-match timing probe: 1,144ms total (~0.25ms/tick incl. sim+opponent). Mitigated (BFS buffer reuse, geo cache) but host stalls remain possible; coordinator verification should re-confirm ex0 (expected on a quieter host or single-battery run).
- Gemma tuning 22.2% (held-out 50.0%): high variance across seed sets; bridge cells weak both schedules.


## Coordinator verification (2026-12-20)

Independent rerun: tuning 940000 **135-63 (68.2%) ex0/to0** — exact.
Held-out 950000: nemotron **12/30 (40.0%)**, siege **16/30 (53.3%)**,
qwen **11/30 (36.7%)** — all three bars met exactly; overall 223-107
vs the seat's 224-106 (one qwen game flipped under a single load
exception in the coordinator run; the seat's isolated reruns of all
six faulted cells were ex0/to0 with identical diagnostics, and the
Thor upload gate arbitrates tick cost). Verdict: accepted for
round 4 — bars met, nemotron exactly at bar, recorded as such.
