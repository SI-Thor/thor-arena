const controller = {
  // State variables to persist between ticks
  pathfinder: null,
  lastPathTick: {}, // per-unit: id -> tick of last re-path
  waypoint: {},     // per-unit: id -> [x, y] target centre
  hillZone: null,    // cached zone {x,y,w,h}

  hello(h) {
    // Reset state at start of match
    this.pathfinder = null;
    this.lastPathTick = {};
    this.waypoint = {};
    this.hillZone = null;
  },

  draft(h) {
    // Draft a fixed legal roster: vision (scout, drone), muscle (mbt), utility (engineer)
    // Total cost: 30 + 12 + 14 + 18 = 74 (under 100)
    return ["mbt", "scout", "drone", "engineer"];
  },

  tick(obs) {
    const orders = [];
    const { me, enemies, map, hill, side, tick } = obs;
    
    // Initialize hill zone if not already set (read directly from obs.hill)
    if (!this.hillZone) {
      this.hillZone = {
        x: hill.x,
        y: hill.y,
        w: hill.w,
        h: hill.h
      };
    }

    // Create pathfinder if needed (BFS over passable tiles)
    if (!this.pathfinder) {
      this.pathfinder = new BFSPathfinder(obs.rules, map);
    }

    // For each of our units, issue orders
    for (const unit of me.units) {
      // Skip if unit is dead
      if (unit.hp <= 0) continue;

      // Determine target enemy (focus fire): lowest HP visible enemy in range
      const target = this.findFocusTarget(unit, enemies, obs);
      
      // Check if unit should retreat (below 25% hp)
      if (unit.hp / unit.maxHp < 0.25) {
        // Retreat toward own spawn edge
        const retreatTarget = this.getRetreatTarget(unit, side, map);
        orders.push({ id: unit.id, move: retreatTarget });
        
        // Engineer lays mine when retreating (if cooldown elapsed and minesLeft > 0)
        if (unit.kind === "engineer" && unit.minesLeft > 0 && !unit.stun) {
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
          // Direct fire at enemy unit (mbt, scout, engineer, aa)
          orders.push({ id: unit.id, fire: target.id });
        }
      }

      // Determine movement goal
      let moveTarget = null;
      
      // If we're in the hill zone and have a target, move toward target if not already attacking
      if (this.isInHillZone(unit, this.hillZone)) {
        if (target) {
          // Move toward target if not already attacking or out of range
          if (!target || !this.canFireAt(unit, target, obs)) {
            moveTarget = [target.x, target.y];
          }
        } else {
          // Move toward center of hill zone if no target (spread across slots)
          const centreX = this.hillZone.x + this.hillZone.w / 2;
          const centreY = this.hillZone.y + this.hillZone.h / 2;
          moveTarget = [centreX, centreY];
        }
      } else {
        // Move toward hill zone (flank approach: offset from direct line)
        const centreX = this.hillZone.x + this.hillZone.w / 2;
        const centreY = this.hillZone.y + this.hillZone.h / 2;
        
        // Flank offsets: units on left side of map go north, right side go south (or vice versa)
        // This creates two lanes approaching the hill from sides
        const offset = side === 0 ? -6 : 6; 
        moveTarget = [centreX + offset, centreY];
      }

      // If we have a move target, issue movement order.
      // Waypoints are tile CENTRES (x+0.5, y+0.5). Re-path when reached (within 0.35) or every 15 ticks.
      if (moveTarget) {
        const wp = this.waypoint[unit.id];
        const atWp = wp && Math.hypot(unit.x - wp[0], unit.y - wp[1]) < 0.35;
        
        // Re-compute path every 15 ticks, or if arrived, or if no waypoint set
        if (tick - (this.lastPathTick[unit.id] ?? -100) > 15 || atWp || !wp) {
          const startTileX = Math.floor(unit.x);
          const startTileY = Math.floor(unit.y);
          const targetTileX = Math.floor(moveTarget[0]);
          const targetTileY = Math.floor(moveTarget[1]);
          
          // Air units ignore terrain passability
          const path = this.pathfinder.findPath(
            startTileX,
            startTileY,
            targetTileX,
            targetTileY,
            unit.air
          );
          
          if (path && path.length > 1) {
            // Use first step of the BFS path (skip start tile)
            const step = path[1]; 
            const centre = [step[0] + 0.5, step[1] + 0.5];
            orders.push({ id: unit.id, move: centre });
            this.waypoint[unit.id] = centre;
            this.lastPathTick[unit.id] = tick;
          } else if (path) {
            // Fallback to direct target if path is short or null but we still want to move there
            const centre = [moveTarget[0] + 0.5, moveTarget[1] + 0.5];
            orders.push({ id: unit.id, move: centre });
            this.waypoint[unit.id] = centre;
            this.lastPathTick[unit.id] = tick;
          } else {
            // No path found (blocked or air), try direct movement order
            const centre = [moveTarget[0] + 0.5, moveTarget[1] + 0.5];
            orders.push({ id: unit.id, move: centre });
            this.waypoint[unit.id] = centre;
            this.lastPathTick[unit.id] = tick;
          }
        } else if (wp) {
          // Use cached waypoint
          const centre = [wp[0] + 0.5, wp[1] + 0.5];
          orders.push({ id: unit.id, move: centre });
        }
      }

      // Engineer lays mine when entering hill zone (if cooldown elapsed and minesLeft > 0)
      if (unit.kind === "engineer" && unit.minesLeft > 0 && !unit.stun && this.isInHillZone(unit, this.hillZone)) {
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
    
    // Get weapon range from rules (NOT from unit object)
    const weaponRange = obs.rules.kinds[unit.kind]?.range || 0;
    const minRange = obs.rules.kinds[unit.kind]?.minRange || 0;
    
    // Check if in range and not too close
    return distance <= weaponRange && distance >= minRange;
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
    const distance = Math.sqrt(dx*dx + dy*dy);
    // Use weapon range from rules for all units (including scouts/drone if they have weapons)
    const weaponRange = obs.rules.kinds[unit.kind]?.range || 0;
    return distance <= weaponRange;
  },

  // Get retreat target (move toward own spawn edge)
  getRetreatTarget(unit, side, map) {
    // Move toward the edge of the map on the side of the unit
    const targetX = side === 0 ? 5 : map.w - 5;
    const targetY = unit.y;
    return [targetX, targetY];
  }
};

// BFS Pathfinding Class
class BFSPathfinder {
  constructor(rules, map) {
    this.rules = rules;
    this.map = map;
  }

  findPath(startX, startY, endX, endY, isAirUnit = false) {
    // If start equals end, return empty path
    if (startX === endX && startY === endY) {
      return [];
    }

    // Queue for BFS
    const queue = [[{x: startX + 0.5, y: startY + 0.5}]];
    // Visited set to avoid cycles (use string keys for floats with precision)
    const visited = new Set();
    visited.add((startX + 0.5).toFixed(2) + "," + (startY + 0.5).toFixed(2));
    
    // Parent map to reconstruct path
    const parent = new Map();
    parent.set(`${startX},${startY}`, null);

    // Directions: up, down, left, right
    const directions = [[0, -1], [0, 1], [-1, 0], [1, 0]];

    while (queue.length > 0) {
      const path = queue.shift();
      const last = path[path.length - 1];

      // Check if we reached the target (within small epsilon for float comparison)
      if (Math.abs(last.x - endX) < 0.1 && Math.abs(last.y - endY) < 0.1) {
        // Reconstruct path
        const fullPath = [];
        let current = `${last.x.toFixed(2)},${last.y.toFixed(2)}`;
        while (current !== null) {
          const [px, py] = current.split(',').map(Number);
          fullPath.push([px, py]);
          current = parent.get(current);
        }
        return fullPath;
      }

      // Explore neighbors
      for (const [dx, dy] of directions) {
        const nx = Math.floor(last.x + dx);
        const ny = Math.floor(last.y + dy);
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
        parent.set(key, `${last.x.toFixed(2)},${last.y.toFixed(2)}`);
        queue.push([...path, {x: nx + 0.5, y: ny + 0.5}]);
      }
    }

    // No path found
    return [];
  }
};

module.exports = controller;
