const controller = {
  // State variables to persist between ticks
  pathfinder: null,
  lastPathTick: {}, // per-unit: id -> tick of last re-path
  hillZone: null,
  waypoint: {}, // Per-unit waypoint storage, initialized to null/empty in new context

  hello(h) {
    // Reset state at start of match
    this.pathfinder = null;
    this.lastPathTick = {};
    this.hillZone = null;
    this.waypoint = {};
  },

  draft(h) {
    // Fixed draft, cost 94 (30+12+12+22+18), legal at every seed.
    return ["mbt", "scout", "scout", "aa", "engineer"];
  },

  tick(obs) {
    const orders = [];
    const { me, enemies, map, hill, side, tick } = obs;

    // Initialize pathfinder
    if (!this.pathfinder) {
      this.pathfinder = new BFSPathfinder(obs.rules, map);
    }

    // For each of our units, issue orders
    for (const unit of me.units) {
      // Skip if unit is dead
      if (unit.hp <= 0) continue;

      // Side-aware zone geometry. frontX = zone column facing the enemy.
      const frontX = side === 0 ? this.hillZone.x + this.hillZone.w - 1 : this.hillZone.x;
      const rearX = side === 0 ? this.hillZone.x : this.hillZone.x + this.hillZone.w - 1;
      const outsideX = side === 0 ? this.hillZone.x + this.hillZone.w : this.hillZone.x - 1;
      const entries = [[frontX, this.hillZone.y + 1], [frontX, this.hillZone.y + 2], [outsideX, this.hillZone.y + 1], [outsideX, this.hillZone.y + 2]];
      const inZone = this.isInHillZone(unit, this.hillZone);
      // Count friendly ground capturers currently in the zone (last-capturer guard).
      const zoneCapturers = me.units.filter(u => u.hp > 0 && !u.air && this.isInHillZone(u, this.hillZone));
      const isLastCapturer = inZone && zoneCapturers.length === 1;

      // Movement goal by kind: scouts rush the front slots (they arrive
      // ~50 ticks before MBTs and bank early capture), the MBT anchors the
      // front-centre, aa fires from the rear column (range 7 reaches across
      // the zone), engineer cycles the enemy entry tiles laying mines.
      let moveTarget = null;
      if (unit.kind === "scout") {
        const idx = me.units.filter(u => u.kind === "scout").findIndex(u => u.id === unit.id);
        moveTarget = [frontX + 0.5, this.hillZone.y + (idx === 0 ? 0.5 : 3.5)];
      } else if (unit.kind === "mbt") {
        moveTarget = [frontX + 0.5, this.hillZone.y + 1.5];
      } else if (unit.kind === "aa") {
        moveTarget = [rearX + 0.5, this.hillZone.y + 1.5];
      } else if (unit.kind === "engineer") {
        const nextEntry = unit.minesLeft > 0 ? entries.find(([ex, ey]) => !obs.myMines.some(m => m.x === ex && m.y === ey)) : null;
        moveTarget = nextEntry ? [nextEntry[0] + 0.5, nextEntry[1] + 0.5] : [rearX + 0.5, this.hillZone.y + 2.5];
      } else {
        moveTarget = [this.hillZone.x + this.hillZone.w / 2, this.hillZone.y + this.hillZone.h / 2];
      }

      // Determine target enemy (focus fire)
      const target = this.findFocusTarget(unit, enemies, obs);

      // Retreat below 30% hp — but NEVER abandon the zone as its last capturer.
      if (unit.hp / unit.maxHp < 0.3 && !isLastCapturer) {
        moveTarget = [side === 0 ? 5.5 : map.w - 5.5, unit.y];
      } else if (inZone && target && this.canFireAt(unit, target, obs)) {
        // Stop-to-shoot ONLY inside the zone. Outside the zone, always keep
        // advancing: shooting from outside while the enemy captures loses.
        moveTarget = [unit.x, unit.y];
      }

      // --- Order Generation ---

      // 1. Movement Orders
      if (moveTarget) {
        this.waypoint[unit.id] = moveTarget;
        
        // Re-path condition: Re-path if waypoint is reached, or every 8 ticks, or if unit is air.
        const pathRecheck = (tick - (this.lastPathTick[unit.id] ?? -100)) > 8 || 
                             (unit.air && Math.hypot(unit.x - moveTarget[0], unit.y - moveTarget[1])) < 0.1;
        
        if (pathRecheck) {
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
            this.lastPathTick[unit.id] = tick;
          } else {
            orders.push({ id: unit.id, move: moveTarget });
            this.lastPathTick[unit.id] = tick;
          }
        }
      }

      // 2. Combat Orders
      if (target) {
        if (this.canFireAt(unit, target, obs)) {
          if (unit.kind === "artillery") {
            orders.push({ id: unit.id, fireAt: [target.x + 0.5, target.y + 0.5] });
          } else {
            orders.push({ id: unit.id, fire: target.id });
          }
        }
      }
    }

    return orders;
  },

  // Find the enemy unit with the lowest HP in range
  findFocusTarget(unit, enemies, obs) {
    let target = null;
    let bestScore = Infinity;
    for (const enemy of enemies) {
      if (!unit.air && enemy.air) continue;
      if (!unit.air && enemy.air && Math.hypot(unit.x - enemy.x, unit.y - enemy.y) > 1000) continue;

      if (this.inRange(unit, enemy, obs)) {
        const inZone = this.isInHillZone(enemy, obs.hill);
        const score = enemy.hp - (inZone ? 1000 : 0);
        if (score < bestScore) { bestScore = score; target = enemy; }
      }
    }
    return target;
  },

  // Check if unit is in hill zone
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

  // Check if two units are in range of each other
  inRange(unit, target, obs) {
    const dx = unit.x - target.x;
    const dy = unit.y - target.y;
    const distance = Math.hypot(dx, dy);

    const weaponRange = obs.rules.kinds[unit.kind]?.range;
    
    return distance <= weaponRange;
  },

  // Check if a unit can fire at a target
  canFireAt(unit, target, obs) {
    const distance = Math.hypot(unit.x - target.x, unit.y - target.y);
    const k = obs.rules.kinds[unit.kind];
    
    if (!k) return false;

    const range = k.range;
    const minRange = k.minRange;
    
    return distance <= range && distance >= minRange;
  }
};

