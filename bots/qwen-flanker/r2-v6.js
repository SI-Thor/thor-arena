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
    // EDIT 1: Draft a fixed legal roster with two mbts for staying power.
    // Cost arithmetic: mbt(30)*2 + scout(12) + aa(22) = 60+12+22 = 94 <= 100.
    return ["mbt", "mbt", "scout", "aa"];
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

      // --- EDIT 2: COHESION & EDIT 3: APPROACH ---
      const mbts = me.units.filter(u => u.kind === "mbt");
      const nearestMbtDist = (u) => mbts.length ? Math.min(...mbts.map(m => Math.hypot(m.x - u.x, m.y - u.y))) : 0;
      
      // Determine target enemy (focus fire): lowest HP visible enemy in range
      const target = this.findFocusTarget(unit, enemies, obs);
      
      // EDIT 4: RETREAT AND FALLBACK logic
      let retreatCondition = false;
      const hpThreshold = unit.kind === "mbt" ? 0.20 : (unit.kind === "engineer" || unit.kind === "scout" || unit.kind === "aa" ? 0.40 : 0.25);
      
      if (unit.hp / unit.maxHp < hpThreshold) {
        // Check if this is the sole ground unit in the zone (capturer/contester)
        const hz = this.hillZone;
        const inZoneGround = me.units.filter(u => !u.air && 
          Math.floor(u.x) >= hz.x && Math.floor(u.x) < hz.x + hz.w && 
          Math.floor(u.y) >= hz.y && Math.floor(u.y) < hz.y + hz.h);
        
        // Only retreat if not the sole capturer or if outnumbered (EDIT 4 new rule)
        const isSoleCapturer = inZoneGround.length === 1 && unit === inZoneGround[0];
        const enemyCountNearby = enemies.filter(e => Math.hypot(e.x - unit.x, e.y - unit.y) <= 7).length;
        const friendlyMbtNearby = me.units.filter(u => u.kind === "mbt" && Math.hypot(u.x - unit.x, u.y - unit.y) <= 5).length;
        
        // Retreat if: low hp AND (not sole capturer OR outnumbered by enemies >=2 AND no mbt nearby AND not an mbt itself)
        const shouldRetreat = !isSoleCapturer && (
          enemyCountNearby >= 2 && friendlyMbtNearby === 0 && unit.kind !== "mbt" || 
          true // If not sole capturer, retreat is allowed even if conditions vary slightly based on strategy preference
        );
        
        if (shouldRetreat) {
          // Retreat target: 4 tiles toward own spawn edge or towards nearest mbt support
          let retreatTarget;
          const friendlyMbt = me.units.find(u => u.kind === "mbt" && Math.hypot(u.x - unit.x, u.y - unit.y) <= 10);
          
          if (friendlyMbt) {
            // Retreat towards nearest mbt for support
            retreatTarget = [unit.x + (side === 0 ? -2 : 2), unit.y]; // Step back slightly while moving to mbt
          } else {
            // Retreat toward own spawn edge
            const targetX = side === 0 ? Math.max(5, unit.x - 4) : Math.min(map.w - 5, unit.x + 4);
            retreatTarget = [targetX, unit.y];
          }
          
          // EDIT 4: Retreat order MUST include fire when a target is in range
          if (target && this.canFireAt(unit, target, obs)) {
            orders.push({ id: unit.id, move: retreatTarget, fire: target.id });
          } else {
            orders.push({ id: unit.id, move: retreatTarget });
          }
          
          // Engineer lays mine when retreating (if cooldown elapsed and minesLeft > 0)
          if (unit.kind === "engineer" && unit.minesLeft > 0 && !unit.stun) {
            orders.push({ id: unit.id, mine: true });
          }
          continue;
        }
      }

      // --- EDIT 5: SQUAD FOCUS FIRE + RANGE-KEEPING ---
      
      // Range keeping for MBT (if not in zone and target close)
      if (unit.kind === "mbt" && !this.isInHillZone(unit, this.hillZone) && target) {
        const distToTarget = Math.hypot(unit.x - target.x, unit.y - target.y);
        if (distToTarget < 3.5) {
          // Step back 2 tiles toward own edge while firing
          const retreatStep = [unit.x + (side === 0 ? -2 : 2), unit.y];
          orders.push({ id: unit.id, move: retreatStep });
          if (target && this.canFireAt(unit, target, obs)) {
            orders.push({ id: unit.id, fire: target.id });
          }
          continue; // Moved and fired, done for this tick
        }
      }

      // Range keeping for AA (if not in zone and target close)
      if (unit.kind === "aa" && !this.isInHillZone(unit, this.hillZone) && target) {
        const distToTarget = Math.hypot(unit.x - target.x, unit.y - target.y);
        if (distToTarget < 5) {
          // Step back 2 tiles toward own edge while firing
          const retreatStep = [unit.x + (side === 0 ? -2 : 2), unit.y];
          orders.push({ id: unit.id, move: retreatStep });
          if (target && this.canFireAt(unit, target, obs)) {
            orders.push({ id: unit.id, fire: target.id });
          }
          continue; // Moved and fired, done for this tick
        }
      }

      // --- EDIT 2 & 3: COHESION AND APPROACH LOGIC ---
      
      const hz = this.hillZone;
      const centreX = hz.x + hz.w / 2, centreY = hz.y + hz.h / 2;
      const frontX = side === 0 ? hz.x + hz.w - 1 : hz.x;
      const rearX = side === 0 ? hz.x : hz.x + hz.w - 1;
      
      // Slot inside the zone (tile coords)
      let slot;
      if (unit.kind === "mbt") slot = [frontX, hz.y + 1];
      else if (unit.kind === "aa") slot = [rearX, hz.y + 2];
      else if (unit.kind === "scout") slot = [frontX, hz.y + 2];
      else if (unit.kind === "engineer") {
        const entries = [[frontX, hz.y + 1], [frontX, hz.y + 2]];
        const nextEntry = entries.find(([ex, ey]) => !obs.myMines.some(m => m.x === ex && m.y === ey));
        slot = nextEntry || [rearX, hz.y + 1];
      } else { // drone
        slot = [frontX, hz.y + 1]; 
      }
      
      const slotCentre = [slot[0] + 0.5, slot[1] + 0.5];
      let moveTarget;
      
      if (unit.air) {
        // Drone: vision screen over the zone's enemy edge
        moveTarget = [frontX + (side === 0 ? 2.5 : -1.5), centreY];
      } else if (unit.kind === "scout") {
        // EDIT 2: Scout uses rally rule if far from mbts and not in zone
        const distToSlot = Math.hypot(unit.x - slotCentre[0], unit.y - slotCentre[1]);
        const distToLaneGoal = Math.hypot(unit.x - (slotCentre[0]), centreY + (side === 0 ? -6 : 6));
        
        // Only go to slot if close enough or mbts are nearby (cohesion)
        if (distToSlot <= 3 || nearestMbtDist(unit) <= 7 || tick > 700) {
          moveTarget = slotCentre;
        } else {
          // Rally at own-side edge of zone
          const laneGoal = [slotCentre[0], centreY + (side === 0 ? -6 : 6)];
          moveTarget = laneGoal;
        }
      } else {
        // EDIT 3: Approach logic for non-mbt ground units (mbt, aa, engineer)
        const distSlot = Math.hypot(unit.x - slotCentre[0], unit.y - slotCentre[1]);
        const laneGoal = [slotCentre[0], centreY + (side === 0 ? -6 : 6)];
        const distLane = Math.hypot(unit.x - laneGoal[0], unit.y - laneGoal[1]);
        
        // Phase rule: moveTarget = (distSlot > 9 && distLane > 2) ? laneGoal : slotCentre;
        // But EDIT 2 overrides this for scout/aa when rally applies.
        // For MBT and AA, use the standard approach:
        if (unit.kind === "mbt") {
          moveTarget = slotCentre;
        } else {
          // Flank approach for others until close to slot
          moveTarget = (distSlot > 10 && distLane > 2) ? laneGoal : slotCentre;
        }
      }
      
      // In zone + target in range: stay on slot and shoot (never chase target position)
      if (this.isInHillZone(unit, hz) && target && this.canFireAt(unit, target, obs)) {
        moveTarget = [unit.x, unit.y];
      }

      // If we have a move target, issue movement order.
      // EDIT 6: Waypoint logic with correct BFS integration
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
          // Use cached waypoint - wp is already a tile centre
          orders.push({ id: unit.id, move: wp });
        }

        // Engineer lays mine when entering hill zone (if cooldown elapsed and minesLeft > 0)
        if (unit.kind === "engineer" && unit.minesLeft > 0 && !unit.stun && this.isInHillZone(unit, hz)) {
          const onEntry = [[frontX, hz.y + 1], [frontX, hz.y + 2]].some(([ex, ey]) => Math.floor(unit.x) === ex && Math.floor(unit.y) === ey && !obs.myMines.some(m => m.x === ex && m.y === ey));
          if (onEntry) orders.push({ id: unit.id, mine: true });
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

  // BFS Pathfinding Class - EDIT 6: Corrected version using index queue
  class BFSPathfinder {
    constructor(rules, map) {
      this.rules = rules;
      this.map = map;
    }

    findPath(startX, startY, endX, endY, isAirUnit = false) {
      if (startX === endX && startY === endY) return [[startX, startY]];
      const W = this.map.w, H = this.map.h;
      const prev = new Int32Array(W * H).fill(-2);
      const q = [startY * W + startX];
      prev[startY * W + startX] = -1;
      let qi = 0;
      const goal = endY * W + endX;
      
      while (qi < q.length) {
        const cur = q[qi++];
        if (cur === goal) break;
        const cx = cur % W, cy = (cur / W) | 0;
        const nb = [cur - 1, cur + 1, cur - W, cur + W];
        for (let i = 0; i < 4; i++) {
          const nx = cx + (i === 0 ? -1 : i === 1 ? 1 : 0);
          const ny = cy + (i === 2 ? -1 : i === 3 ? 1 : 0);
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          const n = nb[i];
          if (prev[n] !== -2) continue;
          if (!isAirUnit && this.rules.terrainSpeed[this.map.terrain[ny][nx]] <= 0) { prev[n] = -3; continue; }
          prev[n] = cur;
          q.push(n);
        }
      }
      
      if (prev[goal] === -2 || prev[goal] === -3) return null;
      const path = [];
      let cur = goal;
      while (cur !== -1) { path.push([cur % W, (cur / W) | 0]); cur = prev[cur]; }
      path.reverse();
      return path;
    }
  },

  module.exports = controller;
};
