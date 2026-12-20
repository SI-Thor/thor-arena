// @description mcode-bastion r4 v3 candidate (A3: shell dodge + MBT rotation)
//
// mcode-bastion.js — Thor Arena ladder controller, doctrine BASTION.
// BASTION = an entrenched defence on the central hill.
//
// ROUND 4 SHIP SHAPE — v3 is the A3 configuration, picked by the
// coordinator's flag matrix on the real sim (probe-a3-rotate.js).
//
// WHAT SHIPS:
//   1. Shell spread and dodge (R4_SHELL). The indirect gun is
//      beyond our sight but announces itself with a shot event;
//      the landing tile is predicted and the body standing in
//      the splash walks out of the full-damage core before the
//      shell lands. Won the siege cell outright: W hill_locked
//      t397, cap 1002v0.
//   2. MBT rotation (R4_ROTATE). The MBT the enemy is wearing
//      down (focusInfo, hpFrac below 0.6) swaps to the west post
//      — x = hill.x - 2 for side 0, hill.x + hill.w + 1 for side
//      1, row hill.y, still within range 6 of the zone front —
//      while the other MBT holds the zone; the swap is undone
//      once the holder's hpFrac falls below the rotated one's.
//   3. A BASE CHANGE THAT IS LIVE: with R4_COMMIT off the squad
//      re-sorts its targets every tick by score alone. R3's
//      "keep the target while its score stays within 0.8 of the
//      best" band is gone, and that change alone flips the
//      bridge cell and both bridge guards.
//
// PRESENT BUT INERT — flag off, kept for the record, not part of
// the ship:
//   R4_COMMIT   commit-until-dead with the 0.8 stickiness band.
//   R4_VOLLEY   commit by the volley the squad can land: it
//               trades the bridge cell for the nature cell.
//   R4_UNSHIELD step out of our own gun lanes: it outranks the
//               rotation goal in goalFor, so the rotating MBT
//               steps aside instead of leaving the zone.
//   R4_LIGHTS   the light gun behind our own line: it moves the
//               enemy's focus onto our MBTs.
//   R4_ENGZONE  the engineer out of the zone while enemy MBTs
//               hold it: parking it west forfeits mines, chip
//               damage and late capture.
//
// No predictive mines in this build.
//
// ROUND 4 RESULT, coordinator-measured on the real sim with this
// configuration (A3): all seven named cells fault-free — qwen
// nature 3382516 W t318 (both MBTs survive, only aa#3 dies), qwen
// bridge 3897253 W t302, siege-r2 2450448 W t397 cap 1002v0,
// brawler 31004 W 366v214, guards 2115769 / 2242473 / 2292068 all
// W. Audits: tuning 940000 = 197-1 (bar <=2 losses; only loss
// gemma nature/s0 987514; qwen 18-0) and held-out 950000 = 328-2
// = 99.4% (bar >=98%; losses qwen nature/s0 1235084 and qwen
// bridge/s0 1314274). Every r4 bar is met by this shape.
//// mcode-bastion.js — Thor Arena ladder controller, doctrine BASTION.
// Round 3 (r3): close the city/side-0 cell against brawler without
// giving back the field battery.
//
// BASTION = an entrenched defence on the central hill.
//
// Round 3 iteration 7 changes over iteration 3 (the base):
//   * The capture race is integrated, not averaged. Capture runs
//     at the number of capturers alive and falls by one every
//     time a capturer dies, so the race is integrated over the
//     capturers alive, weakest first, against the rate the enemy
//     is landing on one body right now.
//   * The focus bonus is gated, and the gate search ended with
//     the gate closed. The bonus answers the fire that is
//     killing one of our guns by diverting the volley onto that
//     gun's top attacker. Every gate tried over iterations 6
//     and 7 either changed nothing or traded wins for losses:
//     the killable gate never fires at all (the focused
//     attacker is never within two or three volleys when the
//     focus is detected), the health gate wins three qwen games
//     and loses the brawler city cell and three local qwen
//     games, and the kind gate trades again.
//   * So the bonus stays in the code and its gate keeps it
//     silent. The doctrine is iteration 3 plus the integrated
//     capture fix, which is what the full aggregate measured
//     best: 896-4 with local15 90-0 and no brawler losses.
//   * No gun leaves its slot to close on a target it cannot
//     answer: the iteration-4 version of that rule walked the
//     anchor off the hill and lost games the round-3 doctrine
//     wins.
//
// Round 3 changes over r2, and the reasoning behind each:
//   * Observed-damage targeting. The squad ranks targets by the
//     damage they have actually done to us, not only by how cheap
//     they are to kill. In the r2 loss 48 MBT damage went into a
//     scout that never fires, and the last of those shots was the
//     endgame margin.
//   * Lane-safe soft units. The miner no longer parks in the middle
//     of the guns' lanes. In the r2 loss it stood on (21,14) and
//     cut the second MBT's line for 81 ticks, so the focus split
//     three ways and the race was lost by one shot.
//   * Mines on walked ground. A mine is only dropped on a tile an
//     enemy has actually stood on. The r2 march mine landed on
//     (18,13), behind the fight, and never went off.
//
// Round 3 iteration 3 changes over iteration 2:
//   * No step into a body. The simulator refuses a step that lands
//     within 0.55 tiles of another ground unit, and when it refuses
//     every angle it steps the unit backwards. Asking for a tile
//     the enemy is standing in therefore walks a gun out of the zone
//     on its own: in the brawler bridge seed our second MBT was
//     shoved west across the bridge, killed their aa alone and died,
//     while the anchor sat at full health, out of range.
//   * Cohesion. A gun that has drifted out of reach of the anchor
//     comes back, unless the hill is already won.
//   * A mine on the enemy's own path. The miner now walks to the
//     freshest ground an enemy has walked and lays the mine there,
//     then steps off so the mine is armed and free. Mining only
//     ground it happened to be standing on meant no mine at all in
//     the qwen nature seed.
//
// Round 3 iteration 2 changes over iteration 1:
//   * No standing in a chipping standoff. A gun that is being hit
//     by an enemy it cannot shoot must not hold its slot and die:
//     it closes the gap, from inside the zone when it can, so the
//     capture keeps ticking while the angle is fixed. Against
//     qwen's lone aa on the bridge, our last MBT sat at (19,12)
//     and was chipped 6 damage every 18 ticks from 7.0 tiles away,
//     just outside our range of 6, until it died at t589.
//   * The capture race decides it. Standing on the hill is still
//     right when the hill is already won: the race is measured as
//     capture still needed against the life of the best capturer
//     under the fire that is actually arriving.
//
// Roster unchanged: ["mbt","mbt","aa","engineer"] = 100 points.
// Roles still come from the draft order, so any legal roster forms
// up correctly.
//
// Mechanics that stay the same:
//   * Movement is a BFS flow field per goal tile, cached for the
//     whole match, so no unit ever steers into a building.
//   * A shot is only issued when the lane is genuinely clear: no
//     building and no friendly unit in the Bresenham line. The house
//     bots shoot their own troops regularly.
//   * Squad-wide focus fire with a sticky target.
//   * All state is per-unit, keyed by unit id, and survives between
//     ticks.

// Round-4 mechanisms. Each is a narrow, conditional rule, and
// each can be switched off on its own, so the next iteration can
// A/B one of them without rewriting the other two.
const R4_COMMIT = false;
const R4_LIGHTS = false;
const R4_SHELL = true;
const R4_VOLLEY = false;
const R4_UNSHIELD = false;
const R4_ROTATE = true;
const R4_ENGZONE = false;

