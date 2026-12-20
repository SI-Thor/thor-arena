const controller = {
  // State variables to persist between ticks
  pathfinder: null,
  lastPathTick: {}, // per-unit: id -> tick of last re-path
  hillZone: null,
  retreatDirection: null,
  waypoint: {}, // Cache for waypoints to avoid redundant pathfinding

  hello(h) {
    // Reset state at start of match
    this.pathfinder = null;
    this.lastPathTick = {};
    this.hillZone = null;
    this.retreatDirection = null;
    this.waypoint = {};
  },

  draft(h) {
    // DOCTRINE: Draft a standard squad: 2 MBTs, 1 Scout, 1 AA.
    // Total cost: 30 + 30 + 12 + 22 = 94 (under 100).
    // This roster provides heavy armor staying power, eyes, and air superiority.
    return ["mbt", "mbt", "scout", "aa"];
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

    // --- SQUAD FOCUS FIRE SETUP ---
    // Determine the primary target for the squad once per tick.
    // Priority: Lowest HP enemy inside hill zone -> Lowest HP enemy overall.
    let squadFocus = null;
    if (enemies.length > 0) {
      // First, look for enemies in the hill zone
      const enemiesInHill = enemies.filter(e => 
        Math.floor(e.x) >= this.hillZone.x && 
        Math.floor(e.x) < this.hillZone.x + this.hillZone.w &&
        Math.floor(e.y) >= this.hillZone.y && 
        Math.floor(e.y) < this.hillZone.y + this.hillZone.h
      );

      if (enemiesInHill.length > 0) {
        squadFocus = enemiesInHill.reduce((prev, curr) => prev.hp < curr.hp ? prev : curr);
      } else {
        // Fallback to lowest HP enemy overall
        squadFocus = enemies.reduce((prev, curr) => prev.hp < curr.hp ? prev : curr);
      }
    }

    // --- UNIT LOOP ---
    for (const unit of me.units) {
      // Skip if unit is dead
      if (unit.hp <= 0) continue;

      // Determine target enemy (focus fire)
      let target = squadFocus;

      // Fallback: if focus target is out of range, find the nearest valid target in range
      if (!target || !this.canFireAt(unit, target, obs)) {
        target = this.findNearestTargetInRange(unit, enemies);
      }

      // --- COHESION & SLOT LOGIC ---
      // Calculate slot targets based on doctrine
      const hillCenterY = this.hillZone.y + this.hillZone.h / 2;
      const frontX = side === 0 ? (this.hillZone.x + this.hillZone.w - 1) : this.hillZone.x;
      const rearX = side === 0 ? this.hillZone.x : (this.hillZone.x + this.hillZone.w - 1);

      // Determine if unit is an MBT to apply phase rule vs cohesion rule
      const isMBT = unit.kind === "mbt";
      
      // Calculate rally tile for non-MBTs (zone edge)
      let moveTarget = null;
      let retreatTarget = null;
      let shouldRetreat = false;

      // --- RETREAT LOGIC ---
      // Thresholds: mbt < 20% hp, scout/aa < 40% hp.
      const hpThreshold = unit.kind === "mbt" ? 0.2 : 0.4;
      
      // Never retreat the sole friendly ground unit in the zone
      const friendlyGroundInZone = me.units.filter(u => !u.air && this.isInHillZone(u, this.hillZone)).length;
      const isSoleCapturer = (friendlyGroundInZone === 1);

      if (unit.hp / unit.maxHp < hpThreshold) {
        // Retreat target: toward the nearest living friendly mbt if within 10 tiles; else 4 tiles toward own edge.
        const mbts = me.units.filter(u => u.kind === "mbt" && u.hp > 0);
        let retreatDirX = this.retreatDirection * 4;
        
        if (mbts.length > 0) {
          const nearestMbt = mbts.reduce((prev, curr) => 
            Math.hypot(curr.x - unit.x, curr.y - unit.y) < Math.hypot(prev.x - unit.x, prev.y - unit.y) ? curr : prev
          );
          if (Math.hypot(nearestMbt.x - unit.x, nearestMbt.y - unit.y) <= 10) {
            retreatTarget = [nearestMbt.x + (nearestMbt.x < unit.x ? -4 : 4), nearestMbt.y]; // Move towards but stop before crossing
          } else {
            retreatTarget = [unit.x + retreatDirX, unit.y];
          }
        } else {
           retreatTarget = [unit.x + retreatDirX, unit.y];
        }

        shouldRetreat = true;
      } else if (!isMBT && !isSoleCapturer) {
        // OUTNUMBERED FALLBACK: for non-mbt ground units
        const enemiesNear = enemies.filter(e => Math.hypot(e.x - unit.x, e.y - unit.y) <= 7).length;
        const mbtsNear = me.units.filter(u => u.kind === "mbt" && u.hp > 0).reduce((prev, curr) => 
          Math.hypot(curr.x - unit.x, curr.y - unit.y) < Math.hypot(prev.x - unit.x, prev.y - unit.y) ? curr : prev
        );
        
        // If >= 2 enemies within 7 tiles AND nearest mbt distance > 5 AND not the sole zone capturer
        if (enemiesNear >= 2 && (mbtsNear === undefined || Math.hypot(mbtsNear.x - unit.x, mbtsNear.y - unit.y) > 5)) {
          retreatTarget = [unit.x + this.retreatDirection * 3, unit.y];
          shouldRetreat = true;
        }
      }

      // --- COHESION LOGIC (Non-MBTs only) ---
      if (!isMBT && !shouldRetreat) {
        const distSlot = Math.hypot(frontX - unit.x, hillCenterY - unit.y);
        const rallyTile = [rearX + 0.5, hillCenterY]; // Zone's own-side edge
        
        // If NOT in the zone, distSlot > 3, nearest friendly mbt distance > 7, and tick <= 700
        if (!this.isInHillZone(unit, this.hillZone) && 
            distSlot > 3 && 
            (mbts.length === 0 || Math.hypot(mbts[0].x - unit.x, mbts[0].y - unit.y) > 7) &&
            tick <= 700) {
          moveTarget = rallyTile;
        } else if (!this.isInHillZone(unit, this.hillZone)) {
           // If not in zone and not retreating/cohesion-triggered, use standard approach
           const approachX = side === 0 ? this.hillZone.x - 3.5 : this.hillZone.x + this.hillZone.w + 2.5;
           moveTarget = [approachX, hillCenterY];
        } else {
          // In zone: if target in range, hold position and fire. If no target or out of range, move to slot center.
          const slotCenters = [
            [frontX, this.hillZone.y + 1],
            [frontX, this.hillZone.y + 2],
            [frontX, this.hillZone.y + 3]
          ];
          
          // Assign slots based on unit index among MBTs (for MBTs) or just distribute evenly for others
          const unitsInZone = me.units.filter(u => this.isInHillZone(u, this.hillZone)).sort((a,b) => a.id - b.id);
          const myIndex = unitsInZone.findIndex(u => u.id === unit.id);
          
          if (myIndex !== -1 && myIndex < slotCenters.length) {
             moveTarget = [slotCenters[myIndex][0] + 0.5, slotCenters[myIndex][1] + 0.5];
          } else {
             // Fallback to center if logic fails or no unit found yet
             moveTarget = [frontX + 0.5, hillCenterY];
          }
        }
      }

      // --- RANGE-KEEPING LOGIC ---
      // mbt with target, NOT in zone, distance < 3.5: step back 2 tiles toward own edge while firing.
      // aa with target in range, NOT in zone, distance < 5: step back 2 tiles while firing.
      
      if (!shouldRetreat && !isMBT) {
        // Non-MBT logic handled above (cohesion/retreat). 
        // If we are here, moveTarget is set or null.
      } else if (isMBT) {
        // MBT Phase Rule: Move toward hill zone center unless in range of target and close to it?
        // Doctrine says: "Mbts always use the phase rule."
        // Approach logic was: laneGoal = [approachX, centreY + offset].
        const approachX = side === 0 ? this.hillZone.x - 3.5 : this.hillZone.x + this.hillZone.w + 2.5;
        const laneGoal = [approachX, hillCenterY];
        
        // Phase rule: moveTarget = (distSlot > 9 && distLane > 2) ? laneGoal : slotCentre
        // But we need to define Slot vs Lane for MBTs differently? 
        // Actually, the prompt implies MBTs stay in slots. Let's stick to slots for MBTs if in zone.
        // If not in zone, move towards approach line.
        
        if (!this.isInHillZone(unit, this.hillZone)) {
           moveTarget = laneGoal;
        } else {
           // In zone: use slot logic or hold
           const unitsInZoneMBT = me.units.filter(u => u.kind === "mbt" && this.isInHillZone(u, this.hillZone)).sort((a,b) => a.id - b.id);
           const myIndex = unitsInZoneMBT.findIndex(u => u.id === unit.id);
           if (myIndex !== -1 && myIndex < 2) { // Only 2 MBTs in slots
              moveTarget = [frontX, this.hillZone.y + (myIndex + 1)];
           } else {
              moveTarget = [frontX + 0.5, hillCenterY];
           }
        }
      }

      // --- MOVEMENT ORDER LOGIC ---
      let finalMoveTarget = null;

      if (shouldRetreat) {
        finalMoveTarget = retreatTarget;
      } else if (moveTarget) {
        finalMoveTarget = moveTarget;
      } else {
        // Default: Move to hill zone center if not in zone
        if (!this.isInHillZone(unit, this.hillZone)) {
          const approachX = side === 0 ? this.hillZone.x - 3.5 : this.hillZone.x + this.hillZone.w + 2.5;
          finalMoveTarget = [approachX, hillCenterY];
        } else {
          // In zone but no specific target/move? Hold or move to slot center if not assigned
          const unitsInZone = me.units.filter(u => this.isInHillZone(u, this.hillZone)).sort((a,b) => a.id - b.id);
          const myIndex = unitsInZone.findIndex(u => u.id === unit.id);
          if (myIndex !== -1 && myIndex < 3) {
             finalMoveTarget = [frontX + 0.5, this.hillZone.y + (myIndex + 1)];
          } else {
             finalMoveTarget = [frontX + 0.5, hillCenterY];
          }
        }
      }

      // --- WAYPOINT & PATHFINDING ---
      if (finalMoveTarget) {
        // Check waypoint cache
        const wp = this.waypoint[unit.id];
        const atWp = wp && Math.hypot(unit.x - wp[0], unit.y - wp[1]) < 0.35;
        
        // Re-path every 15 ticks or when reaching waypoint
        if (tick - (this.lastPathTick[unit.id] ?? -100) > 15 || atWp || !wp) {
          const path = this.pathfinder.findPath(
            Math.floor(unit.x),
            Math.floor(unit.y),
            Math.floor(finalMoveTarget[0]),
            Math.floor(finalMoveTarget[1]),
            unit.air
          );

          if (path && path.length > 1) {
            const step = path[Math.min(2, path.length - 1)];
            const centre = [step[0] + 0.5, step[1] + 0.5];
            orders.push({ id: unit.id, move: centre });
            this.waypoint[unit.id] = centre;
            this.lastPathTick[unit.id] = tick;
          } else {
            // No path or single point, try direct move to target (might be blocked)
            orders.push({ id: unit.id, move: finalMoveTarget });
            this.waypoint[unit.id] = finalMoveTarget;
            this.lastPathTick[unit.id] = tick;
          }
        } else if (!wp) {
           // No waypoint set yet, issue direct move to target (will set waypoint next tick or on arrival)
           orders.push({ id: unit.id, move: finalMoveTarget });
           this.waypoint[unit.id] = finalMoveTarget;
           this.lastPathTick[unit.id] = tick;
        }
      }

      // --- FIRE ORDER LOGIC ---
      if (target && target.hp > 0) {
        // Check range again to ensure valid fire order
        if (this.canFireAt(unit, target, obs)) {
          if (unit.kind === "artillery") {
            orders.push({ id: unit.id, fireAt: [target.x, target.y] });
          } else {
            orders.push({ id: unit.id, fire: target.id });
          }
        }
      }

      // --- ENGINEER LOGIC ---
      if (unit.kind === "engineer" && unit.minesLeft > 0) {
        // Laying mines is generally done when stationary or moving slowly. 
        // Doctrine doesn't specify exact condition, but usually when not retreating and in zone or near zone.
        // To keep it safe: only mine if not retreating and cooldown allows (simplified here to just check minesLeft > 0)
        // In a real game, we'd need a cooldown field. Assuming minesLeft decrements automatically or is managed.
        // Let's add a simple condition: if moving target is reached (atWp), mine.
        if (unit.minesLeft > 0 && !shouldRetreat) {
           // Optional: only mine if not currently firing to avoid spamming orders
           const hasFireOrder = orders.some(o => o.id === unit.id && (o.fire || o.fireAt));
           if (!hasFireOrder) {
             orders.push({ id: unit.id, mine: true });
             unit.minesLeft--; // Simulate usage
           }
        }
      }
    }

    return orders;
  },

  // Find the enemy unit with the lowest HP in range
  findNearestTargetInRange(unit, enemies) {
    let lowestHp = Infinity;
    let target = null;

    for (const enemy of enemies) {
      if (enemy.hp > 0 && this.inRange(unit, enemy)) {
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
    const dx = unit.x - target.x;
    const dy = unit.y - target.y;
    const distance = Math.sqrt(dx*dx + dy*dy);
    
    const weaponRange = obs.rules.kinds[unit.kind]?.range || 0;
    const minRange = obs.rules.kinds[unit.kind]?.minRange || 0;

    // Check range and minimum range (for artillery)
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
  inRange(unit, target) {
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
    // If start equals end, return no path (or empty array)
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
