// mcode-bastion.js — Thor Arena ladder controller, doctrine BASTION.
// Round 2 (r2): holding the #1 slot.
//
// BASTION = an entrenched defence on the central hill.
//
// Round 2 roster: mbt, mbt, aa, engineer = 30+30+22+18 = 100
// points, four vehicles, four legal kinds.
//
// Why this roster, against v2's mbt+engineer+support+aa:
//   * Volley. v2 fielded 35 raw damage points against brawler's 48
//     and house-starter's 44; two MBTs plus an AA and an engineer
//     field 47, and both heavies hit armour at full value.
//   * Redundancy. v2 had one heavy, so the hill was single
//     threaded: when the anchor died the capture stopped. Two
//     heavies plus a miner that becomes a third capturer mean a
//     dead anchor no longer ends the capture.
//   * Mines beat a healer. A heal is 6 hp every 24 ticks against a
//     48 point volley landing every 24 ticks; the engineer's mines
//     are the only thing that stops the approach, and they measured
//     worth two brawler games.
//
// Round 2 iteration 2, the firing-lane fix:
//   * The observation rounds unit positions to three decimals, so a
//     unit standing at 20.9997 is seen at 21.000 and is really on
//     the tile below the one we read. The old lane test trusted the
//     rounded tile, so roughly one shot in five went into our own
//     troops: on the city/side-0 reproducer that was 5 friendly
//     fire hits and 58 damage straight into the aa and the engineer,
//     and the bot dealt only 283 damage where the fix deals 374.
//     Every tile a unit can really be on is now checked, and the
//     sim's own firing line is reproduced exactly.
//
// Round 2 tactical changes over v2:
//   * Roles come from the draft order, not a fixed kind table, so
//     any legal roster forms up correctly and a second heavy gets
//     its own slot instead of fighting the anchor for it.
//   * The anchor falls back at 70% hp instead of 40%, so a wound
//     is caught early, and gives up the front tile when the visible
//     enemy volley beats ours, while staying in the capture zone.
//   * The support, when drafted, never shoots while a heal is on
//     the table: in this sim one cooldown serves both, so shooting
//     wastes a heal.
//   * The engineer becomes a second capturer once its mines are
//     gone, instead of sitting in the rear slot.
//   * A scout, when drafted, screens two tiles ahead of the anchor
//     until it spots the enemy, then falls back beside the squad.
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
    this.minePlan = null;  // engineer: ordered list of tiles to mine
    this.order = [];       // squad focus-fire priority list
    this.focusId = null;   // the target the squad is committed to
    this.roles = null;     // role per unit id, fixed after the draft
    this.contact = false;  // have we spotted the enemy yet?
    this.hasSupport = false;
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