const DIRS = [[0, -1], [0, 1], [-1, 0], [1, 0]];

const ROLE_BY_KIND = {
  mbt: "anchor",
  engineer: "miner",
  support: "support",
  aa: "gunner",
  artillery: "gunner",
  scout: "scout",
  drone: "scout",
};

// Rough sustained damage per second of each enemy kind. Used only to
// rank targets: we want the damage this target removes divided by the
// hit points it takes to remove it.
const ENEMY_DPS = {
  mbt: 0.8,
  artillery: 0.6,
  aa: 0.625,
  scout: 0.375,
  drone: 0.39,
  // a support also heals its squad, an engineer also drops mines
  support: 0.42,
  engineer: 0.6,
};

// BFS flow field over passable ground tiles: distance from every tile
// to the goal. Built once per goal tile and cached for the match.
class FlowField {
  constructor(rules, map) {
    this.rules = rules;
    this.map = map;
    this.cache = new Map();
  }

  get(gx, gy) {
    const key = gx + "," + gy;
    if (!this.cache.has(key)) this.cache.set(key, this.build(gx, gy));
    return this.cache.get(key);
  }

  build(gx, gy) {
    const W = this.map.w;
    const H = this.map.h;
    const field = new Int32Array(W * H).fill(-1);
    if (gx < 0 || gy < 0 || gx >= W || gy >= H) return null;
    const sp = this.rules.terrainSpeed;
    if ((sp[this.map.terrain[gy][gx]] || 0) <= 0) return null;
    const queue = new Int32Array(W * H);
    let head = 0;
    let tail = 0;
    const start = gy * W + gx;
    field[start] = 0;
    queue[tail++] = start;
    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % W;
      const cy = (cur - cx) / W;
      const nd = field[cur] + 1;
      for (let i = 0; i < 4; i++) {
        const nx = cx + DIRS[i][0];
        const ny = cy + DIRS[i][1];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (field[ni] !== -1) continue;
        if ((sp[this.map.terrain[ny][nx]] || 0) <= 0) continue;
        field[ni] = nd;
        queue[tail++] = ni;
      }
    }
    return field;
  }
}

// Bresenham over tiles, identical to the simulator's lineTiles().
function lineTiles(x0, y0, x1, y1) {
  const pts = [];
  let x = Math.floor(x0);
  let y = Math.floor(y0);
  const ex = Math.floor(x1);
  const ey = Math.floor(y1);
  const dx = Math.abs(ex - x);
  const dy = Math.abs(ey - y);
  const sx = x < ex ? 1 : -1;
  const sy = y < ey ? 1 : -1;
  let err = dx - dy;
  for (let guard = 0; guard < 200; guard++) {
    pts.push([x, y]);
    if (x === ex && y === ey) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
  }
  return pts;
}

