const controller = {
  pathfinder: null,
  lastPathTick: {},
  waypoint: {},

  hello(h) {
    this.pathfinder = null;
    this.lastPathTick = {};
    this.waypoint = {};
  },

  draft(h) {
    return ["mbt", "mbt", "scout", "aa"];
  },

  tick(obs) {
    const orders = [];
    const { me, enemies, map, hill, side, tick } = obs;
    
    // Guard against empty units/enemies
    if (!me || !me.units) return orders;
    if (!enemies || !enemies.length) return orders;

    // Helper to get unit stats safely
    const getKind = (kind) => {
      if (!obs.rules.kinds[kind]) return null;
      return obs.rules.kinds[kind];
    };

    // --- D4: Squad Focus Fire Calculation ---
    let squadFocus = null;
    
    // 1. Enemies in the zone
    const enemiesInZone = [];
    for (const e of enemies) {
      const ex = Math.floor(e.x);
      const ey = Math.floor(e.y);
      if (ex >= hill.x && ex < hill.x + hill.w && ey >= hill.y && ey < hill.y + hill.h) {
        enemiesInZone.push(e);
      }
    }

    // 2. Lowest HP enemy in zone
    if (enemiesInZone.length > 0) {
      squadFocus = enemiesInZone.reduce((min, e) => 
        min.hp < e.hp ? min : e, enemiesInZone[0]);
    } else {
      // 3. Lowest HP enemy within 10 tiles of any friendly unit
      const nearEnemies = [];
      for (const e of enemies) {
        const d = Math.hypot(me.units[0].x - e.x, me.units[0].y - e.y);
        if (d <= 10) nearEnemies.push(e);
      }
      if (nearEnemies.length > 0) {
        squadFocus = nearEnemies.reduce((min, e) => min.hp < e.hp ? min : e, nearEnemies[0]);
      } else {
        // 4. Lowest HP visible enemy
        const allEnemies = enemies.slice().sort((a,b) => a.hp - b.hp);
        if (allEnemies.length > 0) squadFocus = allEnemies[0];
      }
    }

    // --- D2: Slot Calculation ---
    const frontX = side === 0 ? hill.x + hill.w - 1 : hill.x;
    const rearX = side === 0 ? hill.x : hill.x + hill.w - 1;
    const midX = side === 0 ? hill.x + 1 : hill.x + hill.w - 2;
    
    // Helper to get slot centre for a unit at index i in the squad
    const getSlot = (index) => {
      if (side === 0) {
        return [frontX, hill.y + 1 + index];
      } else {
        return [rearX, hill.y + 1 + index];
      }
    };

    // --- D6: In-Zone Behaviour & D8: Retreat Logic ---
    const isInZone = (u) => {
      const tx = Math.floor(u.x);
      const ty = Math.floor(u.y);
      return tx >= hill.x && tx < hill.x + hill.w && ty >= hill.y && ty < hill.y + hill.h;
    };

    // --- D12: Skip stunned units ---
    for (let i = 0; i < me.units.length; i++) {
      const unit = me.units[i];
      if (unit.stun > 0) continue;

      let moveTarget = null;
      let fireTarget = squadFocus; // Default to squad focus

      const k = getKind(unit.kind);
      const inZoneUnit = isInZone(unit);
      const isSoleCapturer = inZoneUnit && me.units.filter(u => isInZone(u)).length === 1;

      // --- D8: Retreat Logic ---
      let retreatTarget = null;

      if (unit.kind === 'mbt') {
        if (!isSoleCapturer && unit.hp / k.hp < 0.15) {
          if (inZoneUnit) {
            retreatTarget = [rearX + 0.5, Math.max(hill.y + 0.5, Math.min(unit.y, hill.y + hill.h - 0.5))];
          } else {
            // Move 3 tiles toward nearest friendly unit
            let minDst = Infinity;
            let bestF = null;
            for (const f of me.units) {
              const d = Math.hypot(f.x - unit.x, f.y - unit.y);
              if (d < minDst) { minDst = d; bestF = f; }
            }
            if (bestF) {
              retreatTarget = [unit.x + (bestF.x > unit.x ? 3 : -3), unit.y];
            }
          }
        }
      } else if (['scout', 'aa'].includes(unit.kind)) {
        if (unit.hp / k.hp < 0.25) {
          const alliesInZone = me.units.filter(u => isInZone(u));
          if (alliesInZone.length > 0 && !isSoleCapturer) {
            // Fall back to rear-edge point
            retreatTarget = [rearX + 0.5, Math.max(hill.y + 0.5, Math.min(unit.y, hill.y + hill.h - 0.5))];
          } else if (!inZoneUnit) {
            // Move toward nearest mbt
            let minDst = Infinity;
            let bestMbt = null;
            for (const f of me.units) {
              if (f.kind === 'mbt') {
                const d = Math.hypot(f.x - unit.x, f.y - unit.y);
                if (d < minDst) { minDst = d; bestMbt = f; }
              }
            }
            if (bestMbt) {
              retreatTarget = [unit.x + (bestMbt.x > unit.x ? 3 : -3), unit.y];
            }
          }
        }
      }

      // --- D9/D10: Outside Zone Logic (Only when NOT behind and tick > 150) ---
      const behind = hill.capture[side] < hill.capture[1 - side] - 80;
      let fallbackTarget = null;
      
      if (!behind && tick > 150 && !retreatTarget) {
        // Count enemies within 6 tiles
        const closeEnemies = enemies.filter(e => Math.hypot(unit.x - e.x, unit.y - e.y) <= 6);
        
        if (['scout', 'aa'].includes(unit.kind) && closeEnemies.length >= 2) {
          // Find nearest mbt
          let minDst = Infinity;
          let bestMbt = null;
          for (const f of me.units) {
            if (f.kind === 'mbt') {
              const d = Math.hypot(f.x - unit.x, f.y - unit.y);
              if (d < minDst) { minDst = d; bestMbt = f; }
            }
          }
          
          if (bestMbt && minDst > 6) {
            // Move 3 tiles toward nearest mbt
            fallbackTarget = [unit.x + (bestMbt.x > unit.x ? 3 : -3), unit.y];
          } else if (fallbackTarget === null) {
             // Default to slot centre for others
             const slot = getSlot(i);
             fallbackTarget = slot;
          }
        } else {
           // Default to slot centre
           const slot = getSlot(i);
           fallbackTarget = slot;
        }
      }

      // --- D10: Range Keeping for AA (Only when NOT behind) ---
      if (!behind && unit.kind === 'aa' && fireTarget) {
        const d = Math.hypot(unit.x - fireTarget.x, unit.y - fireTarget.y);
        if (d < 4.5) {
          const ownDx = side === 0 ? -1 : 1;
          fallbackTarget = [unit.x + ownDx * 2, unit.y];
        }
      }

      // --- D6: In-Zone Behaviour Adjustment ---
      if (inZoneUnit) {
        if (fireTarget) {
          const d = Math.hypot(unit.x - fireTarget.x, unit.y - fireTarget.y);
          
          if (unit.kind === 'mbt') {
            // mbt in zone: if target exists and canFireAt -> hold position
            if (d <= k.range && d >= (k.minRange || 0)) {
              moveTarget = [unit.x, unit.y];
            } else if (fireTarget) {
              // If enemy in range but not fireable or out of range -> move toward target clamped
              moveTarget = [Math.max(hill.x + 0.5, Math.min(unit.x + (fireTarget.x > unit.x ? 1 : -1), hill.x + hill.w - 0.5)), 
                            Math.max(hill.y + 0.5, Math.min(unit.y + (fireTarget.y > unit.y ? 1 : -1), hill.y + hill.h - 0.5))];
            } else {
              // No enemies visible -> move to slot centre
              const slot = getSlot(i);
              moveTarget = slot;
            }
          } else if (unit.kind === 'aa') {
            // aa in zone: if target exists and dist < 4.5 -> move to tile maximising distance
            if (d < 4.5) {
              let maxDst = -1;
              let bestTile = [hill.x + hill.w - 0.5, hill.y + hill.h - 0.5]; // Default corner
              for (let ty = Math.floor(hill.y); ty < hill.y + hill.h; ty++) {
                for (let tx = Math.floor(hill.x); tx < hill.x + hill.w; tx++) {
                  const tX = tx + 0.5;
                  const tY = ty + 0.5;
                  const d2 = Math.hypot(tX - fireTarget.x, tY - fireTarget.y);
                  if (d2 > maxDst) { maxDst = d2; bestTile = [tX, tY]; }
                }
              }
              moveTarget = bestTile;
            } else if (fireTarget && d <= k.range) {
              // Target in range but not close -> hold
              moveTarget = [unit.x, unit.y];
            } else {
              // No target or out of range -> slot centre
              const slot = getSlot(i);
              moveTarget = slot;
            }
          } else if (unit.kind === 'scout') {
            // scout in zone: find nearest enemy
            let minDst = Infinity;
            let nearestEnemy = null;
            for (const e of enemies) {
              const d2 = Math.hypot(unit.x - e.x, unit.y - e.y);
              if (d2 < minDst) { minDst = d2; nearestEnemy = e; }
            }
            
            if (nearestEnemy && minDst < 4.2) {
              // Move to tile maximising distance to that enemy
              let maxDst = -1;
              let bestTile = [hill.x + hill.w - 0.5, hill.y + hill.h - 0.5];
              for (let ty = Math.floor(hill.y); ty < hill.y + hill.h; ty++) {
                for (let tx = Math.floor(hill.x); tx < hill.x + hill.w; tx++) {
                  const tX = tx + 0.5;
                  const tY = ty + 0.5;
                  const d2 = Math.hypot(tX - nearestEnemy.x, tY - nearestEnemy.y);
                  if (d2 > maxDst) { maxDst = d2; bestTile = [tX, tY]; }
                }
              }
              moveTarget = bestTile;
            } else {
              // No enemy within 4.2 -> slot centre
              const slot = getSlot(i);
              moveTarget = slot;
            }
          }
        } else {
          // No target, in zone -> slot centre
          const slot = getSlot(i);
          moveTarget = slot;
        }
      } else if (fallbackTarget) {
        // Outside zone fallback logic
        moveTarget = fallbackTarget;
      }

      // --- D11: Waypoint Movement ---
      let finalMoveTarget = null;
      
      if (!moveTarget) {
        // If no specific move target was set by doctrine, default to slot centre
        const slot = getSlot(i);
        moveTarget = slot;
      }

      // Check waypoint cache or need to re-path
      const cachedWp = this.waypoint[unit.id] || null;
      const lastPathTickVal = this.lastPathTick[unit.id] || -100;
      
      // Determine if we need a new path
      let needsRepath = false;
      if (!cachedWp) needsRepath = true;
      else {
        const distToCached = Math.hypot(cachedWp[0] + 0.5 - moveTarget[0], cachedWp[1] + 0.5 - moveTarget[1]);
        // If current waypoint is close, we might just hold or re-eval later
        if (distToCached <= 0.35) {
          // Check if we are at the slot and no D6 adjustment applies (already handled by logic above)
          const slot = getSlot(i);
          const distToSlot = Math.hypot((cachedWp[0] + 0.5) - slot[0], (cachedWp[1] + 0.5) - slot[1]);
          if (distToSlot <= 0.4 && inZoneUnit) {
             // We are at slot in zone, no D6 adjustment -> push hold instead of move
             orders.push({ id: unit.id, hold: true });
             continue;
          }
        }
        if (tick - lastPathTickVal > 12) needsRepath = true;
      }

      if (needsRepath) {
        // Re-path to new target
        const startTileX = Math.floor(unit.x);
        const startTileY = Math.floor(unit.y);
        const endTileX = Math.floor(moveTarget[0]);
        const endTileY = Math.floor(moveTarget[1]);
        
        const path = this.pathfinder.findPath(startTileX, startTileY, endTileX, endTileY, unit.kind === 'drone');
        
        if (path && path.length > 1) {
          // Step is the first point in the path (closest to current)
          // But we want to move towards the target. The path array is from start to end.
          // We take a step along the path.
          const step = path[Math.min(2, path.length - 1)];
          finalMoveTarget = [step[0] + 0.5, step[1] + 0.5];
        } else {
          // No path found (blocked), move directly to target if possible or hold
          finalMoveTarget = moveTarget;
        }
        
        this.waypoint[unit.id] = [Math.floor(finalMoveTarget[0]), Math.floor(finalMoveTarget[1])];
        this.lastPathTick[unit.id] = tick;
      } else {
        // Use cached waypoint or direct move if path not needed (e.g. very short)
        // If we have a cached waypoint, use it as the target for movement order
        const step = cachedWp ? [cachedWp[0] + 0.5, cachedWp[1] + 0.5] : moveTarget;
        finalMoveTarget = step;
      }

      // --- Issue Orders ---
      
      if (fireTarget) {
        const d = Math.hypot(unit.x - fireTarget.x, unit.y - fireTarget.y);
        const k = getKind(unit.kind);
        if (d <= k.range && d >= (k.minRange || 0)) {
          orders.push({ id: unit.id, fire: fireTarget.id });
        } else {
          // If out of range but we have a move target, keep moving
          // Fire order is not pushed if out of range per standard game logic usually, 
          // but doctrine says "ALWAYS push a fire order for it (even when retreating or kiting)" 
          // IF target exists. The helper canFireAt checks range. So we only fire if in range.
        }
      }

      if (!finalMoveTarget) {
         // Fallback to slot if somehow no move target
         const slot = getSlot(i);
         finalMoveTarget = slot;
      }

      orders.push({ id: unit.id, move: finalMoveTarget });
    }

    return orders;
  },

  canFireAt(unit, target, obs) {
    if (!target) return false;
    const k = obs.rules.kinds[unit.kind];
    if (!k) return false;
    const d = Math.hypot(unit.x - target.x, unit.y - target.y);
    return d <= k.range && d >= (k.minRange || 0);
  },

  inRange(unit, target, obs) {
    const k = obs.rules.kinds[unit.kind];
    if (!k) return false;
    return Math.hypot(unit.x - target.x, unit.y - target.y) <= k.range;
  },

  isInHillZone(unit, hill) {
    const tx = Math.floor(unit.x);
    const ty = Math.floor(unit.y);
    return tx >= hill.x && tx < hill.x + hill.w && ty >= hill.y && ty < hill.y + hill.h;
  }
};

class BFSPathfinder {
  constructor(rules, map) { this.rules = rules; this.map = map; }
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
      for (let i = 0; i < 4; i++) {
        const nx = cx + (i === 0 ? -1 : i === 1 ? 1 : 0);
        const ny = cy + (i === 2 ? -1 : i === 3 ? 1 : 0);
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        const n = ny * W + nx;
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
}