if (!this.minePlan) this.minePlan = this.buildMinePlan(obs);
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
        zoneTarget: null, // zone tile the engineer is working towards
        marchMineDone: false, // have we dropped a mine on their path?
        startX: unit.x,
        // where we spawned: never mine our own doorstep
        startY: unit.y,
        lastMinesLeft: unit.minesLeft,
        lastMineTick: -9999,
        goal: null,
        targetId: null,
        pivoted: false,
      };
      this.units[unit.id] = st;
    }
    st.hp = unit.hp;
    return st;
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
  squadOrder(obs) {
    const scored = [];
    for (const e of obs.enemies) {
      scored.push({ e, s: this.targetScore(e, obs) });
    }
    scored.sort((a, b) => b.s - a.s);
    const fi = scored.findIndex((x) => x.e.id === this.focusId);
    // Stay on the current target unless it is unreachable or clearly
    // worse than the best one.
    if (fi > 0 && scored[fi].s >= scored[0].s * 0.8 &&
        this.anyoneCanReach(scored[fi].e, obs)) {
      const keep = scored.splice(fi, 1)[0];
      scored.unshift(keep);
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
    // whose death buys the most damage per hit point it costs us to
    // kill.
    let s = 30 * (1 - hpFrac);
    s += 18 / (1 + this.distTo(e));
    s += (120 * dps) / Math.max(1, e.hp);
    if (e.air) s += 30;
    if (e.kind === "scout" || e.kind === "drone") s -= 18; // PROBE P2
    // a target that is menacing our soft units is a priority
    for (const m of obs.me.units) {
      if (m.kind !== "support" && m.kind !== "engineer") continue;
      if (this.dist(e, m) < 4) { s += 12; break; }
    }
    return s;
  },

  //  Distance from the anchor, so every unit ranks the targets the
  // same way and the guns concentrate on one of them.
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
  //  it sees the enemy, then falls back beside the squad.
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
    st.zoneTarget = null;
  }
  st.lastMinesLeft = unit.minesLeft;
  if (this.canLayMine(unit, st, obs)) {
    orders.push({ id: unit.id, mine: true });
    if (this.marchGate(unit, obs)) st.marchMineDone = true;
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
  orders.push({ id: unit.id, move: [goal.x + 0.5, goal.y + 0.5] }
    );
}


  },
  goalFor(unit, st, obs) {
    const slots = this.slots();
    switch (st.role) {
      case "miner": return this.minerGoal(unit, st, obs);
      case "support": return this.supportGoal(unit, st, obs);
      case "scout": return this.scoutGoal(unit, st, obs);
      case "gunner": return slots.gunner;
      case "second": return slots.second;
      default: return this.anchorGoal(unit, st, obs);
    }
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
  // on top of one of our own units.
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
  // ------------------------------------------------------------- Two
  // phases. During the march we drop a mine wherever we stand: the
  // maps are mirror symmetric, so the path we walk is the path the
  // enemy walks, one tile at a time. Once the fight is on we mine the
  // tiles the enemy has to step on to get into the hill, from inside
  // the hill, where the rest of the squad is covering us.
  minerGoal(unit, st, obs) {
    const slots = this.slots();
    if (unit.minesLeft <= 0) {
      //  Out of mines: become a second capturer in the zone.
      return this.hasSupport ? slots.rear : slots.support;
    }
    if (!st.marchMineDone) {
      //  Keep walking the mirrored path until we have dropped a mine
      //  on it: that mine lands on the ground the enemy still has to
      //  cross.
      const t = this.nextMarchTile(st);
      if (t) return t;
    }
    const z = this.nextZoneTile(st);
    if (z) return z;
    return this.hasSupport ? slots.rear : slots.support;
  },

  nextZoneTile(st) {
    const zone = this.minePlan.zone;
    for (const t of zone) {
      if (st.mined[t.x + "," + t.y]) continue;
      st.zoneTarget = t;
      return t;
    }
    st.zoneTarget = null;
    return null;
  },

  nextMarchTile(st) {
    const march = this.minePlan.march;
    for (const t of march) {
      if (st.mined[t.x + "," + t.y]) continue;
      return t;
    }
    return null;
  },

  inContact(obs) {
    let best = Infinity;
    for (const e of obs.enemies) {
      if (e.air) continue;
      const d =
        this.dist(e, { x: this.anchorPos().x, y: this.anchorPos().y }
        );
      if (d < best) best = d;
    }
    return best < 6;
  },

  canLayMine(unit, st, obs) {
    if (!this.mineReady(unit, st, obs)) return false;
    // A mine on the mirrored path is worth dropping whatever else is
    // happening: the enemy still has to walk over it.
    if (this.marchGate(unit, obs)) return true;
    if (this.inContact(obs)) {
      // In the fight, only from a tile we picked inside the zone.
      const z = st.zoneTarget;
      if (!z) return false;
      return Math.floor(unit.x) === z.x && Math.floor(unit.y) === z.y;
    }
    return false;
  },

  //  Our tile, mirrored, is a tile the enemy still has to walk over
  // and is inside our own reach. Early in the march the mirrored tile
  // is still their back yard, so a mine there would never be
  // triggered.
  marchGate(unit, obs) {
    const z = this.hill;
    const edge = this.side === 0 ? z.x + z.w - 1 : z.x;
    const mx = (obs.map.w - 1) - Math.floor(unit.x);
    const reach = 6;
    if (this.side === 0) return mx >= edge - reach && mx <= edge;
    return mx >= edge && mx <= edge + reach;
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

  //  ---- engineer mine plan
  // --------------------------------------------------- march: the
  // column the enemy has to cross to reach the hill. zone: the free
  // tiles of the zone the enemy must step on to enter.
  buildMinePlan(obs) {
    const z = obs.hill;
    const map = obs.map;
    const rules = obs.rules;
    const outer = this.side === 0 ? z.x + z.w : z.x - 1;
    const inner = this.side === 0 ? z.x + z.w - 1 : z.x;
    const inner2 = this.side === 0 ? inner - 1 : inner + 1;
    const march = [];
    const zone = [];
    const push = (arr, x, y) => {
      if (x < 0 || y < 0 || x >= map.w || y >= map.h) return;
      if ((rules.terrainSpeed[map.terrain[y][x]] || 0) <= 0) return;
      for (const p of arr) if (p.x === x && p.y === y) return;
      arr.push({ x, y });
    };
    push(march, outer, z.y + 1);
    push(march, outer, z.y + 2);
    push(zone, inner, z.y + 2);
    push(zone, inner, z.y);
    push(zone, inner2, z.y + 2);
    push(zone, inner2, z.y + 1);
    return { march, zone };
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
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < 4; i++) {
      const nx = cx + DIRS[i][0];
      const ny = cy + DIRS[i][1];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const d = field[ny * W + nx];
      if (d < 0) continue;
      if (d < bestD) { bestD = d; best = { x: nx, y: ny }; }
    }
    return best;
  },
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = controller;
}
