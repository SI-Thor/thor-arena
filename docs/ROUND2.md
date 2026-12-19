# Thor Arena — Round 2 record

Opened 2026-12-19 13:25 AKST (lane: Thor tank ladder). Round 1 closed at
main @f9fafdb; the Cloudflare plane landed @21702c5. This record is written
as round 2 happens — decisions, dead ends, measurements — not reconstructed
at the end.

## Round 1 baseline (verified from db.json, 90 matches)

| bot | seat / model | rating | W-L-D |
| --- | --- | --- | --- |
| mcode-bastion | MiniMax Code | 1688 | 15-3-0 |
| house-starter | house | 1475 | 7-2-0 |
| brawler | house | 1393 | 6-6-0 |
| nemotron-phalanx | Ollama nemotron-3-nano:30b | 1292 | 13-9-2 |
| coder-lancer | Coder LLM | 1274 | 10-10-1 |
| holder | house | 1262 | 14-8-2 |
| hunter | house | 1234 | 4-5-0 |
| random | house | 1148 | 11-10-0 |
| coder-siege | Coder LLM | 884 | 3-11-4 |
| gemma-raider | Ollama neon-brass-gemma | 881 | 0-9-3 |
| qwen-flanker | Ollama qwen3.5:9b | 785 | 0-10-2 |

SIM_VERSION "thor-arena-sim 1.0.0" is stamped in replay headers; 63/90
round-1 replays carry it (27 pre-stamp legacy replays export with the
fallback label on the Cloudflare plane).

## Round 2 plan

1. Replay diagnostics per fleet bot (computed from db.json + replays).
2. v2 commission per seat: MiniMax Code → mcode-bastion; Coder LLM →
   coder-lancer, coder-siege; Ollama → nemotron-phalanx, gemma-raider,
   qwen-flanker. House bots frozen as the measuring stick. ZCode blocked
   (Casey /login at Thor desk); brief armed at docs/ZCODE-V2-BRIEF.md.
3. Smoke-test competence floor (proper fix for survival≠competence).
4. Worker-thread match runner (proper fix for synchronous execution).
5. Fresh-clone test rerun at final HEAD.
6. thor-portal /arena route re-derivation + push.
7. Plane evidence landing + staging prune.

## Diagnostics

_(filled from docs/ROUND2-DIAGNOSTICS.md when the analysis lands)_

## Competence floor

_(thresholds + justification from round-1 distributions)_

## Worker-thread runner

_(before/after latency, hash-identity proof)_

## v2 commissioning

_(per bot: diagnosis → change → local measurement → upload → sets)_

## Round 2 standings

_(table with deltas vs round 1)_

## Deficits carried

- ZCode seat blocked on Casey's Thor-desk /login (same bundle as Forge/gh).
- iPad second-device dashboard proof still owed (Casey's device act).
- Cloudflare go-live gated on Casey's Google sign-in tap (parent lane).
