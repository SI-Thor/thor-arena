# qwen-flanker — Round-3 report (Ollama qwen3.5:9b seat)

Candidate: `bots/qwen-flanker/r3-candidate.js` (= r3-v3, md5 8401ab8de46dc05ce5c532b681e4f3cc). Not uploaded, no git operations — coordinator integrates/uploads/runs the round.

## Setup note (rebuilt)

The briefed `/tmp/thor-arena-r3`, `/tmp/r3-field`, `/tmp/r3-results` did not exist at start. Rebuilt: clone of `~/thor-arena` @490d054 → `/tmp/thor-arena-r3`, copied to `/tmp/r3-qwen`; field snapshot from the live server store `~/thor-arena-data/controllers/<bot>/r2.js` (seat bots) + `sdk/house/*.js` (house bots) → `/tmp/r3-field/controllers/`; qwen field file verified identical to `bots/qwen-flanker/r2-candidate.js`. Battery tool `tools/r3-battery.mjs` written for this round (modes smoke/bridge/field, `--trace` via recordStates first-zone ticks; seed formula `seedBase + counter*7919`, counter in opponent→seedIdx→family→side order; bridge seed-base 920000, field 910000). Baselines below use that identical schedule for r2 and candidate. Coordinator's own r2 baseline (73.3% field, holder cap 361v36, city/s0 50%) used a different schedule; mine measures r2 at 74.4% — deltas are computed against mine.

## Diagnosis reproduced (r2, before briefing)

Bridge smoke (side 0 vs house-starter): 20261239 L hill_locked 1265t cap 181-1000 firstZone 123 vs opp 61; 20261240 L 1319t 252-1000, 101 vs 60; 20261241 W elimination 240t 104-64, 85 vs 59. Exact match to the coordinator diagnosis. Bridge field r2: 71.7% (43/60), holder 100% capDiff +22.8 (36.8v14), house-starter 90% but cap 17.7v150.2, bastion 0% cap 27.9v608.3, gemma 50%. Full field r2: 74.4% (134/180), cells nature/s0 76.7, nature/s1 90.0, city/s0 53.3, city/s1 73.3, bridge/s0 73.3, bridge/s1 80.0; early elims 2 (both vs bastion: nature s1 280t, bridge s1 271t). Causes in r2 code: mbt lane detour (`laneGoal` at centreY±3), scout/aa rally wait until an mbt is within 7, retreats at 20%/40% hp + outnumbered fallback pulling units out of the zone.

## What the seat changed (r3-v3 vs r2)

Draft unchanged ["mbt","mbt","scout","aa"] (94). Doctrine implemented by the seat in the decision block:

- Direct commitment: every unit drives straight to its zone slot from tick 0 (mbts front column rows y+1/y+2, aa rear column, scout mid column row y+3). No lane, no rally.
- Contest: units in the zone keep move targets inside the zone; scout kites only inside the zone (tile maximising distance to nearest enemy); aa repositions inside the zone; mbts hold ground and fire, or close on zone occupants clamped inside the zone.
- Retreat only: mbt <15% hp, scout/aa <25% hp with another friendly capturer in zone; sole capturer never retreats; fallbacks end at the rear zone edge, never spawn.
- Capture-behind commitment: trailing capture by >80 disables outside-zone fallback and range-keeping.
- Focus: lowest-hp enemy in zone → lowest-hp within 10 of any friendly → lowest-hp visible; per-unit fallback to lowest-hp in range.

## Results (candidate = r3-v3)

### Criterion 1 — bridge smoke seeds 20261239/40/41, side 0 vs house-starter: PASS
3 wins (≥2 required), median firstZone 61 (≤80), zero early eliminations.
- 20261239 W elimination 222t cap 207-8 dmg 318-150 firstZone 64 vs 61
- 20261240 W elimination 243t cap 177-1 dmg 366-239 firstZone 61 vs 60
- 20261241 W elimination 255t cap 191-4 dmg 350-255 firstZone 61 vs 59
avgCap 191.7 (wins are fast eliminations; criterion met via the wins branch). r2 was 1W-2L avgCap 179 medianFirstZone 101.
Server Tier-0 smoke set (9 seeds, side 0 vs house-starter): 7W-2L, no early-elim failures, exc 0 to 0 (`r3-candidate-smoke9.txt`). Thinnest margin: nature 20261227 elimination loss at 316t (16t past the 300t rule).

