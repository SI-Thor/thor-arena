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
  },

  draft(h) {
    return ["mbt", "mbt", "aa", "engineer"];
  },

  tick(obs) {
    const orders = [];
    const { me, enemies, map, hill, side, tick } = obs;

    if (!this.pathfinder) {
      this.pathfinder = new BFSPathfinder(obs.rules, map);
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

      if (unit.hp / unit.maxHp < 0.25 && unit.id !== lastCapturerId) {
        const retreatTarget = this.getRetreatTarget(unit, side, map);
        orders.push({ id: unit.id, move: retreatTarget });
        if (unit.kind === "engineer" && unit.minesLeft > 0) {
          orders.push({ id: unit.id, mine: true });
        }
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
      const outsideX = side === 0 ? hill.x + hill.w : hill.x - 1;
      const entries = [[frontX, hill.y + 1], [frontX, hill.y + 2], [outsideX, hill.y + 1], [outsideX, hill.y + 2]];
      const inZoneNow = this.isInHillZone(unit, this.hillZone);
      let moveTarget = null;
      if (unit.kind === "mbt") {
        const idx = me.units.filter(u => u.kind === "mbt").findIndex(u => u.id === unit.id);
        moveTarget = [frontX + 0.5, hill.y + (idx === 0 ? 1.5 : 2.5)];
        // Hold the slot while firing from inside the zone; keep advancing
        // into the zone otherwise (never chase a target out of the zone).
        if (inZoneNow && canFire) moveTarget = [unit.x, unit.y];
      } else if (unit.kind === "aa") {
        moveTarget = [rearX + 0.5, hill.y + 0.5];
        // RANGE-KEEPING: aa range 7 beats mbt range 6. If the current target
        // is an mbt closer than 6.3 tiles, step directly away from it so it
        // stays in aa range but cannot reply. Clamp inside the map and bias
        // the step back toward the rear slot so the aa keeps capturing.
        if (target && target.kind === "mbt") {
          const d = Math.hypot(unit.x - target.x, unit.y - target.y);
          if (d < 6.3 && d > 0.01) {
            const ax = unit.x + ((unit.x - target.x) / d) * 1.6;
            const ay = unit.y + ((unit.y - target.y) / d) * 1.6;
            moveTarget = [Math.max(0.5, Math.min(map.w - 0.5, ax)), Math.max(0.5, Math.min(map.h - 0.5, ay))];
          } else if (canFire && inZoneNow) {
            moveTarget = [unit.x, unit.y];
          }
        }
      } else if (unit.kind === "engineer") {
        const capDeficit = obs.hill.capture[1 - side] - obs.hill.capture[side];
        const nextEntry = (unit.minesLeft > 0 && capDeficit <= 300) ? entries.find(([ex, ey]) => !obs.myMines.some(m => m.x === ex && m.y === ey)) : null;
        moveTarget = nextEntry ? [nextEntry[0] + 0.5, nextEntry[1] + 0.5] : (capDeficit > 300 ? [frontX + 0.5, hill.y + 2.5] : [rearX + 0.5, hill.y + 3.5]);
      } else {
        moveTarget = [hill.x + hill.w / 2, hill.y + hill.h / 2];
      }

      if (moveTarget) {
        this.waypoint ??= {};
        const wp = this.waypoint[unit.id];
        const atWp = wp && Math.hypot(unit.x - wp[0], unit.y - wp[1]) < 0.35;
        if (tick - (this.lastPathTick[unit.id] ?? -100) > 8 || atWp || !wp) {
          const path = this.pathfinder.findPath(
            Math.floor(unit.x),
            Math.floor(unit.y),
            Math.floor(moveTarget[0]),
            Math.floor(moveTarget[1]),
            unit.air
          );
          if (path && path.length > 1) {
            const step = path[Math.min(3, path.length - 1)];
            const centre = [step[0] + 0.5, step[1] + 0.5];
            orders.push({ id: unit.id, move: centre });
            this.waypoint[unit.id] = centre;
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
      const inZone = this.isInHillZone(enemy, obs.hill);
      const soft = enemy.kind === "aa" ? 500 : (enemy.kind === "engineer" || enemy.kind === "support" || enemy.kind === "artillery") ? 250 : 0;
      const score = enemy.hp - (inZone ? 1000 : 0) - soft;
      if (score < bestScore) { bestScore = score; target = enemy; }
    }
    return target;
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

class BFSPathfinder {
  constructor(rules, map) {
    this.rules = rules;
    this.map = map;
  }

  findPath(startX, startY, endX, endY, isAirUnit = false) {
    if (startX === endX && startY === endY) return [];
    const queue = [[startX, startY]];
    const visited = new Set();
    visited.add(`${startX},${startY}`);
    const parent = new Map();
    parent.set(`${startX},${startY}`, null);
    const directions = [[0, -1], [0, 1], [-1, 0], [1, 0]];
    while (queue.length > 0) {
      const [x, y] = queue.shift();
      if (x === endX && y === endY) {
        const path = [];
        let current = `${x},${y}`;
        while (current !== null) {
          const [px, py] = current.split(',').map(Number);
          path.unshift([px, py]);
          current = parent.get(current);
        }
        return path;
      }
      for (const [dx, dy] of directions) {
        const nx = x + dx;
        const ny = y + dy;
        const key = `${nx},${ny}`;
        if (nx < 0 || nx >= this.map.w || ny < 0 || ny >= this.map.h) continue;
        if (!isAirUnit) {
          const terrainClass = this.map.terrain[ny][nx];
          const speed = this.rules.terrainSpeed[terrainClass];
          if (speed <= 0) continue;
        }
        if (visited.has(key)) continue;
        visited.add(key);
        parent.set(key, `${x},${y}`);
        queue.push([nx, ny]);
      }
    }
    return null;
  }
}
