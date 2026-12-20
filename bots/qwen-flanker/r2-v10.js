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
        target = this.findNearestTargetInRange(unit, enemies, obs);
      }

      // --- H1 — MBT HELPERS BEFORE THE LOOP ---
      const mbts = me.units.filter(u => u.kind === "mbt");
      const nearestMbt = (unit) => mbts.length ? mbts.reduce((a, b) => Math.hypot(b.x - unit.x, b.y - unit.y) < Math.hypot(a.x - unit.x, a.y - unit.y) ? b : a) : null;
      const nearestMbtDist = (unit) => { const m = nearestMbt(unit); return m ? Math.hypot(m.x - unit.x, m.y - unit.y) : Infinity; };

      // --- H2 — REPLACE THE WHOLE MOVEMENT/RETREAT BLOCK ---
      const hz = this.hillZone;
      const centreY = hz.y + hz.h / 2;
      const frontX = side === 0 ? hz.x + hz.w - 1 : hz.x;
      const rearX = side === 0 ? hz.x : hz.x + hz.w - 1;
      const ownDx = side === 0 ? -1 : 1;
      const inZoneGround = me.units.filter(u => !u.air && this.isInHillZone(u, hz));
      const soleCapturer = inZoneGround.length === 1 && inZoneGround[0].id === unit.id;

      let slot;
      if (unit.kind === "mbt") {
        const mbtIndex = me.units.filter(u => u.kind === "mbt").findIndex(u => u.id === unit.id);
        slot = [frontX, hz.y + 1 + mbtIndex];
      } else if (unit.kind === "aa") slot = [rearX, hz.y + 1];
      else if (unit.kind === "scout") slot = [frontX, hz.y + 3];
      else slot = [frontX, hz.y + 1];
      const slotCentre = [slot[0] + 0.5, slot[1] + 0.5];
      const distSlot = Math.hypot(unit.x - slotCentre[0], unit.y - slotCentre[1]);
      const approachX = side === 0 ? hz.x - 3.5 : hz.x + hz.w + 2.5;
      const laneGoal = [approachX, centreY + (side === 0 ? -3 : 3)];
      const distLane = Math.hypot(unit.x - laneGoal[0], unit.y - laneGoal[1]);
      const rallyTile = [rearX + 0.5, centreY];

      let shouldRetreat = false;
      let retreatTarget = null;
      const hpThreshold = unit.kind === "mbt" ? 0.2 : 0.4;
      if (unit.hp / unit.maxHp < hpThreshold && !soleCapturer) {
        shouldRetreat = true;
        const nm = nearestMbt(unit);
        if (unit.kind !== "mbt" && nm && Math.hypot(nm.x - unit.x, nm.y - unit.y) <= 10) {
          retreatTarget = [nm.x, nm.y];
        } else {
          retreatTarget = [Math.max(0.5, Math.min(map.w - 0.5, unit.x + ownDx * 4)), unit.y];
        }
      } else if (!unit.air && unit.kind !== "mbt" && !soleCapturer) {
        const nearEnemies = enemies.filter(e => Math.hypot(e.x - unit.x, e.y - unit.y) <= 7).length;
        if (nearEnemies >= 2 && nearestMbtDist(unit) > 5) {
          shouldRetreat = true;
          retreatTarget = [Math.max(0.5, Math.min(map.w - 0.5, unit.x + ownDx * 3)), unit.y];
        }
      }

      let moveTarget;
      if (shouldRetreat) {
        moveTarget = retreatTarget;
      } else if (unit.air) {
        moveTarget = [frontX + (side === 0 ? 2.5 : -1.5), centreY];
      } else if (unit.kind === "mbt") {
        moveTarget = (distSlot > 9 && distLane > 2) ? laneGoal : slotCentre;
      } else {
        const rallyApplies = !this.isInHillZone(unit, hz) && distSlot > 3 && nearestMbtDist(unit) > 7 && tick <= 700;
        moveTarget = rallyApplies ? rallyTile : ((distSlot > 9 && distLane > 2) ? laneGoal : slotCentre);
      }
      if (!shouldRetreat && this.isInHillZone(unit, hz) && target && this.canFireAt(unit, target, obs)) {
        moveTarget = [unit.x, unit.y];
      }
      if (!shouldRetreat && target && !this.isInHillZone(unit, hz)) {
        const d = Math.hypot(target.x - unit.x, target.y - unit.y);
        if (unit.kind === "mbt" && d < 3.5) moveTarget = [unit.x + ownDx * 2, unit.y];
        else if (unit.kind === "aa" && d < 5 && this.canFireAt(unit, target, obs)) moveTarget = [unit.x + ownDx * 2, unit.y];
      }
      const finalMoveTarget = moveTarget;

      // --- H5 — CACHED WAYPOINT ORDER ---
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

      // --- H4 — DELETE THE ENGINEER BLOCK ---
      // Removed entire engineer block to prevent mutation and unused logic.
    }

    return orders;
  },

  // Find the enemy unit with the lowest HP in range
  findNearestTargetInRange(unit, enemies, obs) {
    let lowestHp = Infinity;
    let target = null;

    for (const enemy of enemies) {
      if (enemy.hp > 0 && this.inRange(unit, enemy, obs)) {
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
