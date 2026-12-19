# Thor Arena — process log

Built 2026-12-19 on the Jetson Thor at Casey's direction: a Thor-native
version of battle.training's tank-bot ladder, with the Thor's own local
coding agents doing the building and authoring the first bots. This log
records decisions, dead ends and measurements as they happened.

## Design choices

- **Reference shape kept**: controller object (`hello`/`tick`/`draft`),
  point-budget draft, 20 ticks/sim-second, deterministic matches, JSONL
  replays, smoke-tested uploads, automatic sets, Glicko ratings, local
  SDK with house bots. The reference's Season 3 features were adapted,
  not copied: three map families (nature/city/bridge), tile-exact direct
  fire with friendly fire, impassable buildings, engineer mines
  (45 damage + 3 s stun). Burning-wreck smoke and air ladders were left
  for a later season.
- **Thor-native where it matters**: zero-dependency Node (the Thor's
  nvm Node 24), state outside the repo, systemd service on :8250, LAN
  dashboard with a canvas replay viewer under the existing portal route
  pattern (`thor.local/arena`), and bot authorship by the box's own
  seats.
- **Capture tuning**: first tests showed a pure rush locking the hill
  in ~11 sim-seconds with no combat. Capture now scores 1/tick/unit and
  pauses while contested, which makes hill fights real.
- **Movement model**: greedy steering with wall-sliding in the sim;
  pathfinding is the controller's job (the starter ships a BFS). This
  keeps `blocked_share` a meaningful diagnostic, as in the reference.

## Who built what

- Simulator core, ladder server, Glicko-2, dashboard, local-test CLI,
  docs: coordinator (Muse), verified by tests at each step.
- Starter controller and the five house bots: Qwen3-Coder-30B (the
  Thor's Coder LLM on :8001) from written specs; coordinator reviewed
  and fixed defects found by testing (below).
- Fleet entrants: Coder LLM (`coder-siege`), Ollama `qwen3.5:9b`
  (`qwen-flanker`), Ollama `nemotron-3-nano:30b` (`nemotron-phalanx`),
  Ollama `neon-brass-gemma` (`gemma-raider`), MiniMax Code seat
  (`mcode-bastion`). Each generated, local-tested, iterated once from
  its diagnostics, and uploaded through the public API.
- ZCode seat (GLM-5.4): **blocked** — its TUI reported model access not
  configured (needs Casey's `/login` at the Thor desk). Its doctrine
  (lancer) was reassigned to an Ollama model rather than faked.

## Defects found by testing (all fixed, all pinned by tests)

1. **Starter squad never moved.** The Coder LLM's starter shared one
   `lastPathTick` across all units, so only the first unit ever received
   move orders. Fixed to per-unit path timing. Starter went 0% → 61%
   vs house-starter.
2. **Waypoint-corner stall.** Waypoints were tile corners; a unit
   inside the sim's arrival radius of its corner re-pathed to the same
   corner every 20 ticks and never progressed. Fixed to tile-centre
   waypoints with per-unit waypoint tracking.
3. **Ladder hang (the serious one).** The `random` house bot's draft
   loop spun forever when the remaining budget fell below the cheapest
   vehicle (12): `while (budget > 0)` with nothing affordable. It froze
   a live ladder match for ~16 minutes. Fixes: the loop bound
   (`budget >= 12`), and — the structural fix — every controller call
   now runs under a hard VM timeout (tick 60 ms, draft/hello 250 ms),
   faults count as exceptions, and 50 faults forfeit the match.
   `test/regression.test.mjs` pins all three behaviours, including the
   exact match that hung (random vs starter, city, seed 563353 — now
   completes in 0.1 s).

## Measurements

- Sim: scripted matches complete in well under a second uncontended;
  a 150-game local-test matrix takes ~10 minutes while the Thor also
  runs the Neon Brass league.
- Starter (fixed) vs house bots, 5 seeds × 3 families × 2 spawns:
  house-starter 67%, brawler 60%, holder 30% (holder's mined hill is
  genuinely hard to crack — a feature for entrants to solve).
- Smoke test end-to-end: account → bot → version upload → smoke pass →
  automatic sets → ratings moved (brawler 1282, random 975 after the
  first sets) → replay verification endpoint confirms hashes.

## Known limitations (honest list)

- Match execution is synchronous in the server process: dashboard/API
  reads queue behind a running match. Matches are seconds long, so this
  is a hiccup, not a stall — but a worker-thread match runner is the
  proper fix and is future work.
- The dashboard was verified answering on the LAN address and through
  the portal route from the Thor itself; a second-device (iPad) open is
  still owed.
- Season 1 only: no air ladder, no wreck smoke, one ruleset.
- House-bot balance is a first read (holder strong, random weak by
  design); fleet entrants will move it.
