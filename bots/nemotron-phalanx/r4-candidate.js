const controller = {
  pathfinder: null,
  lastPathTick: {},
  hillZone: null,
  waypoint: {},
  mineEntryTiles: [],

  hello(h) {
    this.pathfinder = null;
    this.lastPathTick = {};
    this.hillZone = null;
    this.waypoint = {};
    this.map = null;
    this.rules = null;
  },

  draft(h) {
    return ["mbt", "mbt", "scout", "aa"];
  },

  tick(obs) {
    const orders = [];
    const { me, enemies, map, hill, side, tick } = obs;
    this.map = map;
    this.rules = obs.rules;

    if (!this.pathfinder) {
      this.pathfinder = new DijkstraPathfinder(obs.rules, map);
    }

    if (!this.hillZone) {
      this.hillZone = {
        x: hill.x,
        y: hill.y,
        w: hill.w,
        h: hill.h
      };
    }

    const inZoneGround = me.units.filter(u => !u.air && this.isInHillZone(u, hill));
    const lastCapturerId = inZoneGround.length === 1 ? inZoneGround[0].id : -1;

    if (Object.keys(this.mineEntryTiles).length === 0) {
      const entryX = side === 0 ? this.hillZone.x + this.hillZone.w - 1 : this.hillZone.x;
      const entryY = this.hillZone.y + Math.floor(this.hillZone.h / 2);
      this.mineEntryTiles = [
        [entryX, entryY],
        [entryX, entryY + 1],
        [entryX, entryY - 1]
      ].filter(([x, y]) => x >= 0 && x < map.w && y >= 0 && y < map.h);
    }

    for (const unit of me.units) {
      if (unit.hp <= 0) continue;

      const target = this.findFocusTarget(unit, enemies, obs);
      const canFire = target && this.canFireAt(unit, target, obs);
      const inZone = this.isInHillZone(unit, this.hillZone);

      const inZoneNowR = this.isInHillZone(unit, this.hillZone);
      const friendZoneCount = me.units.filter(u => !u.air && this.isInHillZone(u, this.hillZone)).length;
      const enemyZoneCount = enemies.filter(e => !e.air && this.isInHillZone(e, this.hillZone)).length;
      const neededContester = inZoneNowR && enemyZoneCount > 0 && friendZoneCount <= 2;
      if (unit.hp / unit.maxHp < 0.25 && !neededContester && friendZoneCount >= 2) {
        const rx = side === 0 ? hill.x - 1.5 : hill.x + hill.w + 0.5;
        const ry = Math.max(hill.y + 0.5, Math.min(hill.y + hill.h - 0.5, unit.y));
        orders.push({ id: unit.id, move: [rx, ry] });
        if (target && this.canFireAt(unit, target, obs)) orders.push({ id: unit.id, fire: target.id });
        continue;
      }

      const supportHoldingFire = unit.kind === "support" && me.units.some(a => a.id !== unit.id && a.hp / a.maxHp < 0.7 && Math.hypot(a.x - unit.x, a.y - unit.y) <= 3);
      if (target && this.canFireAt(unit, target, obs) && !supportHoldingFire) {
        if (unit.kind === "artillery") {
          orders.push({ id: unit.id, fireAt: [target.x, target.y] });
        } else {
          orders.push({ id: unit.id, fire: target.id });
        }
      }

      const frontX = side === 0 ? hill.x + hill.w - 1 : hill.x;
      const rearX = side === 0 ? hill.x : hill.x + hill.w - 1;
      const midCol = side === 0 ? hill.x + 1 : hill.x + hill.w - 2;
      const rearOutsideX = side === 0 ? hill.x - 1.5 : hill.x + hill.w + 0.5;
      const entries = [[frontX, hill.y], [frontX, hill.y + 1], [frontX, hill.y + 2], [frontX, hill.y + 3]];
      const inZoneNow = this.isInHillZone(unit, this.hillZone);
      const friendInZone = me.units.filter(u => !u.air && this.isInHillZone(u, this.hillZone)).length;
      const enemyInZone = enemies.filter(e => !e.air && this.isInHillZone(e, this.hillZone)).length;
      const capDeficit = obs.hill.capture[1 - side] - obs.hill.capture[side];
      let moveTarget = null;
      if (unit.kind === "mbt") {
        const idx = me.units.filter(u => u.kind === "mbt").findIndex(u => u.id === unit.id);
        const row = idx === 0 ? 1.5 : 2.5;
        // Rally at the middle column until both MBTs are in the zone, then
        // advance together to the front slots. A lone MBT crossing to the
        // front column takes focused fire and stalls on the enemy aa tile.
        const mbtTotal = me.units.filter(u => u.kind === "mbt").length;
        const mbtsInZone = me.units.filter(u => u.kind === "mbt" && this.isInHillZone(u, this.hillZone)).length;
        const formed = mbtsInZone >= mbtTotal || tick > 180;
        moveTarget = formed ? [frontX + 0.5, hill.y + row] : [midCol + 0.5, hill.y + row];
        // A lone rallying MBT below 40% hp falls back to the rear column
        // instead of holding the middle column under focused fire.
        if (!formed && inZoneNow && unit.hp / unit.maxHp < 0.4) moveTarget = [rearX + 0.5, hill.y + row];
        else if (inZoneNow && canFire) moveTarget = [unit.x, unit.y];
      } else if (unit.kind === "scout") {
        const mbtsInZoneS = me.units.filter(u => u.kind === "mbt" && this.isInHillZone(u, this.hillZone)).length;
        const nearestEnemy = enemies.filter(e => (obs.rules.kinds[e.kind]?.range || 0) >= 6)
          .reduce((best, e) => (!best || Math.hypot(e.x - unit.x, e.y - unit.y) < Math.hypot(best.x - unit.x, best.y - unit.y)) ? e : best, null);
        const nearestEnemyDist = nearestEnemy ? Math.hypot(nearestEnemy.x - unit.x, nearestEnemy.y - unit.y) : Infinity;
        if (nearestEnemy && nearestEnemyDist < 7.5 && mbtsInZoneS < 2 && inZoneNow) {
          // Pre-formation evade: before our MBTs arrive, an enemy aa/MBT in
          // range kills the scout in ~30 ticks (measured: scout dead at
          // tick 101, contest lost, focus cascades). Pull out to a 7.2-tile
          // band from the nearest enemy on our side of the zone; the ~10
          // ticks of enemy capture before our MBTs arrive cost far less
          // than the scout's life. Re-enters via the branches below once
          // the MBTs form or the threat recedes.
          const d = Math.max(nearestEnemyDist, 0.01);
          let rx = nearestEnemy.x + ((unit.x - nearestEnemy.x) / d) * 7.2;
          let ry = nearestEnemy.y + ((unit.y - nearestEnemy.y) / d) * 7.2;
          rx = Math.max(0.5, Math.min(map.w - 0.5, rx));
          ry = Math.max(0.5, Math.min(map.h - 0.5, ry));
          moveTarget = [rx, ry];
        } else if (mbtsInZoneS >= 2 && enemyInZone > 0) {
          // Contest reserve: the MBTs already contest the zone, so the scout
          // adds nothing by standing in it and is the enemy's second focus
          // target. Pull out to just outside our side of the zone, stay
          // beyond enemy MBT range (6), and re-enter only if the MBTs fall.
          const nearestMbt = enemies.filter(e => e.kind === "mbt")
            .reduce((best, e) => (!best || Math.hypot(e.x - unit.x, e.y - unit.y) < Math.hypot(best.x - unit.x, best.y - unit.y)) ? e : best, null);
          let rx = rearOutsideX, ry = hill.y + 1.5;
          if (nearestMbt) {
            const d = Math.hypot(unit.x - nearestMbt.x, unit.y - nearestMbt.y);
            if (d < 7.2 && d > 0.01) {
              rx = nearestMbt.x + ((unit.x - nearestMbt.x) / d) * 7.2;
              ry = nearestMbt.y + ((unit.y - nearestMbt.y) / d) * 7.2;
              rx = Math.max(0.5, Math.min(map.w - 0.5, rx));
              ry = Math.max(0.5, Math.min(map.h - 0.5, ry));
            }
          }
          moveTarget = [rx, ry];
        } else if (!inZoneNow || enemies.length === 0) {
          moveTarget = [rearX + 0.5, hill.y + 1.5];
        } else {
          // Survival tile: inside the zone, maximize distance to the nearest
          // visible enemy (prefer the rear column, avoid crowding allies).
          let best = [rearX + 0.5, hill.y + 1.5];
          let bestScore = -Infinity;
          for (let zx = hill.x; zx < hill.x + hill.w; zx++) {
            for (let zy = hill.y; zy < hill.y + hill.h; zy++) {
              const cx = zx + 0.5, cy = zy + 0.5;
              let md = Infinity;
              for (const e of enemies) md = Math.min(md, Math.hypot(cx - e.x, cy - e.y));
              let sc = md + (zx === rearX ? 0.5 : 0);
              for (const a of me.units) {
                if (a.id !== unit.id && Math.hypot(cx - a.x, cy - a.y) < 1.1) sc -= 1.5;
              }
              if (sc > bestScore) { bestScore = sc; best = [cx, cy]; }
            }
          }
          moveTarget = best;
        }
        if (unit.hp / unit.maxHp < 0.4 && friendInZone >= 2 && enemyInZone === 0) {
          moveTarget = [rearOutsideX, hill.y + 1.5];
        }
      } else if (unit.kind === "aa") {
        const enemyMbts = enemies.filter(e => e.kind === "mbt");
        const nearestMbtA = enemyMbts.reduce((best, e) => (!best || Math.hypot(e.x - unit.x, e.y - unit.y) < Math.hypot(best.x - unit.x, best.y - unit.y)) ? e : best, null);
        const mbtDist = nearestMbtA ? Math.hypot(nearestMbtA.x - unit.x, nearestMbtA.y - unit.y) : Infinity;
        if (nearestMbtA && mbtDist < 9) {
          // Snipe band: inside a 4x4 zone the aa can never get beyond MBT
          // range 6, so it dies as the enemy's first focus target. Instead
          // hold a point 6.6 tiles from the nearest enemy MBT (inside aa
          // range 7, outside MBT range 6), choosing the point on that circle
          // closest to the current focus target so shots stay in range. The
          // MBTs provide contest; the aa provides free damage and survives.
          let bestPt = null, bestScoreA = Infinity;
          for (let k = 0; k < 16; k++) {
            const ang = (k / 16) * Math.PI * 2;
            const px = nearestMbtA.x + Math.cos(ang) * 6.6;
            const py = nearestMbtA.y + Math.sin(ang) * 6.6;
            if (px < 0.5 || px > map.w - 0.5 || py < 0.5 || py > map.h - 0.5) continue;
            let clear = true;
            for (const e of enemyMbts) {
              if (Math.hypot(px - e.x, py - e.y) < 6.3) { clear = false; break; }
            }
            if (!clear) continue;
            let sc = target ? Math.hypot(px - target.x, py - target.y) : Math.hypot(px - unit.x, py - unit.y);
            // Prefer points the aa can actually reach without crossing MBT
            // range: a far snipe point scored only by target distance gets
            // the aa killed in transit (measured: aa static at 2.1 tiles
            // from an enemy MBT, dead at tick 176).
            sc += 2 * Math.hypot(px - unit.x, py - unit.y);
            // On city maps a snipe point behind a building cannot fire at
            // all; heavily penalize points whose lane to the focus target
            // is blocked by a building or a friendly unit.
            if (target && this.laneBlocked({ ...unit, x: px, y: py }, target, me.units, obs)) sc += 4;
            // Prefer our side of the zone (do not cross in front of the MBTs).
            const ownSide = side === 0 ? px <= hill.x + hill.w : px >= hill.x;
            if (!ownSide) sc += 3;
            if (sc < bestScoreA) { bestScoreA = sc; bestPt = [px, py]; }
          }
          if (bestPt) {
            moveTarget = bestPt;
          } else {
            // No sampled point is clear of both MBTs: step directly away
            // from the nearest MBT instead of falling back to a slot that
            // may be inside its range.
            const dd = Math.max(mbtDist, 0.01);
            moveTarget = [
              Math.max(0.5, Math.min(map.w - 0.5, unit.x + ((unit.x - nearestMbtA.x) / dd) * 2.5)),
              Math.max(0.5, Math.min(map.h - 0.5, unit.y + ((unit.y - nearestMbtA.y) / dd) * 2.5))
            ];
          }
        } else {
          moveTarget = [rearX + 0.5, hill.y + 3.5];
          if (enemyInZone > 0 && friendInZone <= enemyInZone) moveTarget = [midCol + 0.5, hill.y + 1.5];
          if (canFire && inZoneNow && !(enemyInZone > 0 && friendInZone <= enemyInZone)) {
            moveTarget = [unit.x, unit.y];
          }
        }
      } else if (unit.kind === "engineer") {
        const enemyNear = enemies.some(e => Math.hypot(e.x - unit.x, e.y - unit.y) < 9);
        const mbtInZone = me.units.some(u => u.kind === "mbt" && this.isInHillZone(u, this.hillZone));
        const nextEntry = (unit.minesLeft > 0 && capDeficit <= 150 && (!enemyNear || mbtInZone))
          ? entries.find(([ex, ey]) => !obs.myMines.some(m => m.x === ex && m.y === ey)) : null;
        moveTarget = nextEntry ? [nextEntry[0] + 0.5, nextEntry[1] + 0.5]
          : (capDeficit > 150 || (enemyInZone > 0 && friendInZone <= enemyInZone)
            ? [frontX + 0.5, hill.y + 0.5] : [rearX + 0.5, hill.y + 0.5]);
        if (canFire && inZoneNow && !nextEntry) moveTarget = [unit.x, unit.y];
      } else {
        moveTarget = [hill.x + hill.w / 2, hill.y + hill.h / 2];
      }

      if (moveTarget) {
        this.waypoint ??= {};
        const wp = this.waypoint[unit.id];
        const atWp = wp && Math.hypot(unit.x - wp[0], unit.y - wp[1]) < 0.35;
        if (tick - (this.lastPathTick[unit.id] ?? -100) > 4 || atWp || !wp) {
          const path = this.pathfinder.findPath(
            Math.floor(unit.x),
            Math.floor(unit.y),
            Math.floor(moveTarget[0]),
            Math.floor(moveTarget[1]),
            unit.air
          );
          if (path && path.length > 1) {
            // Farthest path tile within 4.5 tiles reachable by a straight
            // passable segment: no corner-cutting into buildings.
            let chosen = [path[1][0] + 0.5, path[1][1] + 0.5];
            for (let i = 1; i < path.length; i++) {
              const c = [path[i][0] + 0.5, path[i][1] + 0.5];
              if (Math.hypot(c[0] - unit.x, c[1] - unit.y) > 4.5) break;
              if (this.segmentClear(unit.x, unit.y, c[0], c[1], unit.air)) chosen = c;
              else break;
            }
            orders.push({ id: unit.id, move: chosen });
            this.waypoint[unit.id] = chosen;
            this.lastPathTick[unit.id] = tick;
          } else {
            orders.push({ id: unit.id, move: moveTarget });
            this.waypoint[unit.id] = moveTarget;
            this.lastPathTick[unit.id] = tick;
          }
        }
      }

      if (unit.kind === "engineer" && unit.minesLeft > 0) {
        const onEntry = entries.some(([ex, ey]) => Math.floor(unit.x) === ex && Math.floor(unit.y) === ey && !obs.myMines.some(m => m.x === ex && m.y === ey));
        if (onEntry) orders.push({ id: unit.id, mine: true });
      }
    }

    return orders;
  },

  findFocusTarget(unit, enemies, obs) {
    let target = null;
    let bestScore = Infinity;
    for (const enemy of enemies) {
      if (!this.inRange(unit, enemy, obs)) continue;
      // Never fire through a friendly unit or a building: the sim would
      // friendly-fire our own unit or waste the cooldown.
      if (!enemy.air && this.laneBlocked(unit, enemy, obs.me.units, obs)) continue;
      const inZone = this.isInHillZone(enemy, obs.hill);
      const soft = enemy.kind === "engineer" ? 600 : enemy.kind === "aa" ? 500 : enemy.kind === "scout" ? 350
        : (enemy.kind === "support" || enemy.kind === "artillery") ? 250 : 0;
      let score = enemy.hp - (inZone ? 1000 : 0) - soft;
      // Finish wounded MBTs: once an enemy MBT is below 70 hp, killing it
      // (and halving enemy MBT DPS) beats killing soft targets.
      if (enemy.kind === "mbt" && enemy.hp < 70) score -= 400;
      if (score < bestScore) { bestScore = score; target = enemy; }
    }
    return target;
  },

  laneBlocked(unit, target, allies, obs) {
    const steps = Math.max(2, Math.ceil(Math.hypot(target.x - unit.x, target.y - unit.y) / 0.2));
    const seen = new Set();
    for (let i = 1; i < steps; i++) {
      const x = unit.x + ((target.x - unit.x) * i) / steps;
      const y = unit.y + ((target.y - unit.y) * i) / steps;
      const tx = Math.floor(x), ty = Math.floor(y);
      const key = tx + "," + ty;
      if (seen.has(key)) continue;
      seen.add(key);
      if (tx === Math.floor(target.x) && ty === Math.floor(target.y)) continue;
      if (tx < 0 || ty < 0 || tx >= obs.map.w || ty >= obs.map.h) continue;
      const tClass = obs.map.terrain[ty][tx];
      if (obs.rules && obs.rules.terrain && obs.rules.terrain[tClass] && obs.rules.terrain[tClass].blocksShot) return true;
      for (const a of allies) {
        if (a.id === unit.id || a.air) continue;
        if (Math.floor(a.x) === tx && Math.floor(a.y) === ty) return true;
      }
    }
    return false;
  },

  segmentClear(x0, y0, x1, y1, air) {
    const d = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(d / 0.2));
    for (let i = 1; i <= steps; i++) {
      const x = x0 + ((x1 - x0) * i) / steps;
      const y = y0 + ((y1 - y0) * i) / steps;
      const tx = Math.floor(x), ty = Math.floor(y);
      if (tx < 0 || tx >= this.map.w || ty < 0 || ty >= this.map.h) return false;
      if (!air && this.rules.terrainSpeed[this.map.terrain[ty][tx]] <= 0) return false;
    }
    return true;
  },

  canFireAt(unit, target, obs) {
    const dx = unit.x - target.x;
    const dy = unit.y - target.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    const weaponRange = obs.rules.kinds[unit.kind]?.range || 0;
    return distance <= weaponRange;
  },

  isInHillZone(unit, hillZone) {
    const unitTileX = Math.floor(unit.x);
    const unitTileY = Math.floor(unit.y);
    return (
      unitTileX >= hillZone.x &&
      unitTileX < hillZone.x + hillZone.w &&
      unitTileY >= hillZone.y &&
      unitTileY < hillZone.y + hillZone.h
    );
  },

  getRetreatTarget(unit, side, map) {
    const targetX = side === 0 ? 5 : map.w - 5;
    const targetY = unit.y;
    return [targetX, targetY];
  },

  inRange(unit, target, obs) {
    const dx = unit.x - target.x;
    const dy = unit.y - target.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    const weaponRange = obs.rules.kinds[unit.kind]?.range || 0;
    return distance <= weaponRange;
  }
};