// BFS Pathfinding Class
class BFSPathfinder {
  constructor(rules, map) {
    this.rules = rules;
    this.map = map;
  }

  findPath(startX, startY, endX, endY, isAirUnit = false) {
    // If start equals end, return no path
    if (startX === endX && startY === endY) {
      return [];
    }

    // Queue for BFS
    const queue = [[startX, startY]];
    // Visited set to avoid cycles
    const visited = new Set();
    visited.add(`${startX},${startY}`);
    
    // Parent map to reconstruct path
    const parent = new Map();
    parent.set(`${startX},${startY}`, null);

    // Directions: up, down, left, right
    const directions = [[0, -1], [0, 1], [-1, 0], [1, 0]];

    while (queue.length > 0) {
      const [x, y] = queue.shift();
      
      // Check if we reached the target
      if (x === endX && y === endY) {
        // Reconstruct path
        const path = [];
        let current = `${x},${y}`;
        while (current !== null) {
          const [px, py] = current.split(',').map(Number);
          path.unshift([px, py]);
          current = parent.get(current);
        }
        return path;
      }

      // Explore neighbors
      for (const [dx, dy] of directions) {
        const nx = x + dx;
        const ny = y + dy;
        const key = `${nx},${ny}`;

        // Check bounds
        if (nx < 0 || nx >= this.map.w || ny < 0 || ny >= this.map.h) {
          continue;
        }

        // Check if passable
        if (!isAirUnit) {
          const terrainClass = this.map.terrain[ny][nx];
          const speed = this.rules.terrainSpeed[terrainClass];
          if (speed <= 0) {
            continue;
          }
        }

        // Check if already visited
        if (visited.has(key)) {
          continue;
        }

        visited.add(key);
        parent.set(key, `${x},${y}`);
        queue.push([nx, ny]);
      }
    }

    // No path found
    return null;
  }
}