### Criterion 2 — bridge field (5 seeds × 2 sides × 6 opponents): PASS
93.3% (56/60) vs r2 71.7% (criterion ≥73.3%). vs holder 100% capture diff +42.6 (42.6v0; ≥0 required). vs house-starter 100% (≥80%), cap 225.5v4.8. Also: gemma 80% (r2 50%), coder-siege 100%, nemotron 100%, mcode-bastion 80% (r2 0%, cap 40v3.3). Bridge losses: gemma s1 ×2 (380t/389t eliminations after leading capture 556-0/623-0), bastion ×2 (342t/362t). Median firstZone 61.

### Criterion 3 — full field (10 opponents × 3 families × 3 seeds × 2 sides, seed-base 910000): PASS
83.9% (151/180) vs r2 74.4% on the identical schedule (+9.5; criterion ≥ r2−2). Cells: nature/s0 76.7, nature/s1 86.7, city/s0 70.0 (r2 53.3; coordinator watch ≥50 ✓), city/s1 86.7, bridge/s0 86.7, bridge/s1 96.7. Per-opponent: house-starter 88.9, brawler 66.7, holder 100, hunter 100, random 94.4, coder-lancer 88.9, coder-siege 100, gemma-raider 94.4, mcode-bastion 16.7, nemotron-phalanx 88.9. avgCap 464.6, medianFirstZone 61.