const controller = {
  hello(h) {
    this.flow = null;      // FlowField cache (per match)
    this.units = {};       // per-unit state, keyed by unit id
    this.lastSeen = {};    // enemy id -> last sighting
    this.order = [];       // squad focus-fire priority list
    this.focusId = null;   // the target the squad is committed to
    this.roles = null;     // role per unit id, fixed after the draft
    this.contact = false;  // have we spotted the enemy yet?
    this.hasSupport = false;
    this.threat = {};      // enemy id -> damage it has done to us
    this.pathTiles = {};   // "x,y" -> tick an enemy last stood there
    this.hurtWin = [];     // damage taken per tick, last 60 ticks
    this.hurtByWin = [];   // per tick: who hit which of our units
    this.focus = null;     // the friendly gun under concentrated fire
    this.commitId = null;  // the target the squad has committed to
    this.rotatedId = null; // the MBT that has swapped out of the zone
    this.shell = null;     // the shell that is inbound, if any
    this.gunPos = null;    // where the gun that fired it stood
    this.lastHit = {};     // unit id -> { id, tick } of its last hit
    this.side = h && typeof h.side === "number" ? h.side : 0;
  },

  draft(h) {
    //  Roster under test: 100 points, 4 vehicles, 4 legal kinds.
    return ["mbt","mbt","aa","engineer"];
  },

  tick(obs) {
    const orders = [];
    const { me, enemies, map, hill, side, tick } = obs;
    if (!this.flow) this.flow = new FlowField(obs.rules, map);
    this.side = side;
    this.hill = hill;

    // Fog memory: remember what we saw, forget what is long gone.
    for (const e of enemies) {
      this.lastSeen[e.id] = {
        x: e.x, y: e.y, tick, kind: e.kind, hp: e.hp,
        maxHp: e.maxHp, air: !!e.air,
      };
    }
    for (const id of Object.keys(this.lastSeen)) {
      if (tick - this.lastSeen[id].tick > 90) {
        delete this.lastSeen[id];
      }
    }
    //  Observed damage is the only honest measure of who is hurting
    //  us. A target that has never hit us has not earned our volley,
    //  however cheap it is to kill.
    const myIds = new Set(obs.me.units.map((u) => u.id));
    let hurt = 0;
    const bucket = {};
    for (const ev of obs.events || []) {
      if (!ev || ev.type !== "hit" || ev.from < 0) continue;
      if (!myIds.has(ev.to)) continue;
      this.threat[ev.from] = (this.threat[ev.from] || 0) +
        (ev.dmg || 0);
      hurt += ev.dmg || 0;
      this.lastHit[ev.to] = { id: ev.from, tick };
      if (!bucket[ev.to]) bucket[ev.to] = {};
      bucket[ev.to][ev.from] =
        (bucket[ev.to][ev.from] || 0) + (ev.dmg || 0);
    }
    //  Who is hitting whom, over the last 60 ticks.
    this.hurtByWin.push(bucket);
    if (this.hurtByWin.length > 60) this.hurtByWin.shift();
    //  Damage taken per tick over a rolling window: the rate we
    //  are being worn down at.
    this.hurtWin.push(hurt);
    if (this.hurtWin.length > 60) this.hurtWin.shift();
    //  The gun of ours that is being worn down, and the one enemy
    //  doing it.
    this.focus = this.focusInfo(obs);
    this.rotateMbt(obs);
    //  A shell is inbound. The indirect gun announces itself:
    //  the shot event carries the shooter position, and the
    //  splash event that follows carries the landing tile.
    this.trackShell(obs);
    //  Ground the enemy has actually walked: the only place worth
    //  putting a mine.
    for (const e of enemies) {
      const k2 = Math.floor(e.x) + "," + Math.floor(e.y);
      this.pathTiles[k2] = tick;
    }

    this.assignRoles(obs);
    this.mineTiles = this.buildMineTiles(obs);
    if (enemies.length) this.contact = true;
    this.order = this.squadOrder(obs);

    for (const unit of me.units) {
      const st = this.stateFor(unit);
      st.role = this.roles[unit.id] || st.role;
      this.commandUnit(unit, st, obs, orders);
    }
    return orders;
  },

  //  ---- per-unit state, keyed by unit id
  // -------------------------------------
  stateFor(unit) {
    let st = this.units[unit.id];
    if (!st) {
      st = {
        id: unit.id,
        kind: unit.kind,
        role: ROLE_BY_KIND[unit.kind] || "anchor",
        mined: {},        // "x,y" -> true, tiles already mined
        startX: unit.x,
        // where we spawned: never mine our own doorstep
        startY: unit.y,
        lastMinesLeft: unit.minesLeft,
        lastMineTick: -9999,
        goal: null,
        targetId: null,
        pivoted: false,
        hurtWin: [],     // damage taken per tick, last 60 ticks
      };
      this.units[unit.id] = st;
    }
    const lost = st.hp - unit.hp;
    if (isFinite(lost) && lost > 0) {
      st.hurtWin.push(lost);
      if (st.hurtWin.length > 60) st.hurtWin.shift();
    }
    st.hp = unit.hp;
    return st;
  },

  //  The damage one of our shots does against this target, read
  //  from the rules: the target's armour class sets the multiplier.
  shotDamage(unit, e, obs) {
    const k = obs.rules.kinds[unit.kind];
    if (!k) return 0;
    const tk = obs.rules.kinds[e.kind];
    const armour = tk ? tk.armour : "light";
    if (armour === "air") {
      if (unit.kind === "artillery") return 0;
      return k.damage * (k.vsAir !== undefined ? k.vsAir : 0.5);
    }
    if (armour === "heavy") {
      const full = unit.kind === "mbt" || unit.kind === "artillery";
      return k.damage * (full ? 1 : 0.6);
    }
    return k.damage;
  },

  //  How many of our shots it takes to kill this target, with the
  //  best gun that can reach it. An attacker we cannot silence in
  //  a couple of volleys is not worth breaking the kill order for:
  //  chasing it costs the kills the squad already had lined up.
  shotsToKill(e, obs) {
    let best = Infinity;
    for (const u of obs.me.units) {
      const k = obs.rules.kinds[u.kind];
      if (!k) continue;
      if (this.dist(e, u) > k.range) continue;
      const d = this.shotDamage(u, e, obs);
      if (d <= 0) continue;
      const n = Math.ceil(e.hp / d);
      if (n < best) best = n;
    }
    return best;
  },

  //  ---- artillery: the shell we cannot see coming
  // --------------------------------------------------- The
  //  indirect gun stands further away than our sight, so we
  //  never see it. But it announces itself: the shot event
  //  carries the position of the gun that fired, and the splash
  //  event that follows carries the tile the shell landed on.
  //  The shell lands on the tile of the softest target the
  //  gunner can see, so that is where we look first.
  trackShell(obs) {
    if (!R4_SHELL) return;
    const ak = obs.rules.kinds.artillery;
    const range = ak ? ak.range : 11;
    const minR = ak ? ak.minRange : 4;
    for (const ev of obs.events || []) {
      if (!ev || ev.type !== "shot" || ev.from < 0) continue;
      let aim = null;
      let softest = Infinity;
      for (const u of obs.me.units) {
        if (u.air) continue;
        const d = Math.hypot(ev.x - u.x, ev.y - u.y);
        if (d > range || d < minR) continue;
        if (u.hp < softest) { softest = u.hp; aim = u; }
      }
      const tx = aim ? Math.floor(aim.x) : Math.floor(ev.x);
      const ty = aim ? Math.floor(aim.y) : Math.floor(ev.y);
      //  The flight time is the distance the shell has to cover,
      //  rounded, and the shell lands one tick after the one we
      //  see the shot on.
      const flight = Math.max(1, Math.round(Math.hypot(
        tx + 0.5 - ev.x, ty + 0.5 - ev.y)));
      this.shell = { x: tx + 0.5, y: ty + 0.5,
        land: obs.tick + flight - 1, from: ev.from };
      this.gunPos = { x: ev.x, y: ev.y };
    }
    if (this.shell && obs.tick >= this.shell.land) this.shell = null;
  },

  //  Where to run when a shell is inbound: as far from the
  //  landing tile as we can get, and inside the zone if we can,
  //  because the zone is the capture. A shell that lands next
  //  to a body still hits it, so the run has to start at once.
  dodgeGoal(unit, obs) {
    if (!R4_SHELL || !this.shell) return null;
    const s = this.shell;
    if (obs.tick >= s.land) return null;
    if (Math.hypot(unit.x - s.x, unit.y - s.y) > 1.5) return null;
    const here = { x: Math.floor(unit.x), y: Math.floor(unit.y) };
    const risk = this.laneRisk(obs);
    let best = null;
    let bestScore = -Infinity;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (dx === 0 && dy === 0) continue;
        const t = { x: here.x + dx, y: here.y + dy };
        const px = t.x + 0.5;
        const py = t.y + 0.5;
        const away = Math.hypot(px - s.x, py - s.y);
        if (away < 1.8) continue;
        if (!this.tileSafe(t, obs, risk, unit)) continue;
        let sc = away * 10;
        if (this.inZone({ x: px, y: py }, this.hill)) sc += 25;
        sc -= Math.hypot(px - unit.x, py - unit.y) * 3;
        if (sc > bestScore) { bestScore = sc; best = t; }
      }
    }
    return best;
  },

  //  The lights out of the focus. An enemy that picks the
  //  softest target in the zone shoots our light gun first, and
  //  that is how the qwen cells were lost: our aa was dead by
  //  t168 and the end game was decided by one volley. The light
  //  gun works a tile behind our own line instead: it keeps its
  //  range, the enemy has to come through our bodies to reach
  //  it, and our heavy guns stay in the zone to hold the hill.
  kiteGoal(unit, st, obs) {
    if (!R4_LIGHTS) return null;
    if (st.role !== "gunner") return null;
    let enemyInZone = false;
    for (const e of obs.enemies) {
      if (!e.air && this.inZone(e, this.hill)) {
        enemyInZone = true;
        break;
      }
    }
    if (!enemyInZone) return null;
    if (this.captureWinnable(obs)) return null;
    const z = this.hill;
    const post = this.side === 0 ? z.x - 1 : z.x + z.w;
    const t = this.nearestPassable(obs, post, z.y + 3);
    if (!t) return null;
    return { x: t.x, y: t.y };
  },

  //  ---- formation slots
  // ------------------------------------------------------
  slots() {
    const z = this.hill;
    const front = this.side === 0 ? z.x + z.w - 1 : z.x;
    const back = this.side === 0 ? z.x + 1 : z.x + z.w - 2;
    const midY = z.y + 1;
    const lowY = z.y + 3;
    const inX = this.side === 0 ? front - 1 : front + 1;
    return {
      front: front,
      back: back,
      anchor: { x: front, y: midY },
      gunner: { x: front, y: lowY },
      second: { x: front, y: z.y },
      support: { x: back, y: midY + 1 },
      rear: { x: back, y: lowY },
      flank: { x: inX, y: z.y + 2 },
      pivot: { x: inX, y: midY },
      retreat: { x: inX, y: midY + 1 },
    };
  },

  inZone(p, z) {
    return p.x >= z.x && p.x < z.x + z.w && p.y >= z.y &&
      p.y < z.y + z.h;
  },

  dist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  },

  anchorPos() {
    const s = this.slots();
    return { x: s.anchor.x + 0.5, y: s.anchor.y + 0.5 };
  },

  tileDist(unit, tile) {
    return Math.hypot(unit.x - (tile.x + 0.5), unit.y -
      (tile.y + 0.5));
  },

  //  ---- squad focus fire
  // ----------------------------------------------------- One
  // priority list per tick. Every gun shoots the best target it can
  // actually reach, so the damage concentrates instead of splitting.
