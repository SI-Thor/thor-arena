const controller = {
  // State variables to persist between ticks
  pathfinder: null,
  lastPathTick: {}, // per-unit: id -> tick of last re-path
  hillZone: null,
  retreatDirection: null,

  hello(h) {
    // Reset state at start of match
    this.pathfinder = null;
    this.lastPathTick = {};
    this.hillZone = null;
    this.retreatDirection = null;
  },

  draft(h) {
    // Draft a standard squad: 2 MBTs, 1 Scout, 1 Engineer
    // Total cost: 30 + 30 + 12 + 18 = 90 (under 100)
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

    // Determine retreat direction (toward own spawn edge)
    if (!this.retreatDirection) {
      this.retreatDirection = side === 0 ? 1 : -1; // Move toward left (0) or right (1)
    }

    // Create pathfinder if needed
    if (!this.pathfinder) {
      this.pathfinder = new BFSPathfinder(obs.rules, map);
    }

    // For each of our units, issue orders
    for (const unit of me.units) {
      // Skip if unit is dead
      if (unit.hp <= 0) continue;

      // Determine target enemy (focus fire)
      const target = this.findFocusTarget(unit, enemies, obs);
      
      // Check if unit should retreat (below 30% hp)
      if (unit.hp / unit.maxHp < 0.3) {
        // Retreat toward own spawn edge
        const retreatTarget = this.getRetreatTarget(unit, side, map);
        orders.push({ id: unit.id, move: retreatTarget });
        
        // Engineer lays mine when retreating
        if (unit.kind === "engineer" && unit.minesLeft > 0) {
          orders.push({ id: unit.id, mine: true });
        }
        continue;
      }

      // If we have a target and can fire, do so
      if (target && this.canFireAt(unit, target, obs)) {
        // Artillery fires indirectly at a tile; everyone else direct-fires
        if (unit.kind === "artillery") {
          orders.push({ id: unit.id, fireAt: [target.x, target.y] });
        } else {
          // Direct fire at enemy unit
          orders.push({ id: unit.id, fire: target.id });
        }
      }

      // Move toward hill zone or target
      let moveTarget = null;
      
      // If we're in the hill zone and have a target, move toward target
      if (this.isInHillZone(unit, this.hillZone)) {
        if (target) {
          // Move toward target if not already attacking
          if (!target || !this.canFireAt(unit, target, obs)) {
            moveTarget = [target.x, target.y];
          }
        } else {
          // Move toward center of hill zone if no target
          moveTarget = [this.hillZone.x + this.hillZone.w/2, this.hillZone.y + this.hillZone.h/2];
        }
      } else {
        // Move toward hill zone
        moveTarget = [this.hillZone.x + this.hillZone.w/2, this.hillZone.y + this.hillZone.h/2];
      }

      // If we have a move target, issue movement order.
      // Waypoints are tile CENTRES (x+0.5, y+0.5): aiming at a tile corner
      // can leave the unit inside the sim arrival radius forever, repathing
      // to the same corner. Track each unit waypoint and re-path when it is
      // reached (within 0.35) or every 15 ticks.
      if (moveTarget) {
        this.waypoint ??= {};
        const wp = this.waypoint[unit.id];
        const atWp = wp && Math.hypot(unit.x - wp[0], unit.y - wp[1]) < 0.35;
        if (tick - (this.lastPathTick[unit.id] ?? -100) > 15 || atWp || !wp) {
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
            this.waypoint[unit.id] = centre;
            this.lastPathTick[unit.id] = tick;
          } else {
            orders.push({ id: unit.id, move: moveTarget });
            this.waypoint[unit.id] = moveTarget;
            this.lastPathTick[unit.id] = tick;
          }
        }
      }

      // Engineer lays mine when entering hill zone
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

  // Check if unit is at waypoint
  isAtWaypoint(unit, waypoint) {
    const unitTileX = Math.floor(unit.x);
    const unitTileY = Math.floor(unit.y);
    const wpX = Math.floor(waypoint[0]);
    const wpY = Math.floor(waypoint[1]);
    return unitTileX === wpX && unitTileY === wpY;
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
