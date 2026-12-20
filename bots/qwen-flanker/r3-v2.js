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
    if (!this.pathfinder) this.pathfinder = new BFSPathfinder(obs.rules, map);

    // F7: Compute global state once before unit loop
    const frontX = side === 0 ? hill.x + hill.w - 1 : hill.x;
    const rearX = side === 0 ? hill.x : hill.x + hill.w - 1;
    const midX = side === 0 ? hill.x + 1 : hill.x + hill.w - 2;
    const ownDx = side === 0 ? -1 : 1;
    const zoneRect = { x: hill.x + 0.5, y: hill.y + 0.5, w: hill.w - 1, h: hill.h - 1 };

    // D4 & F7: Identify units in zone and count them
    const friendlyInZoneCount = me.units.filter(u => {
      return Math.floor(u.x) >= hill.x && Math.floor(u.x) < hill.x + hill.w &&
             Math.floor(u.y) >= hill.y && Math.floor(u.y) < hill.y + hill.h;
    }).length;

    // F7: Compute squadFocus (D4)
    const enemiesInZone = enemies.filter(e => {
      return Math.floor(e.x) >= hill.x && Math.floor(e.x) < hill.x + hill.w &&
             Math.floor(e.y) >= hill.y && Math.floor(e.y) < hill.y + hill.h;
    });
    let squadFocus = null;
    if (enemiesInZone.length > 0) {
      squadFocus = enemiesInZone.reduce((prev, curr) => {
        return prev.hp < curr.hp ? prev : curr;
      }, enemiesInZone[0]);
    } else {
      // F4: Fallback to lowest-hp enemy within 10 of ANY friendly unit
      const closeEnemies = enemies.filter(e => {
        const distToAnyFriendly = me.units.some(u => Math.hypot(u.x - e.x, u.y - e.y) <= 10);
        return closeEnemies;
      });
      if (closeEnemies.length > 0) {
        squadFocus = closeEnemies.reduce((prev, curr) => {
          return prev.hp < curr.hp ? prev : curr;
        }, closeEnemies[0]);
      } else {
        // F4: Else lowest-hp visible enemy
        squadFocus = enemies.reduce((prev, curr) => {
          return prev.hp < curr.hp ? prev : curr;
        }, enemies[0]);
      }
    }

    // D7: Check behind status
    const behind = hill.capture[side] < hill.capture[1 - side] - 80;

    // F3: Define slot centers per kind
    const mbts = me.units.filter(u => u.kind === "mbt");
    const mbtIndex = mbts.findIndex(u => u.id === unit.id); // Will be computed per unit later

    // Helper to clamp point into zone rectangle (D5)
    const clampToZone = (x, y) => {
      return [Math.max(zoneRect.x, Math.min(x, zoneRect.x + zoneRect.w)),
               Math.max(zoneRect.y, Math.min(y, zoneRect.y + zoneRect.h))];
    };

    // Helper to find nearest friendly unit for retreat (D8/D9)
    const getNearestFriendly = (unit) => {
      let nearest = null;
      let minDist = Infinity;
      for (const u of me.units) {
        if (u.id !== unit.id && !u.stun) {
          const d = Math.hypot(unit.x - u.x, unit.y - u.y);
          if (d < minDist) {
            minDist = d;
            nearest = u;
          }
        }
      }
      return nearest;
    };

    // Helper to find nearest mbt for retreat (D9/D8)
    const getNearestMbt = (unit) => {
      let nearest = null;
      let minDist = Infinity;
      for (const u of me.units) {
        if (u.kind === "mbt" && u.id !== unit.id && !u.stun) {
          const d = Math.hypot(unit.x - u.x, unit.y - u.y);
          if (d < minDist) {
            minDist = d;
            nearest = u;
          }
        }
      }
      return nearest;
    };

    // Helper to find nearest enemy for scout retreat (D9/D8)
    const getNearestEnemy = (unit) => {
      let nearest = null;
      let minDist = Infinity;
      for (const e of enemies) {
        const d = Math.hypot(unit.x - e.x, unit.y - e.y);
        if (d < minDist) {
          minDist = d;
          nearest = e;
        }
      }
      return nearest;
    };

    // Helper to get moveTarget for retreat logic (D8/D9)
    const getRetreatPoint = (unit, isInsideZone) => {
      if (isInsideZone) {
        return [rearX + 0.5, clampToZone(unit.y)[1]];
      } else {
        const nearestF = getNearestFriendly(unit);
        if (nearestF) {
          // Point 3 tiles from unit toward nearest other friendly unit
          const dx = nearestF.x - unit.x;
          const dy = nearestF.y - unit.y;
          const dist = Math.hypot(dx, dy);
          const stepX = (dx / dist) * 3;
          const stepY = (dy / dist) * 3;
          return [unit.x + stepX, unit.y + stepY];
        } else {
          // Fallback if no friendly nearby - go to rear point anyway
          return [rearX + 0.5, clampToZone(unit.y)[1]];
        }
      }
    };

    const getRetreatPointForScoutAa = (unit, isInsideZone) => {
      if (isInsideZone) {
        return [rearX + 0.5, clampToZone(unit.y)[1]];
      } else {
        const nearestMbt = getNearestMbt(unit);
        if (nearestMbt) {
          const dx = nearestMbt.x - unit.x;
          const dy = nearestMbt.y - unit.y;
          const dist = Math.hypot(dx, dy);
          const stepX = (dx / dist) * 3;
          const stepY = (dy / dist) * 3;
          return [unit.x + stepX, unit.y + stepY];
        } else {
          // Fallback if no mbt nearby - go to rear point anyway
          return [rearX + 0.5, clampToZone(unit.y)[1]];
        }
      }
    };

    const k = obs.rules.kinds;

    for (const unit of me.units) {
      if (unit.stun > 0) continue; // D12

      const uK = k[unit.kind];
      if (!uK) continue;

      let moveTarget = [frontX, hill.y + 1 + mbtIndex]; // Placeholder for slotCentre logic below
      
      // F6: Priority order for moveTarget decision
      // 1. Default slotCentre (computed per kind below)
      // 2. Retreat case D8
      // 3. In-zone rule D6
      // 4. Outside zone fallback D9/D10

      // Compute default slot centre based on unit kind and mbtIndex logic
      let slotCentre;
      if (unit.kind === "mbt") {
        const idx = mbts.findIndex(u => u.id === unit.id);
        slotCentre = [frontX, hill.y + 1 + idx];
      } else if (unit.kind === "aa") {
        slotCentre = [rearX, hill.y + 1];
      } else if (unit.kind === "scout") {
        slotCentre = [midX, hill.y + 3];
      } else {
        slotCentre = [frontX, hill.y + 1];
      }

      // F6 Step 2: Retreat case D8
      const hpFrac = unit.hp / unit.maxHp;
      let soleCapturer = false;
      if (friendlyInZoneCount === 1 && Math.floor(unit.x) >= hill.x && Math.floor(unit.x) < hill.x + hill.w &&
          Math.floor(unit.y) >= hill.y && Math.floor(unit.y) < hill.y + hill.h) {
        soleCapturer = true;
      }

      let retreatPoint = null;
      if (!soleCapturer && hpFrac < (unit.kind === "scout" || unit.kind === "aa" ? 0.25 : 0.15)) {
        const isInsideZone = Math.floor(unit.x) >= hill.x && Math.floor(unit.x) < hill.x + hill.w &&
                            Math.floor(unit.y) >= hill.y && Math.floor(unit.y) < hill.y + hill.h;
        
        if (unit.kind === "scout" || unit.kind === "aa") {
          // D8 for scout/aa: retreat toward nearest mbt or friendly
          const nearestMbt = getNearestMbt(unit);
          let targetX, targetY;
          if (nearestMbt) {
            const dx = nearestMbt.x - unit.x;
            const dy = nearestMbt.y - unit.y;
            const dist = Math.hypot(dx, dy);
            targetX = unit.x + (dx / dist) * 3;
            targetY = unit.y + (dy / dist) * 3;
          } else {
            // Fallback to rear point
            targetX = rearX + 0.5;
            targetY = clampToZone(unit.y)[1];
          }
          retreatPoint = [targetX, targetY];
        } else {
          // D8 for mbt: retreat toward nearest friendly or rear point
          const nearestF = getNearestFriendly(unit);
          if (nearestF) {
            const dx = nearestF.x - unit.x;
            const dy = nearestF.y - unit.y;
            const dist = Math.hypot(dx, dy);
            targetX = unit.x + (dx / dist) * 3;
            targetY = unit.y + (dy / dist) * 3;
          } else {
            // Fallback to rear point
            targetX = rearX + 0.5;
            targetY = clampToZone(unit.y)[1];
          }
          retreatPoint = [targetX, targetY];
        }
      }

      // F6 Step 3: In-zone rule D6
      const isInHillZone = Math.floor(unit.x) >= hill.x && Math.floor(unit.x) < hill.x + hill.w &&
                           Math.floor(unit.y) >= hill.y && Math.floor(unit.y) < hill.y + hill.h;

      let finalMoveTarget = null;

      if (isInHillZone) {
        // D6: In-zone rules
        const target = squadFocus;
        const canFireAtUnit = controller.canFireAt(unit, squadFocus, obs);

        if (unit.kind === "mbt") {
          if (target && canFireAtUnit) {
            finalMoveTarget = [unit.x, unit.y]; // Hold ground
          } else if (enemiesInZone.length > 0) {
            // Move to target position clamped into zone
            let tx = target.x;
            let ty = target.y;
            finalMoveTarget = clampToZone(tx, ty);
          } else {
            finalMoveTarget = slotCentre;
          }
        } else if (unit.kind === "aa") {
          if (target && Math.hypot(unit.x - target.x, unit.y - target.y) < 4.5) {
            // Move to zone tile centre maximising dist to target
            let bestX = slotCentre[0];
            let bestY = slotCentre[1];
            let maxDist = -Infinity;
            for (let i = 0; i < hill.w; i++) {
              for (let j = 0; j < hill.h; j++) {
                const cx = i + 0.5;
                const cy = j + 0.5;
                if (cx >= zoneRect.x && cx <= zoneRect.x + zoneRect.w &&
                    cy >= zoneRect.y && cy <= zoneRect.y + zoneRect.h) {
                  const d = Math.hypot(cx - target.x, cy - target.y);
                  if (d > maxDist) {
                    maxDist = d;
                    bestX = cx;
                    bestY = cy;
                  }
                }
              }
            }
            finalMoveTarget = [bestX, bestY];
          } else if (target && canFireAtUnit) {
            finalMoveTarget = [unit.x, unit.y]; // Hold ground
          } else {
            finalMoveTarget = slotCentre;
          }
        } else if (unit.kind === "scout") {
          const ne = getNearestEnemy(unit);
          if (ne && Math.hypot(unit.x - ne.x, unit.y - ne.y) < 4.2) {
            // Move to zone tile centre maximising dist to ne
            let bestX = slotCentre[0];
            let bestY = slotCentre[1];
            let maxDist = -Infinity;
            for (let i = 0; i < hill.w; i++) {
              for (let j = 0; j < hill.h; j++) {
                const cx = i + 0.5;
                const cy = j + 0.5;
                if (cx >= zoneRect.x && cx <= zoneRect.x + zoneRect.w &&
                    cy >= zoneRect.y && cy <= zoneRect.y + zoneRect.h) {
                  const d = Math.hypot(cx - ne.x, cy - ne.y);
                  if (d > maxDist) {
                    maxDist = d;
                    bestX = cx;
                    bestY = cy;
                  }
                }
              }
            }
            finalMoveTarget = [bestX, bestY];
          } else {
            finalMoveTarget = slotCentre;
          }
        } else {
          // Other kinds: slotCentre (or hold if can fire)
          const target = squadFocus;
          if (target && controller.canFireAt(unit, target, obs)) {
            finalMoveTarget = [unit.x, unit.y];
          } else {
            finalMoveTarget = slotCentre;
          }
        }
      } else {
        // F6 Step 4: Outside zone fallback D9/D10
        if (behind) {
          // D7: Behind status disables D9 and D10
          finalMoveTarget = slotCentre;
        } else if (tick > 150 && (unit.kind === "scout" || unit.kind === "aa")) {
          // D9: Outside-zone fallback for scout/aa only
          const nearbyEnemies = enemies.filter(e => Math.hypot(unit.x - e.x, unit.y - e.y) <= 6);
          if (nearbyEnemies.length >= 2) {
            const nearestMbt = getNearestMbt(unit);
            if (nearestMbt && Math.hypot(unit.x - nearestMbt.x, unit.y - nearestMbt.y) > 6) {
              // Move toward nearest mbt
              const dx = nearestMbt.x - unit.x;
              const dy = nearestMbt.y - unit.y;
              const dist = Math.hypot(dx, dy);
              finalMoveTarget = [unit.x + (dx / dist) * 3, unit.y + (dy / dist) * 3];
            } else {
              finalMoveTarget = slotCentre;
            }
          } else {
            finalMoveTarget = slotCentre;
          }
        } else if (!behind && unit.kind === "aa") {
          // D10: Range-keeping for aa
          const target = squadFocus;
          if (target && controller.canFireAt(unit, target, obs)) {
            const d = Math.hypot(unit.x - target.x, unit.y - target.y);
            if (d < 4.5) {
              // Move away from target
              finalMoveTarget = [unit.x + ownDx * 2, unit.y];
            } else {
              finalMoveTarget = slotCentre;
            }
          } else {
            finalMoveTarget = slotCentre;
          }
        } else if (!behind && unit.kind === "scout") {
          // D10: Range-keeping for scout
          const ne = getNearestEnemy(unit);
          if (ne && Math.hypot(unit.x - ne.x, unit.y - ne.y) < 3.0) {
            const nearestMbt = getNearestMbt(unit);
            if (nearestMbt && Math.hypot(unit.x - nearestMbt.x, unit.y - nearestMbt.y) > 6) {
              // Move toward nearest mbt
              const dx = nearestMbt.x - unit.x;
              const dy = nearestMbt.y - unit.y;
              const dist = Math.hypot(dx, dy);
              finalMoveTarget = [unit.x + (dx / dist) * 3, unit.y + (dy / dist) * 3];
            } else {
              finalMoveTarget = slotCentre;
            }
          } else {
            finalMoveTarget = slotCentre;
          }
        } else {
          // Default to slotCentre for others or if conditions not met
          finalMoveTarget = slotCentre;
        }
      }

      // F6 Step 2: If retreat case applies, override moveTarget
      if (retreatPoint) {
        finalMoveTarget = retreatPoint;
      }

      // D11: Movement issue
      const isInsideZone = Math.floor(unit.x) >= hill.x && Math.floor(unit.x) < hill.x + hill.w &&
                           Math.floor(unit.y) >= hill.y && Math.floor(unit.y) < hill.y + hill.h;

      let wp = null;
      if (isInsideZone && finalMoveTarget[0] === slotCentre[0] && finalMoveTarget[1] === slotCentre[1]) {
        // Check if close to slot centre
        const distToSlot = Math.hypot(unit.x - slotCentre[0], unit.y - slotCentre[1]);
        if (distToSlot < 0.4) {
          orders.push({ id: unit.id, hold: true });
          continue; // Skip movement
        }
      }

      // BFS pathfinding logic
      const startX = Math.floor(unit.x);
      const startY = Math.floor(unit.y);
      const endX = Math.floor(finalMoveTarget[0]);
      const endY = Math.floor(finalMoveTarget[1]);
      const isAir = unit.air;

      let path = null;
      const nowTick = tick;

      // Check if we need to recompute path
      const lastPathTickVal = this.lastPathTick[unit.id] ?? -100;
      const atWp = wp && Math.hypot(unit.x - wp[0], unit.y - wp[1]) < 0.35;

      if (nowTick - lastPathTickVal > 12 || atWp || !wp) {
        path = this.pathfinder.findPath(startX, startY, endX, endY, isAir);
        if (path && path.length > 1) {
          const step = path[Math.min(2, path.length - 1)];
          wp = [step[0] + 0.5, step[1] + 0.5];
        } else {
          wp = finalMoveTarget;
        }
        this.waypoint[unit.id] = wp;
        this.lastPathTick[unit.id] = nowTick;
      }

      if (wp) {
        orders.push({ id: unit.id, move: wp });
      }

      // F5: Fire target logic
      const canFireAtTarget = controller.canFireAt(unit, squadFocus, obs);
      let fireTarget = null;
      
      if (canFireAtTarget && !isInsideZone) {
        // Only fire if not in zone to avoid holding ground while shooting from inside
        fireTarget = squadFocus;
      } else if (!isInsideZone) {
        // Fallback: lowest-hp enemy in range
        const enemiesInRange = enemies.filter(e => controller.inRange(unit, e, obs));
        if (enemiesInRange.length > 0) {
          fireTarget = enemiesInRange.reduce((prev, curr) => {
            return prev.hp < curr.hp ? prev : curr;
          }, enemiesInRange[0]);
        }
      }

      if (fireTarget) {
        orders.push({ id: unit.id, fire: fireTarget.id });
      }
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
    const tx = Math.floor(unit.x), ty = Math.floor(unit.y);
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
