const controller = {
  // State variables to persist between ticks
  pathfinder: null,
  lastPathTick: {}, // per-unit: id -> tick of last re-path
  waypoint: {},     // per-unit: id -> [x, y] target centre (already centred)
  hillZone: null,    // cached zone {x,y,w,h}

  hello(h) {
    // Reset state at start of match
    this.pathfinder = null;
    this.lastPathTick = {};
    this.waypoint = {};
    this.hillZone = null;
  },

  draft(h) {
    // Draft a fixed legal roster: vision (scout, drone), muscle (mbt), AA coverage, engineer for mines.
    // Total cost: 30 + 12 + 14 + 22 + 18 = 96 (under 100)
    return ["mbt", "scout", "drone", "aa", "engineer"];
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

      // Determine target enemy (focus fire): lowest HP visible enemy in range, preferring enemies in hill zone
      const target = this.findFocusTarget(unit, enemies, obs);
      
      // Check if unit should retreat (below 25% hp) - but not the sole capturer
      let retreatCondition = false;
      if (unit.hp / unit.maxHp < 0.25) {
        retreatCondition = true;
      }

      if (retreatCondition) {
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

      // Determine movement goal - Two-phase lane→slot design with cohesion and range-keeping
      const hz = this.hillZone;
      const centreX = hz.x + hz.w / 2, centreY = hz.y + hz.h / 2;
      
      // Slot inside the zone (tile coords) - staggered to avoid stacking
      let slot;
      if (unit.kind === "mbt") {
        // Alternate slots for mbts to avoid stacking
        const mbtIndex = me.units.filter(u => u.kind === "mbt").length;
        slot = [hz.x + hz.w - 1, hz.y + 1 + (mbtIndex % 2)];
      } else if (unit.kind === "aa") {
        // AA stays back to cover the zone from rear
        slot = [hz.x, hz.y + 2];
      } else if (unit.kind === "scout") {
        slot = [hz.x + hz.w - 1, hz.y + 2];
      } else if (unit.kind === "engineer") {
        // Engineer cycles between entry tiles for mining
        const mineCount = obs.myMines.length;
        slot = [hz.x + hz.w - 1, hz.y + 1 + (mineCount % 2)];
      } else { // drone
        slot = [hz.x + hz.w - 1, hz.y + 1]; 
      }
      
      const slotCentre = [slot[0] + 0.5, slot[1] + 0.5];
      let moveTarget;
      
      if (unit.air) {
        // Drone: vision screen over the zone's enemy edge
        moveTarget = [slot[0] + (side === 0 ? 2.5 : -1.5), centreY];
      } else if (unit.kind === "scout") {
        // Scout waits at lane goal until an mbt is close, then converges to slot
        const mbtNear = me.units.some(u => u.kind === "mbt" && Math.hypot(u.x - centreX, u.y - centreY) < 8);
        moveTarget = mbtNear ? slotCentre : [slot[0], centreY + (side === 0 ? -4 : 4)];
      } else {
        // Ground units: check distance to slot vs lane goal
        const distSlot = Math.hypot(unit.x - slotCentre[0], unit.y - slotCentre[1]);
        const laneGoal = [slot[0], centreY + (side === 0 ? -4 : 4)];
        const distLane = Math.hypot(unit.x - laneGoal[0], unit.y - laneGoal[1]);
        // Phase 1: flank lane (offset in Y). Phase 2: converge to slot.
        moveTarget = (distSlot > 12 && distLane > 2) ? laneGoal : slotCentre;
      }
      
      // In zone + target in range: stay on slot and shoot (never chase target position)
      if (this.isInHillZone(unit, hz) && target && this.canFireAt(unit, target, obs)) {
        moveTarget = [unit.x, unit.y];
      }

      // Range-keeping for MBT: step back while firing to maintain DPS
      if (unit.kind === "mbt" && target && !this.isInHillZone(unit, hz)) {
        const d = Math.hypot(target.x - unit.x, target.y - unit.y);
        if (d < 4.5) moveTarget = [unit.x + (side === 0 ? -2 : 2), unit.y];
      }

      // AA positioning: hold position and fire while at least one friendly ground unit is in the zone
      const inZoneGround = me.units.filter(u => !u.air && this.isInHillZone(u, hz)).length > 0;
      if (unit.kind === "aa" && target && this.canFireAt(unit, target, obs) && inZoneGround) {
        moveTarget = [unit.x, unit.y];
      }

      // Screen kiting: scout and drone fall back instead of dying alone
      if ((unit.kind === "scout" || unit.kind === "drone") && target) {
        const d = Math.hypot(target.x - unit.x, target.y - unit.y);
        const mbtClose = me.units.some(u => u.kind === "mbt" && Math.hypot(u.x - unit.x, u.y - unit.y) < 6);
        if (d < 3.5 && !mbtClose) {
          moveTarget = [unit.x + (side === 0 ? -3 : 3), unit.y];
        }
      }

      // If we have a move target, issue movement order.
      // Waypoints are tile CENTRES (x+0.5, y+0.5). Re-path when reached (within 0.35) or every 20 ticks.
      if (moveTarget) {
        const wp = this.waypoint[unit.id];
        const atWp = wp && Math.hypot(unit.x - wp[0], unit.y - wp[1]) < 0.35;
        
        // Re-compute path every 20 ticks, or if arrived, or if no waypoint set
        if (tick - (this.lastPathTick[unit.id] ?? -100) > 20 || atWp || !wp) {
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
          // Use cached waypoint - wp is already a tile centre
          orders.push({ id: unit.id, move: wp });
        }

      }

    }

    return orders;
  },

  // Find the enemy unit with the lowest HP in range, preferring enemies in hill zone
  findFocusTarget(unit, enemies, obs) {
    let target = null;
    let bestScore = Infinity;
    for (const enemy of enemies) {
      if (!this.inRange(unit, enemy, obs)) continue;
      const inZone = this.isInHillZone(enemy, obs.hill);
      // Prefer enemies in the hill zone (they block capture), then lowest HP
      const score = enemy.hp - (inZone ? 1000 : 0);
      if (score < bestScore) { 
        bestScore = score; 
        target = enemy; 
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

    // Queue for BFS using index pointer for performance
    const queue = [[{x: startX + 0.5, y: startY + 0.5}]];
    // Visited set to avoid cycles (use string keys for floats with precision)
    const visited = new Set();
    visited.add((startX + 0.5).toFixed(2) + "," + (startY + 0.5).toFixed(2));
    
    // Parent map to reconstruct path
    const parent = new Map();
    parent.set(`${startX},${startY}`, null);

    // Directions: up, down, left, right
    const directions = [[0, -1], [0, 1], [-1, 0], [1, 0]];

    let qi = 0;
    while (qi < queue.length) {
      const path = queue[qi];
      qi++;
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
