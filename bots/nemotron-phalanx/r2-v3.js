const controller = {
  pathfinder: null,
  lastPathTick: {},
  hillZone: null,
  waypoint: {},
  mineEntryTiles: [],
  mineCooldownTracker: {},

  hello(h) {
    this.pathfinder = null;
    this.lastPathTick = {};
    this.hillZone = null;
    this.waypoint = {};
    this.mineEntryTiles = [];
    this.mineCooldownTracker = {};
  },

  draft(h) {
    return ["mbt", "mbt", "support", "engineer"];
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

    if (Object.keys(this.mineCooldownTracker).length === 0) {
      const entryX = side === 0 ? this.hillZone.x + this.hillZone.w - 1 : this.hillZone.x;
      const entryY = this.hillZone.y + Math.floor(this.hillZone.h / 2);
      this.mineEntryTiles = [
        [entryX, entryY],
        [entryX, entryY + 1],
        [entryX, entryY - 1]
      ].filter(([x, y]) => x >= 0 && x < map.w && y >= 0 && y < map.h);
      this.mineCooldownTracker = {};
    }

    for (const unit of me.units) {
      if (unit.hp <= 0) continue;

      const target = this.findFocusTarget(unit, enemies, obs);
      const canFire = target && this.canFireAt(unit, target, obs);
      const inZone = this.isInHillZone(unit, this.hillZone);

      if (unit.hp / unit.maxHp < 0.25 && !this.isLastCapturingUnit()) {
        const retreatTarget = this.getRetreatTarget(unit, side, map);
        orders.push({ id: unit.id, move: retreatTarget });
        if (unit.kind === "engineer" && unit.minesLeft > 0) {
          orders.push({ id: unit.id, mine: true });
        }
        continue;
      }

      if (canFire) {
        if (unit.kind === "artillery") {
          orders.push({ id: unit.id, fireAt: [target.x, target.y] });
        } else {
          orders.push({ id: unit.id, fire: target.id });
        }
      }

      const moveTarget = this.getMoveTarget(unit, inZone, target, obs);
      const centre = this.getMoveCentre(unit, moveTarget);
      orders.push({ id: unit.id, move: centre });

      if (unit.kind === "engineer" && unit.minesLeft > 0 && inZone) {
        const entryIndex = this.mineEntryTiles.findIndex(tile => 
          tile[0] === Math.floor(unit.x) && tile[1] === Math.floor(unit.y)
        );
        if (entryIndex !== -1) {
          const nextIndex = (entryIndex + 1) % this.mineEntryTiles.length;
          const nextTile = this.mineEntryTiles[nextIndex];
          if (!this.mineCooldownTracker[unit.id] || tick - this.mineCooldownTracker[unit.id] >= 100) {
            orders.push({ id: unit.id, mine: true });
            this.mineCooldownTracker[unit.id] = tick;
          }
        }
      }
    }

    return orders;
  },

  findFocusTarget(unit, enemies, obs) {
    let lowestHp = Infinity;
    let target = null;
    for (const enemy of enemies) {
      if (this.inRange(unit, enemy, obs) && enemy.hp < lowestHp) {
        lowestHp = enemy.hp;
        target = enemy;
      }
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

  isLastCapturingUnit() {
    const groundUnitsInZone = this.getUnitsInZone().filter(u => u.kind !== "drone");
    return groundUnitsInZone.length === 1;
  },

  getUnitsInZone() {
    return this.pathfinder ? this.pathfinder.getUnitsInZone(this) : [];
  },

  getMoveTarget(unit, inZone, target, obs) {
    if (!inZone) {
      return [this.hillZone.x + this.hillZone.w / 2, this.hillZone.y + this.hillZone.h / 2];
    }
    if (target && this.inRange(unit, target, obs)) {
      return [target.x, target.y];
    }
    return [this.hillZone.x + this.hillZone.w / 2, this.hillZone.y + this.hillZone.h / 2];
  },

  getMoveCentre(unit, target) {
    const centreX = Math.floor(target[0]) + 0.5;
    const centreY = Math.floor(target[1]) + 0.5;
    return [centreX, centreY];
  },

  getSlot(unit) {
    const mbtUnits = this.getUnitsByKind("mbt");
    const supportUnits = this.getUnitsByKind("support");
    const engineerUnits = this.getUnitsByKind("engineer");

    const side = this.getSide();
    const hill = this.getHill();

    const frontX = side === 0 ? hill.x + hill.w - 1 : hill.x;
    const rearX = side === 0 ? hill.x : hill.x + hill.w - 1;

    if (unit.kind === "mbt") {
      const index = mbtUnits.findIndex(u => u.id === unit.id);
      if (index === 0) return [frontX, hill.y + 1];
      if (index === 1) return [frontX, hill.y + 2];
    } else if (unit.kind === "support") {
      if (mbtUnits.length > 0) {
        const frontMbt = mbtUnits[0];
        return [frontMbt.x, frontMbt.y + 1];
      }
    } else if (unit.kind === "engineer") {
      if (mbtUnits.length > 0) {
        const frontMbt = mbtUnits[0];
        return [frontMbt.x, frontMbt.y];
      }
    }
    return null;
  },

  getUnitsByKind(kind) {
    return this.pathfinder ? this.pathfinder.getUnitsByKind(kind) : [];
  },

  getSide() {
    return this.pathfinder ? this.pathfinder.getSide() : 0;
  },

  getHill() {
    return this.pathfinder ? this.pathfinder.getHill() : { x: 18, y: 12, w: 4, h: 4 };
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
    this.side = null;
    this.hill = null;
  }

  getSide() {
    return this.side;
  }

  getHill() {
    return this.hill;
  }

  getUnitsInZone(controller) {
    const units = [];
    const { me, hill } = controller;
    for (const unit of me.units) {
      if (unit.hp <= 0) continue;
      const x = Math.floor(unit.x);
      const y = Math.floor(unit.y);
      if (x >= hill.x && x < hill.x + hill.w && y >= hill.y && y < hill.y + hill.h) {
        units.push(unit);
      }
    }
    return units;
  }

  getUnitsByKind(kind) {
    const units = [];
    const { me } = this;
    for (const unit of me.units) {
      if (unit.kind === kind) units.push(unit);
    }
    return units;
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