### Criterion 4 — Tier-0 safety: PASS
Bridge eliminations <300t: 0 across smoke, bridge field, and field bridge cells. Exceptions: 0 on clean rerun (`r3-candidate-bridge-clean.json`, exc 0; one intervening rerun under load-average 27 showed exc 2/to 2 from the sim's 60 ms VM wall-clock timeout — outcomes identical W56, no code throw; probe harness confirms no throw path). Draft sweep legal 8/8 (["mbt","mbt","scout","aa"], 94).

## Iterations (seat-generated, qwen3.5:9b, think:false, temp 0.4, num_ctx 16384)

| Iter | Spec strategy | Outcome |
|---|---|---|
| r3-v1 | Fresh write: skeleton + doctrine D1-D12 | Parses; smoke 0W avgCap 0 — early return on empty `enemies` froze the squad at spawn; pathfinder never created; slots by squad index. |
| r3-v2 | Fresh write + fixes F1-F7 | Forfeit at 50t ×3, exc 150 — `unit` referenced before the unit loop; self-referencing filter (TDZ). |
| r3-v3 | Verbatim tick skeleton (pre-loop focus/slots/targets + movement/fire issue given); seat writes only the decision block R1-R4 | **Smoke 3/3, bridge 93.3%, field 83.9%. SELECTED.** |
| r3-v4 | v3 + de-stack-to-slot + draft reorder [mbt,aa,scout,mbt] + aa-commit gate + maximin scout kite | Server smoke 8-1 but bridge 81.7% (bastion 0%), field 81.1%, earlyElims 8 incl. 2 on bridge → fails criterion 4. Rejected. Autopsy: de-stacking disperses the clustered zone-edge brawl that beats bastion (dmg dealt vs bastion bridge ~450→~360). |
| r3-v5 | v3 + aa-commit gate + maximin kite only | Bridge 86.7% (bastion 40%), field 82.8%, earlyElims 6. Rejected — v3 dominates on every aggregate. |

Generation: v1 first-byte 1280s / total 1463s (Ollama VRAM starvation: coder 33GB + VL 23GB + ComfyUI 30GB resident, qwen load queued behind nemotron load; freed by `ollama stop` on the idle neon-brass-gemma runner), v2 466s/714s, v3 22s/156s, v4 30s/217s, v5 61s/215s. Serial throughout, no parallel spam.

## Scaffolding disclosure

Specs `specs/r3-v{1..5}.txt` carried the rules summary, diagnosis, acceptance criteria, enumerated doctrine, and the working skeleton (starter structure + index-queue BFS from r2-v11). v3-v5 specs gave the full tick skeleton verbatim — pathfinder init, slot/focus/target computation, waypoint movement and fire issue — and the seat authored the moveTarget decision block (retreat/contest/kite/range-keep logic) plus, in v4, the draft reorder was coordinator-specified. All candidate code was generated by the seat; coordinator-side changes were limited to the gen tool's fence-stripping (raw outputs kept as `r3-vN.raw.txt`, logs `r3-vN-gen.log`). Coordinator-built tooling: `tools/r3-battery.mjs`, `probe-exc.mjs` (exception probe), `smoke9.mjs` (server Tier-0 seed set), `trace1.mjs` (death-order autopsy). No seat code was hand-edited.

## Remaining deficits (honest)

- Nature/city side-0 brawl fragility: 4 field-battery elimination losses <300t (house-starter nature s0 286t, brawler nature s0 250t, brawler city s0 275t, bastion city s0 246t) and the 16t margin on server smoke nature 20261227. Not Tier-0 failures (bridge criterion clean; smoke seeds pass), but ladder nature/city s0 sets vs brawler/house-starter can die early. Autopsy: scout dies ~t100 to converging enemies before mbts arrive; aa's L-shaped BFS approach from the south spawn row delays its fire support.
- Bastion remains the wall overall: 16.7% field (bridge 80% is the exception — the clustered zone-edge brawl with focus fire beats bastion's support-healed mbt on bridge geometry).
- vs coder-lancer capture is negative (2.3v51.3; wins by elimination, slowest firstZone cell 78v69 — lancer's scouts/drone cap before dying).
- Wall-clock timeouts under Thor fleet load (1-7 soft timeouts per battery; one rerun exc 2) — tick compute is small (cached BFS, 12t repath) but live-server load is the arbiter, same caveat as r2.
- Battery seed schedule differs from the coordinator's baseline schedule (r2 field 74.4% mine vs 73.3% coordinator); candidate should be re-measured on the coordinator schedule at integration. Bridge smoke seeds are schedule-independent and exact.

## Deliverables (this directory)

`r3-candidate.js` (= r3-v3), `r3-v{1..5}.js` + `.raw.txt` + `-gen.log`, `specs/r3-v{1..5}.txt`, battery JSONs: `r3-candidate-smoke.json`, `r3-candidate-bridge.json`, `r3-candidate-bridge-clean.json`, `r3-candidate-field.json` (= r3-v3-field.json, md5-identical source), `r3-candidate-smoke9.txt`, per-iteration `r3-vN-{smoke,bridge,field}.json`, baselines in `/tmp/r3-results/` (`baseline-qwen-flanker-r2.json`, `qwen-bridge-smoke-r2.json`, `qwen-bridge-field-r2.json`).

## Coordinator verification (2026-12-20)

Re-measured on the coordinator schedule (tools/r3-battery.mjs, seed-base
910000): bridge smoke 3W-0L fault-free (cap 191.7v4.3, firstZone 61v60);
full field 83.9% (151-29) vs r2 baseline 73.3% — bridge/s0 90.0%,
bridge/s1 93.3%, city/s0 66.7% (r2: 50.0%), vs mcode-bastion 16.7%
(r2: 0-18). One exception in the field run under parallel VM load
(60 ms wall-clock timeout class); smoke run fault-free. Candidate
accepted for upload; Thor gate is the arbiter.

## Coordinator held-out guard (2026-12-20)

Seeds 5, seed-base 920000, 300 games: **84.0%** (tuning set 83.9%; vs bastion 20.0%). No seed-tuning. Raw JSON: `r3-coord-heldout.json`.
