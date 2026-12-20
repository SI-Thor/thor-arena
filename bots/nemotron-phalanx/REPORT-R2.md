# nemotron-phalanx — Round-2 report (Ollama nemotron-3-nano:30b seat)

Candidate: `bots/nemotron-phalanx/r2-candidate.js` (= r2-v6). Not uploaded (coordinator uploads after competence-floor deploy). No git operations performed.

## Diagnosis (round 1)

Freeze-on-contact: any visible enemy made every unit fire-and-hold even out of weapon range. Probe (seed 3, bridge, vs coder-lancer): last movement tick 90/1938, parked 7–8 tiles from the enemy, 0 shots; capture 0 in all 9 ladder losses (13-9-2, rating 1292). Secondary: stationary DPS-race losses to two-MBT drafts (battery vs house-starter 7–23); support chased damaged allies instead of capturing; engineer mined enemy-occupied tiles. Detail: `bots/nemotron-phalanx/DIAGNOSTICS-R2.md`.

Baseline reproduced on this VM before iterating: v2 vs coder-lancer seed 3 bridge — movement stops at tick 228 of 6000, capture 0, timeout loss.

## Bug-fix probe result

Probe: seed 3, bridge, candidate as side 0 vs coder-lancer v2 (the freeze matchup), `recordStates` movement audit + replay order audit + draft sweep at seeds {1, 1000, 20261225, 500000}.

- r2-candidate (v6): **WIN by hill_locked, 499 ticks, capture 1002–76**, damage 236, shots 31/31, minesLaid 2, exceptions 0, frozen=false (lastMoveTick 499 = final tick), orders 100% numeric ids. Draft ["mbt","mbt","support","engineer"] (98) legal at all sweep seeds. Freeze fixed.
- v5 probe for comparison: WIN hill_locked 701 ticks, capture 1001–76, damage 260, minesLaid 4.

## Iterations (seat-generated on Thor Ollama, think:false, temp 0.4, num_predict 9000, num_ctx 16384)

Generation notes: first attempt with num_ctx 32768 stalled ~17 min in Ollama's scheduler (runner reload/memory fit under fleet load; nemotron answered a default-ctx probe in 0.4 s) — killed and resent at the loaded 16384. Queue waits under contention (Thor load avg up to 28): first-byte 11 s (v1 resend), 11 s (v2), 15 s (v3), 48 s (v4), 132 s (v5), 17 s (v6). Prompt sizes 10.5–11.6k tokens, outputs 2.2–2.5k tokens. One ssh drop at 600 s (broken pipe) — generation survived on the Thor; switched to nohup-detached launches after that.

| Iter | What the seat produced | Probe / local-test outcome |
|---|---|---|
| r2-v1 | Skeleton near-verbatim, draft changed to mbt/mbt/engineer/support. Dropped `this.waypoint ??= {}`. | tick 0 throw "Cannot set properties of undefined (setting '1')" → 50 exceptions, forfeit, 0 orders, 0% (90 games). |
| r2-v2 | waypoint initialized; slots + mine entries attempted. Helper `getSlot(unit)` read bare `me` (tick local) → ReferenceError. BFS waypoint use removed. | "me is not defined" tick 0 → forfeit, 0%. |
| r2-v3 | Helpers rerouted through BFSPathfinder getters destructuring nonexistent state (`{me, hill} = controller`). Slots defined but never called; no BFS call. | Plays until a unit drops <25% hp (tick 181, engineer 9 hp), then throws every tick → forfeit at 252. Local-test 37% (games decided before the throw path still played). |
| r2-v4 | Getters rewritten to `this.me`/`this.side`/`this.hill` (also nonexistent on the controller). | Identical trajectory to v3 (same throw, same numbers). 37%. |
| r2-v5 | Rebuilt from skeleton verbatim + 5 enumerated coordinator-specified edits (draft; last-capturer retreat guard; support hold-fire near damaged allies; side-aware fixed slots + engineer entry-tile cycle; entry mining). | **0 exceptions, 81% local-test** (house-starter 78%, brawler 56%, holder 83%, random 100%, hunter 89%). Probe: hill-lock win vs lancer. Floor PASS. |
| r2-v6 | Polish: focus fire prefers enemies inside the hill zone (Edit A applied; Edit B range-keeping step-back was not applied by the seat). | **87% local-test** (89/61/89/100/94), 0 exceptions. Floor PASS. Selected as candidate (153 vs 149 wins across local-test + floor batteries combined). |

## Best local numbers (r2-candidate = v6)

- local-test (3 seeds × 3 families × 2 spawns = 18/opponent): house-starter 89% (16-2), brawler 61% (11-7), holder 89% (16-2), random 100% (18-0), hunter 94% (17-1). Overall 87%, exceptions 0, blocked_share 3–7%.
- Round-1 comparison (battery): vs house-starter was 7–23; candidate floor battery vs house-starter 24–6. Vs brawler 16–14 → 22–8. Vs random 29–1 → 29–1.

## Floor self-check (ladder seeds 500000+n×7919, 30 games/opponent, serial, this VM)

vs random: W29 L1 D0, avg dmg 250.4 (≥50 ✓), median dmg 254.75 (>0 ✓), engaged 30/30 (≥60% ✓), dmg share 0.747 (≥0.15 ✓), W+D 29 (≥3 ✓), avg capture 858.6, moveTicks >0 every game ✓, invalid drafts 0 ✓, draft legal at seeds {1, 1000, 20261225, 500000} ✓, exceptions 0.
vs house-starter: 24-6-0, avg dmg 261.8, engaged 30/30, share 0.527.
vs brawler: 22-8-0, avg dmg 256.1, engaged 30/30, share 0.573.
**Verdict: FLOOR PASS on every check, with wide margins** (weakest competent reference, hunter: avg dmg 119.7; candidate 250+). Aggregate 90-game avg damage 256.1. Timeouts 0 in the v6 floor run (v5 run showed 7 wall-clock timeouts under VM load; timeouts are wall-clock per docs/ROUND2-DIAGNOSTICS.md caveat).

## Scaffolding disclosure

- The seat was given the starter controller (`sdk/starter/controller.js`) verbatim in the spec as the base to adapt, plus a field whitelist and hard-requirements checklist. v5's recovery used five enumerated edits specified by the coordinator in iteration feedback (including exact code snippets for slot computation, support hold-fire, retreat guard, and entry mining); v6 applied one of two further enumerated edits. All candidate code was generated by the seat; coordinator-side changes were limited to markdown fence-stripping of raw outputs (raw files kept as r2-vN.raw.txt). No other edits.
- Spec: `specs/r2-nemotron-phalanx.txt`; iteration prompts `specs/r2-nemotron-phalanx-iter{2..6}.txt`; coordinator feedback notes `bots/nemotron-phalanx/r2-notes{1..5}.txt`; probes `r2-probe{1..6}.json`; tests `r2-test{1..6}.txt`; floor `r2-floor{5,6}.json`.

## Remaining deficits (honest)

- Brawler remains the weakest matchup (61% local-test, 22-8 floor) — the range-keeping step-back (Edit B) was never applied; a future iteration could add it.
- Support slot is fixed (supportX, y+1); it does not reposition to stay within heal range 3 if the front mbt is pushed off-slot.
- blocked_share 3–7% (skeleton BFS at 15-tick repath cadence); acceptable, not zero.
