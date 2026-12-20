const controller = {
  // State variables to persist between ticks
  pathfinder: null,
  lastPathTick: {}, // per-unit: id -> tick of last re-path
  hillZone: null,
  waypoint: {}, // Per-unit waypoint storage

  hello(h) {
    // Reset state at start of match
    this.pathfinder = null;
    this.lastPathTick = {};
    this.hillZone = null;
    this.waypoint = {};
  },

  draft(h) {
    // Fixed draft, cost 90, legal at every seed.
    return ["mbt", "mbt", "scout", "engineer"];
  },

  tick(obs) {
    const orders = [];
    const { me, enemies, map, hill, side, tick } = obs;

    // Initialize hill zone if not already set
    if (!this.hillZone) {
      this.hillZone = {
        x: hill.x,
        y: hill.y,
        w: hill.w,
        h: hill.h
      };
    }

    // Create pathfinder if needed
    if (!this.pathfinder) {
      this.pathfinder = new BFSPathfinder(obs.rules, map);
    }

    // For each of our units, issue orders
    for (const unit of me.units) {
      // Skip if unit is dead
      if (unit.hp <= 0) continue;

      // Determine movement goal based on slot
      const slotOffsets = [
        [0.5, 0.5], [3.5, 0.5], [0.5, 3.5], [3.5, 3.5],
        [1.5, 1.5], [2.5, 2.5]
      ];
      const slotIdx = me.units.findIndex(u => u.id === unit.id);
      const off = slotOffsets[slotIdx % slotOffsets.length];
      let moveTarget = [this.hillZone.x + off[0], this.hillZone.y + off[1]];

      // Determine target enemy (focus fire)
      const target = this.findFocusTarget(unit, enemies, obs);

      // Check if unit should retreat (below 30% hp)
      if (unit.hp / unit.maxHp < 0.3) {
        // Retreat toward own spawn edge
        const retreatTarget = [
          side === 0 ? 5.5 : map.w - 5.5,
          unit.y
        ];
        moveTarget = retreatTarget;
      } else {
        // If we are in the hill zone and can fire, stay at current location to fire
        if (target && this.canFireAt(unit, target, obs)) {
          moveTarget = [unit.x, unit.y];
        }
      }

      // --- Order Generation ---

      // 1. Movement Orders
      if (moveTarget) {
        this.waypoint[unit.id] = moveTarget;
        
        // Re-path condition: Re-path if waypoint is reached, or every 15 ticks, or if unit is air.
        const pathRecheck = (tick - (this.lastPathTick[unit.id] ?? -100)) > 15 || 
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
            const step = path[Math.min(2, path.length - 1)];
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

      // 3. Mining Orders
      if (unit.kind === "engineer" && unit.minesLeft > 0 && this.isInHillZone(unit, this.hillZone)) {
        orders.push({ id: unit.id, mine: true });
      }
    }

    return orders;
  },

  // Find the enemy unit with the lowest HP in range
  findFocusTarget(unit, enemies, obs) {
    let lowestHp = Infinity;
    let target = null;

    for (const enemy of enemies) {
      if (this.inRange(unit, enemy, obs)) {
        if (enemy.hp < lowestHp) {
          lowestHp = enemy.hp;
          target = enemy;
        }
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
