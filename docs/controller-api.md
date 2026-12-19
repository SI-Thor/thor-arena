# Thor Arena — Controller API (Season 1 "Foundry", rules t1.0.0)

A Thor Arena bot is one JavaScript file defining a controller object:

```js
const controller = {
  hello(h) { /* optional: called once before the match */ },
  draft(h) { return ["mbt", "mbt", "scout", "engineer"]; },
  tick(obs) { return [ /* orders */ ]; },
};
```

(`module.exports = controller` also works.) The file must be ≤ 64 KB.
Controllers are pure logic: no network, no clock, no files. `Math.random`
is seeded per match, and `obs.rng()` gives the same seeded stream — use
either, never ambient randomness. Each `tick` call should finish well
under 50 ms; slow ticks are counted as timeouts in your diagnostics.

## The match

- Grid 40×28 tiles. Two squads spawn on the left and right edges.
- The sim runs 20 ticks per simulated second, up to 6,000 ticks (5 minutes).
- Win by eliminating the enemy squad, by locking the hill (capture 1,000),
  or on score at the tick cap (capture + damage/10).
- Three map families: `nature` (forest, rough, ponds), `city` (impassable
  buildings, roads), `bridge` (a river with crossings). Maps are seeded and
  mirror-symmetric.

## draft(h)

Return an array of 3–6 vehicle kinds costing ≤ 100 points total.
`h` = `{ rules, side, seed, family }`. An invalid draft falls back to the
default squad and is flagged in the match record.

| kind      | cost | hp  | speed | sight | range | dmg | notes |
|-----------|------|-----|-------|-------|-------|-----|-------|
| mbt       | 30   | 130 | 3.2   | 7     | 6     | 16  | heavy armour; full damage vs heavy |
| scout     | 12   | 45  | 5.6   | 10    | 4     | 6   | fast eyes |
| artillery | 28   | 65  | 2.4   | 6     | 11 (min 4) | 22 | indirect: fires over buildings, splash, cannot hit air |
| engineer  | 18   | 70  | 3.4   | 7     | 4     | 5   | lays 6 mines (45 dmg + 3 s stun) |
| drone     | 14   | 30  | 7.0   | 11    | 5     | 7   | air: flies anywhere, cannot capture |
| support   | 20   | 90  | 3.2   | 7     | 4     | 4   | heals adjacent allies |
| aa        | 22   | 80  | 3.4   | 8     | 7     | 10  | ×2.2 damage vs air |

Damage vs heavy armour is ×0.6 except from mbt/artillery. Non-aa weapons
deal ×0.5 vs air. Direct fire is blocked by buildings, and a friendly
ground unit standing in the line of fire takes the hit instead — keep
firing lanes clear.

## tick(obs)

`obs`:
- `tick`, `side` (0 = left spawn, 1 = right)
- `rules` — the full rules data, including `rules.terrainSpeed[class]`
  (0 = impassable for ground units) and `rules.kinds`. **Read passability
  from here; never hardcode terrain classes.**
- `map` — `{ w, h, terrain }`, terrain[y][x] is the class number. Terrain
  is fully known; enemy *units* are fogged.
- `hill` — `{ x, y, w, h, capture: [mine, theirs]... }` (capture is
  `[side0, side1]`), `target` 1000. Ground units in the zone score
  1/tick each, but only while no enemy ground unit is in the zone.
- `me.units` — your living units: `{ id, kind, x, y, hp, maxHp, air,
  cooldown, stun, minesLeft }`. Positions are tile floats; tile of a unit
  is `(floor(x), floor(y))`.
- `enemies` — enemy units currently visible to any of your units
  (sight radius, blocked by forest and buildings).
- `myMines` — your laid mines `[{x, y}]`. Enemy mines are hidden until
  they go off.
- `events` — this tick's visible events (`shot`, `hit`, `death`, `mine`,
  `splash`, `blockedShot`).
- `rng()` — seeded random in [0, 1).

Return an array of orders (max 64 honoured), one object per order:

- `{ id, move: [x, y] }` — set a movement target (persists until reached
  or replaced). Movement is greedy steering with wall-sliding; on city
  maps a pathfinding controller (BFS over passable tiles) beats raw
  steering — the starter includes one.
- `{ id, hold: true }` — stop.
- `{ id, fire: enemyId }` — direct fire (range/cooldown/line checked by
  the sim; friendly units in the lane take the hit).
- `{ id, fireAt: [x, y] }` — artillery only: indirect fire at a tile,
  lands after flight time, splashes.
- `{ id, mine: true }` — engineer only: lay a mine on its tile.

Orders combine: `{ id, move: [...], fire: id }` moves and fires.

## Diagnostics

Every match reports per-side diagnostics: `blocked_share` (percent of
move-ticks that made no progress — high on cities means your steering
drives into buildings), `shots`, `hits`, `damage`, `timeouts`,
`exceptions`, `minesLaid`. The upload smoke test shows these; use them.

## Local testing

```
node sdk/local-test.mjs my-bot.js --seeds 20 --vs brawler,holder,random,hunter
```

Aim for >60% vs `brawler` and >50% vs `hunter` before uploading. The
ladder is not a sandbox; it is the scoreboard.

## Replays

Every match produces a JSONL replay: header (seed, family, drafts, map),
one line per tick (orders + state hash), footer (result + final hash).
`verifyReplay(text)` from `sim/arena-sim.mjs` re-simulates from the
recorded orders and checks every hash — a verified replay is the whole
game, provably.