//  ---- v2: the volley, the shield, the rotation
  //  ------------------------------------------------- A squad
  //  that picks its target by score alone splits its fire: it
  //  chases the target it likes best, not the one it can all
  //  shoot. The volley is the damage the squad can actually land
  //  right now, so the target everybody can hit is the one
  //  everybody hits.
  volleyFor(e, obs) {
    if (!R4_VOLLEY) return 0;
    let v = 0;
    for (const u of obs.me.units) {
      const k = obs.rules.kinds[u.kind];
      if (!k) continue;
      if (this.dist(e, u) > k.range) continue;
      if (!this.laneClear(u, e, obs)) continue;
      if (this.laneUnitBlocker(u, e, obs)) continue;
      const d = this.shotDamage(u, e, obs);
      if (d <= 0) continue;
      v += d;
    }
    return v;
  },

  //  The first body that would intercept a shot. Our own units
  //  block our guns exactly as the enemy's block ours, and the
  //  shot comes back at the body that stood in the way.
  laneUnitBlocker(shooter, target, obs) {
    const pts = lineTiles(shooter.x, shooter.y, target.x, target.y);
    for (let i = 1; i < pts.length; i++) {
      const tx = pts[i][0];
      const ty = pts[i][1];
      for (const u of obs.me.units) {
        if (u.id === shooter.id || u.id === target.id) continue;
        if (u.air) continue;
        if (Math.floor(u.x) === tx && Math.floor(u.y) === ty) {
          return u;
        }
      }
    }
    return null;
  },

  //  Does this body of ours stand in a lane to the target?
  blocksLane(unit, target, obs) {
    for (const g of obs.me.units) {
      if (g.id === unit.id) continue;
      const k = obs.rules.kinds[g.kind];
      if (!k) continue;
      if (this.dist(target, g) > k.range) continue;
      if (!this.laneClear(g, target, obs)) continue;
      const pts = lineTiles(g.x, g.y, target.x, target.y);
      for (let i = 1; i < pts.length; i++) {
        if (pts[i][0] === Math.floor(unit.x) &&
            pts[i][1] === Math.floor(unit.y)) return true;
      }
    }
    return false;
  },

  //  The tile is in a lane to the target: a gun would hit us.
  laneTileBusy(tile, target, obs, unit) {
    for (const g of obs.me.units) {
      if (g.id === unit.id) continue;
      const k = obs.rules.kinds[g.kind];
      if (!k) continue;
      if (this.dist(target, g) > k.range) continue;
      if (!this.laneClear(g, target, obs)) continue;
      const pts = lineTiles(g.x, g.y, target.x, target.y);
      for (let i = 1; i < pts.length; i++) {
        if (pts[i][0] === tile.x && pts[i][1] === tile.y) return true;
      }
    }
    return false;
  },

  enemyOnTile(tile, obs) {
    for (const e of obs.enemies) {
      if (Math.floor(e.x) === tile.x && Math.floor(e.y) === tile.y) {
        return true;
      }
    }
    return false;
  },

  //  The target the squad has committed to.
  commitTarget(obs) {
    if (this.commitId === null) return null;
    for (const e of obs.enemies) if (e.id === this.commitId) return e;
    return null;
  },

  //  Step out of the way. One tile aside, in the zone if we can,
  //  and the step is kept while the enemy still stands on our
  //  tile, so the body does not march back and forth.
  unshieldGoal(unit, obs) {
    const st = this.stateFor(unit);
    const here = { x: Math.floor(unit.x), y: Math.floor(unit.y) };
    const t = this.commitTarget(obs);
    const blocks = t ? this.blocksLane(unit, t, obs) : false;
    const onEnemy = this.enemyOnTile(here, obs);
    if (!blocks && !onEnemy) {
      st.aside = null;
      return null;
    }
    const risk = this.laneRisk(obs);
    if (st.aside && this.tileSafe(st.aside, obs, risk, unit)) {
      return st.aside;
    }
    let best = null;
    let bestScore = -Infinity;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const tile = { x: here.x + dx, y: here.y + dy };
        if (tile.x < 0 || tile.y < 0) continue;
        if (tile.x >= obs.map.w || tile.y >= obs.map.h) continue;
        if (this.enemyOnTile(tile, obs)) continue;
        if (!this.tileSafe(tile, obs, risk, unit)) continue;
        if (blocks && t && this.laneTileBusy(tile, t, obs, unit)) {
          continue;
        }
        const c = { x: tile.x + 0.5, y: tile.y + 0.5 };
        let sc = 0;
        if (this.inZone(c, this.hill)) sc += 30;
        if (t && this.dist(c, t) <= 7) sc += 10;
        if (tile.x < here.x) sc += 4;
        sc -= Math.abs(dx) + Math.abs(dy);
        if (sc > bestScore) { bestScore = sc; best = tile; }
      }
    }
    if (best) st.aside = best;
    return best;
  },

  //  Swap the MBT that is being worn down out of the zone and
  //  leave the healthy one holding it. The enemy's focus stays on
  //  the body in the zone; the one outside keeps its gun on the
  //  fight from a post that is still in range of the front.
  rotateMbt(obs) {
    if (!R4_ROTATE) { this.rotatedId = null; return; }
    const mbts = obs.me.units.filter((u) => u.kind === "mbt");
    if (mbts.length < 2) { this.rotatedId = null; return; }
    const frac = (u) => u.hp / u.maxHp;
    const rotated = mbts.find((u) => u.id === this.rotatedId);
    if (rotated) {
      const holder = mbts.find((u) => u.id !== rotated.id);
      if (holder && frac(holder) < frac(rotated)) {
        this.rotatedId = null;
      }
      return;
    }
    const f = this.focus;
    let hurt = null;
    if (f && f.unit && f.unit.kind === "mbt") {
      hurt = f.unit;
    } else {
      //  No clear focus: a badly worn MBT is the one the enemy is
      //  working on, and the healthy one should hold the zone.
      const sorted = mbts.slice().sort((a, b) => frac(a) - frac(b));
      if (frac(sorted[0]) < 0.45 && frac(sorted[1]) > 0.75) {
        hurt = sorted[0];
      }
    }
    if (!hurt) return;
    if (frac(hurt) >= 0.6) return;
    this.rotatedId = hurt.id;
  },
  squadOrder(obs) {
    const scored = [];
    for (const e of obs.enemies) {
      scored.push({
        e, s: this.targetScore(e, obs),
        v: this.volleyFor(e, obs),
      });
    }
    scored.sort((a, b) => (b.v - a.v) || (b.s - a.s));
    const best = scored.length ? scored[0] : null;
    //  Commit until dead, but commit to the target the squad can
    //  actually shoot. A score says which target is worth having;
    //  the volley says which target this squad can put together,
    //  and only the second one can be finished. The commit is
    //  re-checked every tick and held while its volley stays
    //  within reach of the best one, so the squad finishes what it
    //  started on instead of flickering between two targets.
    const cur = this.commitId === null ? null
      : scored.find((x) => x.e.id === this.commitId);
    if (R4_COMMIT && cur && best &&
        this.anyoneCanReach(cur.e, obs) &&
        cur.v > 0 && cur.v >= best.v * 0.7) {
      const keep = scored.splice(scored.indexOf(cur), 1)[0];
      scored.unshift(keep);
    } else if (best) {
      this.commitId = best.e.id;
    }
    this.focusId = scored.length ? scored[0].e.id : null;
    return scored.map((x) => x.e);
  },

  anyoneCanReach(enemy, obs) {
    for (const u of obs.me.units) {
      const k = obs.rules.kinds[u.kind];
      if (!k) continue;
      if (this.dist(enemy, u) <= k.range) return true;
    }
    return false;
  },

  targetScore(e, obs) {
    const dps = ENEMY_DPS[e.kind] !== undefined
      ? ENEMY_DPS[e.kind] : 0.3;
    const hpFrac = e.maxHp ? e.hp / e.maxHp : 1;
    //  Finish the wounded, then take the closest, then the target
    //  whose death buys the most damage per hit point it costs us to
    //  kill.
    let s = 22 * (1 - hpFrac);
    s += 18 / (1 + this.distTo(e));
    s += (120 * dps) / Math.max(1, e.hp);
    //  A proven killer outranks a cheap kill.
    s += 0.8 * (this.threat[e.id] || 0);
    //  Answer the fire that is killing one of our guns, but only
    //  that fire: the one attacker that is actually wearing the
    //  gun down, and only when we can shoot it at all. A wider
    //  rule reorders the kill order on games the doctrine already
    //  wins, which is a trade, not a fix.
    const f = this.focus;
    if (f && e.id === f.top && this.anyoneCanReach(e, obs) &&
        this.shotsToKill(e, obs) <= 2) {
      s += 80 * f.share;
    }
    if (e.air) s += 30;
    // a target that is menacing our soft units is a priority
    for (const m of obs.me.units) {
      if (m.kind !== "support" && m.kind !== "engineer") continue;
      if (this.dist(e, m) < 4) { s += 12; break; }
    }
    return s;
  },

  //  Distance from the anchor, so every unit ranks the targets the
  //  same way and the guns concentrate on one of them.
  distTo(e) {
    const a = this.anchorPos();
    return Math.hypot(e.x - a.x, e.y - a.y);
  },

  selectTarget(unit, obs) {
    const kind = obs.rules.kinds[unit.kind];
    if (!kind) return null;
    const isAA = unit.kind === "aa";
    for (const e of this.order) {
      if (e.air && !isAA) continue;   // only aa is worth air
      if (this.dist(e, unit) > kind.range) continue;
      if (!this.laneClear(unit, e, obs)) continue;
      //  Never shoot through one of our own bodies: the shot comes
      //  back at whichever of us stood in the way.
      if (R4_UNSHIELD && this.laneUnitBlocker(unit, e, obs)) continue;
      return e;
    }
    return null;
  },

  //  ---- roles: fixed once per match, from the draft order
  // ---------------------------------------------------------
  assignRoles(obs) {
    if (this.roles) return this.roles;
    this.roles = {};
    this.hasSupport = false;
    const units = obs.me.units.slice().sort((a, b) => a.id - b.id);
    let mbtN = 0;
    for (const u of units) {
      let role = "scout";
      if (u.kind === "mbt") {
        role = mbtN++ === 0 ? "anchor" : "second";
      } else if (u.kind === "aa") {
        role = "gunner";
      } else if (u.kind === "engineer") {
        role = "miner";
      } else if (u.kind === "support") {
        role = "support";
        this.hasSupport = true;
      }
      this.roles[u.id] = role;
    }
    return this.roles;
  },

  //  Effective damage per tick a squad can land on heavy armour.
  //  Used only to decide whether the anchor should give ground.
  volleyDps(units, obs) {
    let v = 0;
    for (const u of units) {
      const k = obs.rules.kinds[u.kind];
      if (!k) continue;
      const soft = k.armour === "heavy" &&
        u.kind !== "mbt" && u.kind !== "artillery";
      v += (k.damage * (soft ? 0.6 : 1)) / k.cooldown;
    }
    return v;
  },

  //  A wounded ally the support could heal right now. Healing and
  //  shooting share one cooldown, so the support must not shoot
  //  while a heal is on the table.
  healTarget(unit, obs) {
    for (const m of obs.me.units) {
      if (m.id === unit.id || m.hp <= 0) continue;
      if (m.hp >= m.maxHp) continue;
      if (this.dist(m, unit) <= 3) return m;
    }
    return null;
  },

  //  The forward scout screens two tiles ahead of the anchor until
  // it sees the enemy, then falls back beside the squad.
  scoutGoal(unit, st, obs) {
    const s = this.slots();
    if (this.contact) return s.flank;
    const ahead = this.side === 0 ? s.front + 2 : s.front - 2;
    const t = this.nearestPassable(obs, ahead, s.anchor.y);
    return t || s.flank;
  },

  //  Closest passable tile to a point: the screen slot.
  nearestPassable(obs, x, y) {
    const sp = obs.rules.terrainSpeed;
    for (let r = 0; r <= 3; r++) {
      let best = null;
      let bestD = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0) continue;
          if (nx >= obs.map.w || ny >= obs.map.h) continue;
          if ((sp[obs.map.terrain[ny][nx]] || 0) <= 0) continue;
          const d = dx * dx + dy * dy;
          if (d < bestD) { bestD = d; best = { x: nx, y: ny }; }
        }
      }
      if (best) return best;
    }
    return null;
  },

  //  ---- per-unit command
  // -----------------------------------------------------
  commandUnit(unit, st, obs, orders) {
    const target = this.selectTarget(unit, obs);
    st.targetId = target ? target.id : null;

    if (target && unit.cooldown <= 0 && unit.stun <= 0) {
      //  The support shares one cooldown between healing and
      //  shooting, so it never shoots while a heal is available.
      const busy = unit.kind === "support" &&
        this.healTarget(unit, obs);
      if (!busy) orders.push({ id: unit.id, fire: target.id });
    }

    // Engineer: notice when a mine actually went down.
    if (st.role === "miner") {
      if (unit.minesLeft < st.lastMinesLeft) {
        st.lastMineTick = obs.tick;
        st.mined[Math.floor(unit.x) + "," + Math.floor(unit.y)] =
          true;
      }
      st.lastMinesLeft = unit.minesLeft;
      if (this.canLayMine(unit, st, obs)) {
        orders.push({ id: unit.id, mine: true });
      }
    }

    const goal = this.goalFor(unit, st, obs);
    st.goal = goal;
    if (!goal) {
      orders.push({ id: unit.id, hold: true });
      return;
    }
    const tx = Math.floor(unit.x);
    const ty = Math.floor(unit.y);
    if (tx === goal.x && ty === goal.y) {
      orders.push({ id: unit.id, hold: true });
      return;
    }
    const step = this.nextStep(unit, obs, goal);
    if (step) {
      orders.push({ id: unit.id, move: [step.x + 0.5, step.y + 0.5] }
        );
    } else {
      //  No step the simulator can take: hold still. Asking for a
      //  move it cannot make is what walks a gun out of the zone.
      orders.push({ id: unit.id, hold: true });
    }
  },
  goalFor(unit, st, obs) {
    const slots = this.slots();
    //  A shell is inbound: nothing else matters this tick.
    const dodge = this.dodgeGoal(unit, obs);
    if (dodge) return this.cohesionGoal(unit, obs, dodge);
    //  A body of ours in the way of our own shot steps aside.
    if (R4_UNSHIELD) {
      const aside = this.unshieldGoal(unit, obs);
      if (aside) return this.cohesionGoal(unit, obs, aside);
    }
    //  The MBT that is being worn down works from a post behind
    //  our line: the enemy keeps its focus on the body holding
    //  the zone, and this one still reaches the front.
    if (R4_ROTATE && this.rotatedId === unit.id &&
        unit.kind === "mbt") {
      const post = this.side === 0
        ? { x: this.hill.x - 2, y: this.hill.y }
        : { x: this.hill.x + this.hill.w + 1, y: this.hill.y };
      const t = this.nearestPassable(obs, post.x, post.y);
      if (t) return this.cohesionGoal(unit, obs, t);
    }
    const so = this.standoffGoal(unit, st, obs);
    if (so) return this.cohesionGoal(unit, obs, so);
    const kite = this.kiteGoal(unit, st, obs);
    if (kite) return this.cohesionGoal(unit, obs, kite);
    let goal = null;
    switch (st.role) {
      case "miner": goal = this.minerGoal(unit, st, obs); break;
      case "support": goal = this.supportGoal(unit, st, obs); break;
      case "scout": goal = this.scoutGoal(unit, st, obs); break;
      case "gunner": goal = slots.gunner; break;
      case "second": goal = slots.second; break;
      default: goal = this.anchorGoal(unit, st, obs); break;
    }
    //  The slot we want is the tile the enemy is standing on:
    //  step off it rather than fight for the tile.
    if (goal && this.enemyOnTile(goal, obs)) {
      const aside = this.unshieldGoal(unit, obs);
      if (aside) return this.cohesionGoal(unit, obs, aside);
    }
    return this.cohesionGoal(unit, obs, goal);
  },

  //  A gun that has drifted out of the squad's reach is no use to
  //  the squad: it cannot be covered and it cannot cover. It comes
  //  back, unless the hill is already won, because then the hill
  //  and not the fight is the game.
  cohesionGoal(unit, obs, goal) {
    if (!goal || !this.isGun(unit)) return goal;
    const anchor = this.anchorUnit(obs);
    if (!anchor) return goal;
    if (this.dist(unit, anchor) <= 7) return goal;
    if (this.captureWinnable(obs)) return goal;
    const back = this.tileNear(obs, anchor, unit);
    return back || goal;
  },

  anchorUnit(obs) {
    for (const u of obs.me.units) {
      if (this.roles[u.id] === "anchor") return u;
    }
    return null;
  },

  anchorGoal(unit, st, obs) {
    const slots = this.slots();
    if (unit.hp / unit.maxHp < 0.7) {
      //  Fall back beside the support so the heal lands, and stay
      //  inside the zone so the capture keeps ticking.
      const support = obs.me.units.find(
        (u) => u.kind === "support" && u.hp > 0);
      if (support) {
        const t = this.tileNear(obs, support, unit);
        if (t) return t;
      }
      return slots.pivot;
    }
    //  If they out-gun us, give up the front tile but stay in the
    //  zone. Sticky, so the anchor does not shuffle back and forth.
    const ev = this.volleyDps(obs.enemies, obs);
    const ov = this.volleyDps(obs.me.units, obs);
    if (st.pivoted) {
      if (ev < ov * 0.9) st.pivoted = false;
    } else if (ev > ov * 1.15) {
      st.pivoted = true;
    }
    if (st.pivoted) return slots.pivot;
    return slots.anchor;
  },

  supportGoal(unit, st, obs) {
    const slots = this.slots();
    let worst = null;
    for (const m of obs.me.units) {
      if (m.id === unit.id || m.hp <= 0) continue;
      const f = m.hp / m.maxHp;
      if (!worst || f < worst.f) worst = { m, f };
    }
    if (worst && this.dist(worst.m, unit) > 3) {
      // Only follow a wounded ally that is still on the hill: the
      // support is worth more as a second capturer inside the zone.
      if (this.inZone(worst.m, this.hill)) {
        const t = this.tileNear(obs, worst.m, unit);
        if (t) return t;
      }
    }
    return slots.support;
  },

  //  A free tile next to an ally: inside the zone if possible, never
  //  on top of one of our own units.
  tileNear(obs, ally, unit) {
    const z = this.hill;
    const ax = Math.floor(ally.x);
    const ay = Math.floor(ally.y);
    let best = null;
    let bestScore = -Infinity;
    for (const [dx, dy] of DIRS) {
      const nx = ax + dx;
      const ny = ay + dy;
      if (nx < 0 || ny < 0) continue;
      if (nx >= obs.map.w || ny >= obs.map.h) continue;
      const sp = obs.rules.terrainSpeed;
      if ((sp[obs.map.terrain[ny][nx]] || 0) <= 0) continue;
      let s = 0;
      if (this.inZone({ x: nx + 0.5, y: ny + 0.5 }, z)) s += 10;
      s -= Math.abs(nx + 0.5 - (z.x + z.w / 2));
      for (const m of obs.me.units) {
        if (m.id === unit.id) continue;
        if (Math.floor(m.x) === nx && Math.floor(m.y) === ny) s -=
          100;
      }
      if (s > bestScore) { bestScore = s; best = { x: nx, y: ny }; }
    }
    return best;
  },

  //  ---- engineer
  // ------------------------------------------------------- The
  // miner is a decoy and a mine layer. It holds the rear of the
  // zone, behind the guns, so their lanes stay clear, and it drops
  // mines only on ground the enemy has actually walked: a mine on
  // untouched ground never fires.
  minerGoal(unit, st, obs) {
    //  While the enemy's heavies hold the zone, the miner keeps
    //  out of it: the zone is where their guns point, and the
    //  miner is the softest body we have.
    if (R4_ENGZONE) {
      let heavyInZone = false;
      for (const e of obs.enemies) {
        if (e.kind === "mbt" && this.inZone(e, this.hill)) {
          heavyInZone = true;
          break;
        }
      }
      if (heavyInZone) {
        const post = this.side === 0
          ? { x: this.hill.x - 2, y: this.hill.y + 2 }
          : { x: this.hill.x + this.hill.w + 1, y: this.hill.y + 2 };
        const t = this.nearestPassable(obs, post.x, post.y);
        if (t) return t;
      }
    }
    const slots = this.slots();
    if (unit.minesLeft <= 0) {
      //  Out of mines: become a second capturer in the zone.
      return this.hasSupport ? slots.rear : slots.support;
    }
    const risk = this.laneRisk(obs);
    const here = { x: Math.floor(unit.x), y: Math.floor(unit.y) };
    const hk = here.x + "," + here.y;
    //  Stand on walked ground if we can: that is the only tile a
    //  mine can go off on.
    if (this.pathTiles[hk] && !st.mined[hk] &&
        this.tileSafe(here, obs, risk, unit)) {
      return here;
    }
    //  Otherwise go and stand on ground the enemy is still using. A
    //  mine on their own path is worth more than a mine on ground
    //  nobody trodden: they walk it again and again. Once the mine
    //  is down we step off it, so the mine is armed and free.
    const t = this.mineTile(unit, st, obs);
    if (t) return t;
    //  Otherwise hold the rear of the zone. It is inside the capture
    //  area and behind the guns, so their lanes stay clear and the
    //  miner absorbs fire that would otherwise go into the heavies.
    const home = slots.support;
    if (this.tileSafe(home, obs, risk, unit)) return home;
    const alt = this.safeZoneTile(unit, obs, risk);
    return alt || home;
  },

  //  The tile worth a mine: the freshest ground an enemy has walked,
  //  free of bodies, safe for our lanes and close enough to walk to.
  //  Inside the zone first: that is where the fight happens.
  mineTile(unit, st, obs) {
    const risk = this.laneRisk(obs);
    const z = this.hill;
    let best = null;
    let bestScore = Infinity;
    for (const key of Object.keys(this.pathTiles)) {
      const age = obs.tick - this.pathTiles[key];
      if (age > 120) continue;
      const parts = key.split(",");
      const t = { x: parseInt(parts[0], 10),
        y: parseInt(parts[1], 10) };
      if (!isFinite(t.x) || !isFinite(t.y)) continue;
      if (st.mined[key]) continue;
      if (!this.tileFree(t, obs, unit)) continue;
      if (!this.tileClear(t, obs)) continue;
      if (!this.tileSafe(t, obs, risk, unit)) continue;
      const d = this.tileDist(unit, t);
      if (d > 4) continue;
      const inside = this.inZone(t, z) ? 0 : 1;
      const score = inside * 1000 + age + d;
      if (score < bestScore) { bestScore = score; best = t; }
    }
    return best;
  },

  //  A tile no body stands on, theirs included.
  tileClear(t, obs) {
    for (const e of obs.enemies) {
      if (e.air) continue;
      if (Math.floor(e.x) === t.x && Math.floor(e.y) === t.y) {
        return false;
      }
    }
    return true;
  },

  //  ---- lane discipline
  // ------------------------------------------------------
  //  The tiles a friendly body would steal from one of my guns.
  //  A lane is the Bresenham line of the simulator itself, so this
  //  is the same test the shot uses, run on tiles instead of units.
  laneRisk(obs) {
    const risk = new Set();
    for (const u of obs.me.units) {
      if (!this.isGun(u)) continue;
      const fx = Math.floor(u.x);
      const fy = Math.floor(u.y);
      for (const e of obs.enemies) {
        if (e.air) continue;
        const pts = lineTiles(fx, fy, Math.floor(e.x),
          Math.floor(e.y));
        for (let i = 1; i < pts.length; i++) {
          risk.add(pts[i][0] + "," + pts[i][1]);
        }
      }
    }
    return risk;
  },

  isGun(u) {
    return u.kind === "mbt" || u.kind === "aa" ||
      u.kind === "artillery";
  },

  //  A tile a soft unit may stand on: passable, empty, and not in
  //  any of my guns' lanes.
  tileSafe(t, obs, risk, unit) {
    if (t.x < 0 || t.y < 0) return false;
    if (t.x >= obs.map.w || t.y >= obs.map.h) return false;
    const sp = obs.rules.terrainSpeed;
    if ((sp[obs.map.terrain[t.y][t.x]] || 0) <= 0) return false;
    if (risk.has(t.x + "," + t.y)) return false;
    for (const m of obs.me.units) {
      if (m.id === unit.id) continue;
      if (Math.floor(m.x) === t.x && Math.floor(m.y) === t.y) {
        return false;
      }
    }
    return true;
  },

  //  Nearest tile inside the zone that steals no lane.
  safeZoneTile(unit, obs, risk) {
    const z = obs.hill;
    let best = null;
    let bestD = Infinity;
    for (let y = z.y; y < z.y + z.h; y++) {
      for (let x = z.x; x < z.x + z.w; x++) {
        const t = { x, y };
        if (!this.tileSafe(t, obs, risk, unit)) continue;
        const d = this.tileDist(unit, t);
        if (d < bestD) { bestD = d; best = t; }
      }
    }
    return best;
  },


  canLayMine(unit, st, obs) {
    if (!this.mineReady(unit, st, obs)) return false;
    //  Only mine ground the enemy has actually walked. A mine on
    //  untouched ground never fires, and the march tiles are crossed
    //  long before the miner can reach them.
    const k = Math.floor(unit.x) + "," + Math.floor(unit.y);
    if (!this.pathTiles[k]) return false;
    return obs.tick - this.pathTiles[k] <= 120;
  },

  nearestEnemyDist(obs, unit) {
    let best = Infinity;
    for (const e of obs.enemies) {
      if (e.air) continue;
      const d = this.dist(e, unit);
      if (d < best) best = d;
    }
    return best;
  },

  mineReady(unit, st, obs) {
    const k = obs.rules.kinds.engineer;
    const cd = (k && k.mineCooldown) || 100;
    return unit.minesLeft > 0 && obs.tick - st.lastMineTick >= cd;
  },

  //  ---- the capture race
  // ------------------------------------------------------
  //  Can the hill be won by standing on it? Capture only ticks
  //  while we are in the zone and no enemy ground unit is, so the
  //  race is: capture still needed, against the life of the best
  // capturer under the fire that is actually coming in.
  captureWinnable(obs) {
    const z = obs.hill;
    const cap = (z.capture && z.capture[this.side]) || 0;
    const target = z.target || obs.rules.captureTarget || 1000;
    const need = target - cap;
    if (need <= 0) return true;
    for (const e of obs.enemies) {
      if (!e.air && this.inZone(e, z)) return false;
    }
    //  The capturers on the hill, weakest first: the enemy's fire
    //  lands on one body at a time.
    const caps = [];
    for (const u of obs.me.units) {
      if (u.air) continue;
      if (!this.inZone(u, z)) continue;
      caps.push({ hp: u.hp });
    }
    if (!caps.length) return false;
    const dps = this.enemyRate(obs);
    if (dps <= 0.01) return true;
    caps.sort((a, b) => a.hp - b.hp);
    //  Integrate the capture. It runs at the number of capturers
    //  alive and it falls by one every time one of them is killed,
    //  so the best capturer's life is not the answer: the rate at
    //  which we lose capture is what decides it.
    let alive = caps.length;
    let gained = 0;
    for (const c of caps) {
      gained += alive * (c.hp / dps);
      if (gained >= need) return true;
      alive--;
    }
    return false;
  },

  //  The rate we are being worn down at, over the last 60 ticks.
  incomingDps() {
    const w = this.hurtWin || [];
    if (!w.length) return 0;
    let s = 0;
    for (const v of w) s += v;
    return s / w.length;
  },

  //  The rate this one unit is being worn down at. The enemy puts
  //  its fire on one body at a time, so this is the rate that body
  //  dies at, and the window is short enough not to dilute a fresh
  //  fire.
  unitDps(st, obs) {
    if (!st || !st.hurtWin || !st.hurtWin.length) return 0;
    let s = 0;
    for (const v of st.hurtWin) s += v;
    const span = Math.min(60, obs.tick + 1);
    return s / Math.max(1, span);
  },

  //  The rate the enemy is landing its fire at, right now.
  enemyRate(obs) {
    let best = 0;
    for (const u of obs.me.units) {
      const d = this.unitDps(this.units[u.id], obs);
      if (d > best) best = d;
    }
    if (best > 0.01) return best;
    return this.incomingDps();
  },

  //  Damage taken by one of our units, per attacker, over the
  //  window.
  hurtOn(unitId) {
    const acc = {};
    for (const bucket of this.hurtByWin) {
      const m = bucket[unitId];
      if (!m) continue;
      for (const k of Object.keys(m)) {
        acc[k] = (acc[k] || 0) + m[k];
      }
    }
    return acc;
  },

  //  The gun of ours that the enemy is concentrating on, and the
  //  one enemy doing it. The test is loose on purpose: what matters
  //  is that one gun of ours is taking the fire, and that the fire
  //  is on it rather than spread over the squad.
  focusInfo(obs) {
    let unit = null;
    let dmg = 0;
    let by = null;
    let second = 0;
    for (const u of obs.me.units) {
      const f = this.hurtOn(u.id);
      let s = 0;
      for (const k of Object.keys(f)) s += f[k];
      if (s > dmg) { second = dmg; dmg = s; unit = u; by = f; }
      else if (s > second) { second = s; }
    }
    if (!unit || dmg < 25) return null;
    if (dmg < second * 1.2) return null;
    if (!this.isGun(unit)) return null;
    let top = null;
    let topD = 0;
    for (const k of Object.keys(by)) {
      if (by[k] > topD) { topD = by[k]; top = Number(k); }
    }
    if (!top) return null;
    return {
      unit: unit, dmg: dmg, by: by, top: top, share: topD / dmg,
    };
  },

  //  The enemy that hit this unit recently, if it is still in sight.
  lastAttacker(unit, obs) {
    const h = this.lastHit[unit.id];
    if (!h) return null;
    if (obs.tick - h.tick > 60) return null;
    for (const e of obs.enemies) {
      if (e.id === h.id) return e;
    }
    return null;
  },

  //  ---- the standoff
  //  A gun that is being hit by an enemy it cannot shoot must not
  //  hold its slot and die slowly. It closes the gap instead, from
  //  inside the zone when it can, so the capture keeps ticking.
  //  Holding the hill is still right when the capture race is
  //  already won: then the hill, not the fight is the game.
  standoffGoal(unit, st, obs) {
    if (!this.isGun(unit)) return null;
    const e = this.lastAttacker(unit, obs);
    if (!e) {
      st.stand = null;
      return null;
    }
    const k = obs.rules.kinds[unit.kind];
    if (!k) return null;
    if (this.captureWinnable(obs)) {
      st.stand = null;
      return null;
    }
    if (st.stand) return st.stand;
    if (this.dist(e, unit) <= k.range) return null;
    const t = this.closeTile(unit, e, obs);
    st.stand = t;
    return t;
  },

  //  The tile that puts the attacker inside our range, inside the
  //  zone so the capture keeps running.
  closeTile(unit, e, obs) {
    const k = obs.rules.kinds[unit.kind];
    const z = obs.hill;
    let best = null;
    let bestD = Infinity;
    for (let y = z.y; y < z.y + z.h; y++) {
      for (let x = z.x; x < z.x + z.w; x++) {
        const t = { x, y };
        if (!this.tileFree(t, obs, unit)) continue;
        const d = this.dist({ x: x + 0.5, y: y + 0.5 }, e);
        if (d > k.range) continue;
        if (d < bestD) { bestD = d; best = t; }
      }
    }
    return best;
  },

  //  A tile we can stand on: passable, and nobody else is on it.
  tileFree(t, obs, unit) {
    if (t.x < 0 || t.y < 0) return false;
    if (t.x >= obs.map.w || t.y >= obs.map.h) return false;
    const sp = obs.rules.terrainSpeed;
    if ((sp[obs.map.terrain[t.y][t.x]] || 0) <= 0) return false;
    for (const m of obs.me.units) {
      if (m.id === unit.id) continue;
      if (Math.floor(m.x) === t.x && Math.floor(m.y) === t.y) {
        return false;
      }
    }
    return true;
  },

  //  ---- firing lanes
  // ---------------------------------------------------------
  //  The observation rounds unit positions to three decimals, so a
  //  unit standing at 20.9997 is seen at 21.000 and is really on
  //  the tile below the one we read. Every tile a unit can really
  //  be on has to be checked, or our shots go into our own troops.
  candTiles(u) {
    const tx = Math.floor(u.x);
    const ty = Math.floor(u.y);
    const out = [[tx, ty]];
    if (u.x === tx) out.push([tx - 1, ty]);
    if (u.y === ty) out.push([tx, ty - 1]);
    return out;
  },

  //  Every tile one of our units can really be on, rebuilt once a
  //  tick so the lane test stays cheap.
  buildMineTiles(obs) {
    const out = [];
    for (const u of obs.me.units) {
      if (u.air) continue;
      for (const t of this.candTiles(u)) {
        out.push({ id: u.id, x: t[0], y: t[1] });
      }
    }
    return out;
  },

  laneClear(shooter, target, obs) {
    if (target.air) return true;   // air ignores lanes
    const terrain = obs.map.terrain;
    const terr = obs.rules.terrain;
    const mine = this.mineTiles || [];
    const from = this.candTiles(shooter);
    const to = this.candTiles(target);
    for (const s of from) {
      for (const t of to) {
        const pts = lineTiles(s[0], s[1], t[0], t[1]);
        for (let i = 1; i < pts.length; i++) {
          const tx = pts[i][0];
          const ty = pts[i][1];
          const row = terrain[ty];
          if (!row) continue;
          const cls = row[tx];
          const ter = terr[cls];
          if (ter && ter.blocksShot) return false;
          for (const m of mine) {
            if (m.id === shooter.id || m.id === target.id) continue;
            if (m.x === tx && m.y === ty) return false;
          }
        }
      }
    }
    return true;
  },

  //  ---- movement
  // -------------------------------------------------------------
  nextStep(unit, obs, goal) {
    if (unit.air) return goal;
    const field = this.flow.get(goal.x, goal.y);
    if (!field) return null;
    const W = obs.map.w;
    const H = obs.map.h;
    const cx = Math.min(W - 1, Math.max(0, Math.floor(unit.x)));
    const cy = Math.min(H - 1, Math.max(0, Math.floor(unit.y)));
    const cands = [];
    for (let i = 0; i < 4; i++) {
      const nx = cx + DIRS[i][0];
      const ny = cy + DIRS[i][1];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const d = field[ny * W + nx];
      if (d < 0) continue;
      cands.push({ x: nx, y: ny, d: d });
    }
    cands.sort((a, b) => a.d - b.d);
    //  Take the best step the simulator can actually make. The sim
    //  refuses a step that lands within 0.55 tiles of another body,
    //  and when it refuses every angle it steps the unit backwards.
    //  A gun that keeps asking for a blocked tile walks itself out
    //  of the zone, so ask for a clear one and hold if there is none.
    for (const c of cands) {
      if (this.stepClear(unit, c.x + 0.5, c.y + 0.5, obs)) return c;
    }
    return null;
  },

  //  Can the simulator take this step? It refuses any step that
  //  lands within 0.55 tiles of another ground body.
  stepClear(unit, tx, ty, obs) {
    const k = obs.rules.kinds[unit.kind];
    if (!k) return false;
    const sp = obs.rules.terrainSpeed;
    const terrain = obs.map.terrain;
    const dx = tx - unit.x;
    const dy = ty - unit.y;
    const dd = Math.hypot(dx, dy);
    if (dd < 0.15) return true;
    const row0 = terrain[Math.floor(unit.y)];
    if (!row0) return false;
    const ts = sp[row0[Math.floor(unit.x)]] || 0;
    const tps = obs.rules.ticksPerSecond || 20;
    const stepLen = (k.speed / tps) * Math.max(ts, 0.15);
    const s = Math.min(stepLen, dd);
    const nx = unit.x + (dx / dd) * s;
    const ny = unit.y + (dy / dd) * s;
    const row = terrain[Math.floor(ny)];
    if (!row) return false;
    if ((sp[row[Math.floor(nx)]] || 0) <= 0) return false;
    for (const m of obs.me.units) {
      if (m.id === unit.id || m.air) continue;
      if (Math.hypot(m.x - nx, m.y - ny) < 0.55) return false;
    }
    for (const e of obs.enemies) {
      if (e.air) continue;
      if (Math.hypot(e.x - nx, e.y - ny) < 0.55) return false;
    }
    return true;
  },
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = controller;
}