class DijkstraPathfinder {
  constructor(rules, map) {
    this.rules = rules;
    this.map = map;
  }

  passable(x, y, air) {
    if (x < 0 || x >= this.map.w || y < 0 || y >= this.map.h) return false;
    if (air) return true;
    return this.rules.terrainSpeed[this.map.terrain[y][x]] > 0;
  }

  tileCost(x, y, air) {
    if (air) return 1;
    const s = this.rules.terrainSpeed[this.map.terrain[y][x]];
    return s > 0 ? 1 / s : Infinity;
  }

  findPath(startX, startY, endX, endY, isAirUnit = false) {
    if (startX === endX && startY === endY) return [];
    const W = this.map.w, H = this.map.h;
    // If the goal tile is impassable, retarget to the nearest passable tile.
    if (!this.passable(endX, endY, isAirUnit)) {
      let found = null;
      for (let r = 1; r <= 3 && !found; r++) {
        for (let dy = -r; dy <= r && !found; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            if (this.passable(endX + dx, endY + dy, isAirUnit)) { found = [endX + dx, endY + dy]; break; }
          }
        }
      }
      if (!found) return null;
      endX = found[0]; endY = found[1];
      if (startX === endX && startY === endY) return [];
    }
    const dist = new Float64Array(W * H).fill(Infinity);
    const prev = new Int32Array(W * H).fill(-1);
    const done = new Uint8Array(W * H);
    const start = startY * W + startX, goal = endY * W + endX;
    dist[start] = 0;
    const heap = [start];
    const push = (v) => {
      heap.push(v);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (dist[heap[p]] <= dist[heap[i]]) break;
        const t = heap[p]; heap[p] = heap[i]; heap[i] = t;
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < heap.length && dist[heap[l]] < dist[heap[m]]) m = l;
          if (r < heap.length && dist[heap[r]] < dist[heap[m]]) m = r;
          if (m === i) break;
          const t = heap[m]; heap[m] = heap[i]; heap[i] = t;
          i = m;
        }
      }
      return top;
    };
    const dirs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]];
    while (heap.length) {
      const cur = pop();
      if (done[cur]) continue;
      done[cur] = 1;
      if (cur === goal) break;
      const cx = cur % W, cy = (cur / W) | 0;
      for (const [dx, dy, len] of dirs) {
        const nx = cx + dx, ny = cy + dy;
        if (!this.passable(nx, ny, isAirUnit)) continue;
        if (dx !== 0 && dy !== 0 &&
          (!this.passable(cx + dx, cy, isAirUnit) || !this.passable(cx, cy + dy, isAirUnit))) continue;
        const ni = ny * W + nx;
        const nd = dist[cur] + len * this.tileCost(nx, ny, isAirUnit);
        if (nd < dist[ni]) { dist[ni] = nd; prev[ni] = cur; push(ni); }
      }
    }
    if (dist[goal] === Infinity) return null;
    const path = [];
    let cur = goal;
    while (cur !== -1) { path.unshift([cur % W, (cur / W) | 0]); cur = prev[cur]; }
    return path;
  }
}
