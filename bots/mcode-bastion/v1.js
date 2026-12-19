//
// BASTION = an entrenched defence on the central hill. The squad is
//    mbt (anchor) + engineer (miner) + support (healer) + aa
//   (anti-air/2nd gun) = 30 + 18 + 20 + 22 = 90 points, 4 vehicles
//   (legal draft).
//
// The shape of the plan:
//    * Every ground unit ends up inside the 4x4 hill zone and holds a
//     firing slot on the enemy-facing edge; capture is 1/tick per
//     uncontested unit, so the hill is worth 1000 and the fight for
//     it is the game.
//    * Movement is a BFS flow-field per goal tile, cached for the
//     whole match, so no unit ever steers into a building (low
//     blocked_share).
//    * The engineer mines the column the enemy has to cross to reach
//     the hill plus the free entry tiles of the zone itself: 45
//     damage + 3 s stun each.
//    * Every unit only fires when the lane is actually clear, so we
//     never shoot our own troops (the house bots do, repeatedly).
//    * All state is per-unit, keyed by unit id, and survives between
//   ticks.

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

//  BFS flow field over passable ground tiles: distance from every
// tile to the goal. Built once per goal tile and cached for the whole
// match.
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
    if ((this.rules.terrainSpeed[this.map.terrain[gy][gx]] || 0) <=
      0) return null;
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
        if (
          (this.rules.terrainSpeed[this.map.terrain[ny][nx]] || 0)
          <= 0) continue;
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
    this.flow = null;          // FlowField cache (per match)
    this.units = {};           // per-unit state, keyed by unit id
    this.lastSeen = {};
    // enemy id -> last sighting (fog memory)
    this.minePlan = null;
    // engineer: ordered list of tiles to mine
    this.side = h && typeof h.side === "number" ? h.side : 0;
  },

  draft(h) {
    //  mbt 30 + engineer 18 + support 20 + aa 22 = 90 points, 4
    // vehicles.
    return ["mbt", "engineer", "support", "aa"];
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
      if (tick - this.lastSeen[id].tick >
        90) delete this.lastSeen[id];
    }

    if (!this.minePlan) this.minePlan = this.buildMinePlan(obs);

    for (const unit of me.units) {
      const st = this.stateFor(unit);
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
        mineIdx: 0,
        lastMinesLeft: unit.minesLeft,
        lastMineTick: -9999,
        goal: null,
        targetId: null,
        pos: { x: unit.x, y: unit.y },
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
    // enemy-facing column
    const back = this.side === 0 ? z.x + 1 : z.x + z.w - 2;
    // rear column
    const midY = z.y + 1;
    const lowY = z.y + 3;
    return {
      anchor: { x: front, y: midY },
      gunner: { x: front, y: lowY },
      support: { x: back, y: midY + 1 },
      rear: { x: back, y: lowY },
      retreat:
        { x: this.side === 0 ? front - 1 : front + 1, y: midY + 1 },
    };
  },

  inZone(p, z) {
    return p.x >= z.x && p.x < z.x + z.w && p.y >= z.y &&
      p.y < z.y + z.h;
  },

  //  ---- per-unit command
  // -----------------------------------------------------
  commandUnit(unit, st, obs, orders) {
    const target = this.selectTarget(unit, obs);
    st.targetId = target ? target.id : null;

    //  Fire only on a genuinely clear lane (no building, no friendly
    // in the way).
    if (target && unit.cooldown <= 0 && unit.stun <= 0 &&
      this.laneClear(unit, target, obs)) {
      orders.push({ id: unit.id, fire: target.id });
    }

    // Engineer: notice when a mine actually went down.
    if (st.role === "miner") {
      if (unit.minesLeft < st.lastMinesLeft) {
        st.mineIdx++;
        st.lastMineTick = obs.tick;
      }
      st.lastMinesLeft = unit.minesLeft;
      if (this.mineReady(unit, st, obs) &&
        this.onMineTarget(unit, st)) {
        orders.push({ id: unit.id, mine: true });
        st.lastMineTick = obs.tick;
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
    if (step) orders.push(
      { id: unit.id, move: [step.x + 0.5, step.y + 0.5] });
    else orders.push(
      { id: unit.id, move: [goal.x + 0.5, goal.y + 0.5] });
  },

  goalFor(unit, st, obs) {
    const slots = this.slots();
    switch (st.role) {
      case "miner": return this.minerGoal(unit, st, obs);
      case "support": return slots.support;
      case "gunner": return slots.gunner;
      case "scout": return slots.anchor;
      default: return this.anchorGoal(unit, st, obs);
    }
  },

  anchorGoal(unit, st, obs) {
    const slots = this.slots();
    if (unit.hp / unit.maxHp < 0.4) {
      //  Fall back next to the support so it can heal us; still
      // inside the zone so the capture keeps ticking.
      const support =
        obs.me.units.find((u) => u.kind === "support" && u.hp > 0);
      if (support) return slots.retreat;
    }
    return slots.anchor;
  },

  minerGoal(unit, st, obs) {
    const slots = this.slots();
    const plan = this.minePlan;
    if (!plan.length || st.mineIdx >= plan.length ||
      unit.minesLeft <= 0) return slots.rear;
    const tgt = plan[st.mineIdx];
    const threat = obs.enemies.find(
      (e) => !e.air && Math.hypot(e.x - unit.x, e.y - unit.y) < 2.4,
    );
    if (threat) {
      //  A mine under the enemy's feet is worth the risk; otherwise
      // back off.
      const onTile = Math.floor(unit.x) === tgt.x &&
        Math.floor(unit.y) === tgt.y;
      if (!(onTile && this.mineReady(unit, st, obs)))
        return slots.rear;
    }
    return tgt;
  },

  mineReady(unit, st, obs) {
    const cd =
      (obs.rules.kinds.engineer &&
      obs.rules.kinds.engineer.mineCooldown) || 100;
    return unit.minesLeft > 0 && obs.tick - st.lastMineTick >= cd;
  },

  onMineTarget(unit, st) {
    const plan = this.minePlan;
    if (!plan.length || st.mineIdx >= plan.length) return false;
    const tgt = plan[st.mineIdx];
    return Math.floor(unit.x) === tgt.x &&
      Math.floor(unit.y) === tgt.y;
  },

  //  ---- engineer mine plan
  // ---------------------------------------------------
  buildMinePlan(obs) {
    const z = obs.hill;
    const map = obs.map;
    const rules = obs.rules;
    const outer = this.side === 0 ? z.x + z.w : z.x - 1;
    // column the enemy crosses
    const inner = this.side === 0 ? z.x + z.w - 1 : z.x;
    // zone edge next to it
    const plan = [];
    const push = (x, y) => {
      if (plan.length >= 6) return;
      if (x < 0 || y < 0 || x >= map.w || y >= map.h) return;
      if ((rules.terrainSpeed[map.terrain[y][x]] || 0) <= 0) return;
      for (const p of plan) if (p.x === x && p.y === y) return;
      plan.push({ x, y });
    };
    // 1) the two tiles the enemy funnels through on its way in
    push(outer, z.y + 1);
    push(outer, z.y + 2);
    //  2) the free entry tiles of the zone itself (we hold the other
    // two)
    push(inner, z.y + 2);
    push(inner, z.y);
    // 3) the rest of the approach column
    push(outer, z.y);
    push(outer, z.y + 3);
    return plan;
  },

  //  ---- targeting
  // ------------------------------------------------------------
  selectTarget(unit, obs) {
    const kind = obs.rules.kinds[unit.kind];
    if (!kind) return null;
    const enemies = obs.enemies;
    if (!enemies.length) return null;
    const isAA = unit.kind === "aa";
    let best = null;
    let bestScore = -Infinity;
    for (const e of enemies) {
      const d = Math.hypot(e.x - unit.x, e.y - unit.y);
      if (d > kind.range) continue;
      if (e.air && !isAA) continue;
      // only aa is worth air
      const hpFrac = e.maxHp ? e.hp / e.maxHp : 1;
      let score = 26 * (1 - hpFrac);
      // finish what is wounded
      score += 22 / (1 + d);
      // and what is closest
      if (isAA && e.air) score += 60;            // drones first
      for (const m of obs.me.units) {
        if (m.id === unit.id) continue;
        if (m.kind !== "support" && m.kind !== "engineer") continue;
        if (Math.hypot(e.x - m.x, e.y - m.y) <
          3.5) { score += 14; break; }
      }
      if (score > bestScore) { bestScore = score; best = e; }
    }
    return best;
  },

  laneClear(shooter, target, obs) {
    if (target.air) return true;                 // air ignores lanes
    const pts = lineTiles(shooter.x, shooter.y, target.x, target.y);
    const terrain = obs.map.terrain;
    const terr = obs.rules.terrain;
    for (let i = 1; i < pts.length; i++) {
      const tx = pts[i][0];
      const ty = pts[i][1];
      const row = terrain[ty];
      if (!row) continue;
      const cls = row[tx];
      if (cls !== undefined && terr[cls] &&
        terr[cls].blocksShot) return false;
      for (const u of obs.me.units) {
        if (u.id === shooter.id || u.id === target.id) continue;
        if (u.air) continue;
        if (Math.floor(u.x) === tx && Math.floor(u.y) === ty)
          return false;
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

if (typeof module !== "undefined" && module.exports) module.exports
  = controller;

