const controller = {
  // State variables to persist between ticks
  pathfinder: null,
  lastPathTick: {},
  hillZone: null,
  waypoint: {},
  retreatDirection: null,
  mineEntryTiles: [],
  mineCooldownTracker: {},

  hello(h) {
    // Reset state at start of match
    this.pathfinder = null;
    this.lastPathTick = {};
    this.hillZone = null;
    this.waypoint = {};
    this.retreatDirection = null;
    this.mineEntryTiles = [];
    this.mineCooldownTracker = {};
  },

  draft(h) {
    // Fixed roster: 2 MBTs, 1 Engineer, 1 Support (98 cost)
    return ["mbt", "mbt", "engineer", "support"];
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

    // Precompute mine entry tiles (enemy-side edge of hill zone)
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

    // For each of our units, issue orders
    for (const unit of me.units) {
      // Skip if unit is dead
      if (unit.hp <= 0) continue;

      // Determine target enemy (focus fire: lowest HP in range)
      const target = this.findFocusTarget(unit, enemies, obs);
      
      // Check if unit should retreat (below 25% hp and not last capturing)
      if (unit.hp / unit.maxHp < 0.25) {
        // Retreat toward own spawn edge
        const retreatTarget = this.getRetreatTarget(unit, side, map);
        orders.push({ id: unit.id, move: retreatTarget });
        
        // Engineer lays mine when retreating
        if (unit.kind === "engineer" && unit.minesLeft > 0) {
          orders.push({ id: unit.id, mine: true });
        }
        continue;
      }

      // Range check: only fire if target is within weapon range
      const canFire = target && this.canFireAt(unit, target, obs);
      
      // If in range, hold position and fire (combined order)
      if (canFire) {
        if (unit.kind === "artillery") {
          orders.push({ id: unit.id, fireAt: [target.x, target.y] });
        } else {
          orders.push({ id: unit.id, fire: target.id });
        }
      }

      // Movement logic: move to assigned slot in hill zone
      let moveTarget = null;
      
      // Assign slots based on unit type and position in squad
      const slot = this.getSlot(unit);
      if (slot) {
        moveTarget = slot;
      }

      // If no slot assigned yet, move toward hill zone center
      if (!moveTarget) {
        moveTarget = [this.hillZone.x + this.hillZone.w/2, this.hillZone.y + this.hillZone.h/2];
      }

      // Issue movement order with tile centre aiming
      const centre = [Math.floor(moveTarget[0]) + 0.5, Math.floor(moveTarget[1]) + 0.5];
      orders.push({ id: unit.id, move: centre });

      // Engineer mines on hill zone entry tiles
      if (unit.kind === "engineer" && unit.minesLeft > 0 && this.isInHillZone(unit, this.hillZone)) {
        const entryIndex = this.mineEntryTiles.findIndex(tile => 
          tile[0] === Math.floor(unit.x) && tile[1] === Math.floor(unit.y)
        );
        if (entryIndex !== -1) {
          const nextTileIndex = (entryIndex + 1) % this.mineEntryTiles.length;
          const nextTile = this.mineEntryTiles[nextTileIndex];
          if (!this.mineCooldownTracker[unit.id] || tick - this.mineCooldownTracker[unit.id] >= 100) {
            orders.push({ id: unit.id, mine: true });
            this.mineCooldownTracker[unit.id] = tick;
          }
        }
      }
    }

    return orders;
  },

  // Find the enemy unit with the lowest HP in range
  findFocusTarget(unit, enemies, obs) {
    let lowestHp = Infinity;
    let target = null;

    for (const enemy of enemies) {
      // Check if enemy is in range
      if (this.inRange(unit, enemy, obs)) {
        if (enemy.hp < lowestHp) {
          lowestHp = enemy.hp;
          target = enemy;
        }
      }
    }

    return target;
  },

  // Check if a unit can fire at a target
  canFireAt(unit, target, obs) {
    // Calculate distance
    const dx = unit.x - target.x;
    const dy = unit.y - target.y;
    const distance = Math.sqrt(dx*dx + dy*dy);
    
    // Get weapon range from rules
    const weaponRange = obs.rules.kinds[unit.kind]?.range || 0;
    
    // Check if in range
    return distance <= weaponRange;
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

  // Get assigned slot in hill zone based on unit type and position
  getSlot(unit) {
    // Find MBTs in squad
    const mbtUnits = me.units.filter(u => u.kind === "mbt");
    const supportUnits = me.units.filter(u => u.kind === "support");
    const engineerUnits = me.units.filter(u => u.kind === "engineer");
    
    // Assign slots based on unit type and order in squad
    if (unit.kind === "mbt") {
      const mbtIndex = mbtUnits.findIndex(u => u.id === unit.id);
      if (mbtIndex === 0) {
        // Front MBT: enemy-facing edge
        return [this.hillZone.x + this.hillZone.w - 1, this.hillZone.y + 1];
      } else if (mbtIndex === 1) {
        // Rear MBT: slightly behind front MBT
        return [this.hillZone.x + this.hillZone.w - 1, this.hillZone.y + 3];
      }
    } else if (unit.kind === "support") {
      // Support: behind front MBT
      if (mbtUnits.length > 0) {
        const frontMbt = mbtUnits[0];
        return [frontMbt.x, frontMbt.y + 1];
      }
    } else if (unit.kind === "engineer") {
      // Engineer: near front but ready to mine entry tiles
      if (mbtUnits.length > 0) {
        const frontMbt = mbtUnits[0];
        return [frontMbt.x, frontMbt.y];
      }
    }
    
    return null;
  },

  // Get retreat target (move toward own spawn edge)
  getRetreatTarget(unit, side, map) {
    // Move toward the edge of the map on the side of the unit
    const targetX = side === 0 ? 5 : map.w - 5;
    const targetY = unit.y;
    return [targetX, targetY];
  },

  // Check if two units are in range of each other
  inRange(unit, target, obs) {
    const dx = unit.x - target.x;
    const dy = unit.y - target.y;
    const distance = Math.sqrt(dx*dx + dy*dy);
    const weaponRange = obs.rules.kinds[unit.kind]?.range || 0;
    return distance <= weaponRange;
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
