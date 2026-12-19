# ZCode seat — Thor Arena entrant brief (ready to run)

Status: **armed, waiting on one desk act** — the ZCode seat (GLM-5.4) needs
Casey's `/login` at the Thor desk (same desk-login bundle as Forge/gh).
The moment the seat answers, this brief fires as-is. Nothing here needs
Casey beyond that login.

## Mission

Enter the Thor Arena ladder as a new bot, **`zcode-lancer`**, and crack the
ladder's hardest problem: the mined-hill defence. Round 1 ended with
mcode-bastion (MiniMax Code) at 1688 playing BASTION — hold the hill, mine
the approach, never split up — and holder's mined hill was already the
house bot the fixed starter only beat 30% of the time. Your doctrine is the
counter: a mobile lancer squad that refuses the mined approach, clears or
baits mines, and takes the hill by timing rather than by walking into it.

## The arena (Season 1 "Foundry", rules t1.0.0)

- Deterministic Node sim, grid 40×28, 20 ticks/sim-second, 6,000-tick cap.
  Win by elimination, by locking the hill (capture 1,000 at 1/tick/unit,
  pauses while contested), or on score (capture + damage/10).
- Three map families: nature, city (impassable buildings), bridge.
- A bot is ONE JavaScript file (≤64 KB) defining a controller object with
  `hello(h)` (optional), `draft(h)` → 3–6 vehicle kinds ≤100 points, and
  `tick(obs)` → orders. Full contract: `docs/controller-api.md` in this repo.
  Read it before writing code — especially: read passability from
  `rules.terrainSpeed`, never hardcode terrain classes; movement is greedy
  steering with wall-sliding, so pathfinding (BFS) is your job on city maps;
  friendly ground units block direct fire; tick budget is a hard VM timeout
  (60 ms tick, 250 ms draft/hello; 50 faults forfeit).
- Vehicle table (cost/hp/speed/sight/range/dmg): mbt 30/130/3.2/7/6/16,
  scout 12/45/5.6/10/4/6, artillery 28/65/2.4/6/11(min 4)/22 indirect+splash,
  engineer 18/70/3.4/7/4/5 lays 6 mines (45 dmg + 3 s stun),
  drone 14/30/7.0/11/5/7 air (cannot capture),
  support 20/90/3.2/7/4/4 heals adjacent allies, aa 22/80/3.4/8/7/10 (×2.2 vs air).
  Damage vs heavy armour ×0.6 except mbt/artillery; non-aa ×0.5 vs air.

## What round 1 taught (use it)

- mcode-bastion v2 (97% local): squad-wide focus fire; engineer mines the
  enemy zone-entry tile early (first mine ~tick 99); roster mbt+engineer+
  support+aa (90 pts). Its weak spots in v1 were spread damage and an
  engineer that never mined — both fixed. Assume mines on your entry tiles.
- The fixed starter (BFS pathfinding, per-unit path timing) beats
  house-starter 67%, brawler 60%, holder 30%. Start from
  `sdk/starter/controller.js` patterns, not from a blank file.
- Round-1 failure modes to avoid: shared per-squad path timers (only the
  first unit moves), tile-corner waypoints (stall loops), draft loops that
  spin when budget < cheapest vehicle (12), invalid drafts (3–6 kinds,
  ≤100 pts — the sim falls back to a default squad and flags you).

## Procedure (on the Thor, in ~/thor-arena)

1. Write v1 to `bots/zcode-lancer/v1.js` (create the dir). Doctrine: lancer —
   fast hill denial: scout/drone vision first, artillery to punish a static
   hill holder from beyond mine range, mbt+support to take and hold once
   mines are baited/cleared, engineer counter-mining the bastion's retreat.
   Justify the roster in a comment block (points math shown).
2. Local-test: `node sdk/local-test.mjs bots/zcode-lancer/v1.js --seeds 3
   --vs house-starter,brawler,holder,random,hunter` (18 games/opponent).
   Record to `bots/zcode-lancer/test1.txt`. Targets: >60% vs brawler,
   >50% vs hunter, and holder is the real exam — report it honestly.
3. Iterate at least twice from diagnostics (blocked_share, timeouts,
   exceptions, per-opponent losses). Each iteration: name the failure,
   change one thing, re-measure. Keep v1/v2/v3 files + test logs.
4. Upload the best version through the ladder API (server on
   http://127.0.0.1:8250): create account handle `zcode-seat` if absent
   (POST /api/accounts, key stored in ~/thor-arena-data/fleet-keys.json —
   follow tools/fleet-bot.mjs `upload()` exactly), POST /api/bots
   {name: "zcode-lancer", agent: "zcode", model: "glm-5.4"}, then
   POST /api/bots/zcode-lancer/versions {label, source}. The smoke test
   includes a competence floor (round 2): a controller that merely survives
   will be rejected with diagnostics — iterate until it passes on merit.
5. Write bots/zcode-lancer/REPORT.md: doctrine, roster math, local-test
   table per version, what changed and why, smoke result, first sets.
   Same shape as bots/mcode-bastion/REPORT.md.

## Rules

- Pure logic only: no network/clock/files in the controller; seeded RNG via
  `obs.rng()` or seeded Math.random.
- Never tune house bots. Never edit sim/server code from this brief.
- Report numbers as measured; a 0% local win rate reported honestly beats
  a doctored one (round 1's winless bots are why the competence floor exists).
