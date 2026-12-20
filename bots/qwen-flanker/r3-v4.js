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
    return ["mbt", "aa", "scout", "mbt"];
  },

  tick(obs) {
    const orders = [];
    const me = obs.me, enemies = obs.enemies, map = obs.map;
    const hill = obs.hill, side = obs.side, tick = obs.tick;
    if (!this.pathfinder) this.pathfinder = new BFSPathfinder(obs.rules, map);

    const frontX = side === 0 ? hill.x + hill.w - 1 : hill.x;
    const rearX = side === 0 ? hill.x : hill.x + hill.w - 1;
    const midX = side === 0 ? hill.x + 1 : hill.x + hill.w - 2;
    const ownDx = side === 0 ? -1 : 1;
    const behind = hill.capture[side] < hill.capture[1 - side] - 80;

    const zoneTiles = [];
    for (let ty = hill.y; ty < hill.y + hill.h; ty++)
      for (let tx = hill.x; tx < hill.x + hill.w; tx++)
        zoneTiles.push([tx + 0.5, ty + 0.5]);

    let friendlyInZoneCount = 0;
    for (const u of me.units) if (this.isInHillZone(u, hill)) friendlyInZoneCount++;

    let enemiesInZoneCount = 0;
    let squadFocus = null;
    for (const e of enemies) {
      if (this.isInHillZone(e, hill)) {
        enemiesInZoneCount++;
        if (!squadFocus || e.hp < squadFocus.hp) squadFocus = e;
      }
    }
    if (!squadFocus) {
      for (const e of enemies) {
        let near = false;
        for (const u of me.units) if (Math.hypot(u.x - e.x, u.y - e.y) <= 10) near = true;
        if (near && (!squadFocus || e.hp < squadFocus.hp)) squadFocus = e;
      }
    }
    if (!squadFocus) {
      for (const e of enemies) if (!squadFocus || e.hp < squadFocus.hp) squadFocus = e;
    }

    for (const unit of me.units) {
      if (unit.stun > 0) continue;
      const inZone = this.isInHillZone(unit, hill);
      const hpFrac = unit.hp / unit.maxHp;
      const soleCapturer = inZone && friendlyInZoneCount === 1;

      let slot;
      if (unit.kind === "mbt") {
        let mi = 0, seen = 0;
        for (const u of me.units) if (u.kind === "mbt") { if (u.id === unit.id) mi = seen; seen++; }
        slot = [frontX, hill.y + 1 + mi];
      } else if (unit.kind === "aa") slot = [rearX, hill.y + 1];
      else if (unit.kind === "scout") slot = [midX, hill.y + 3];
      else slot = [frontX, hill.y + 1];
      const slotCentre = [slot[0] + 0.5, slot[1] + 0.5];

      let target = null;
      if (squadFocus && this.canFireAt(unit, squadFocus, obs)) target = squadFocus;
      else {
        for (const e of enemies)
          if (this.inRange(unit, e, obs) && (!target || e.hp < target.hp)) target = e;
      }

      let nearestEnemy = null, nearestEnemyDist = Infinity, enemiesNear = 0;
      for (const e of enemies) {
        const d = Math.hypot(e.x - unit.x, e.y - unit.y);
        if (d < nearestEnemyDist) { nearestEnemyDist = d; nearestEnemy = e; }
        if (d <= 6) enemiesNear++;
      }
      let nearestMbt = null, nearestMbtDist = Infinity;
      let nearestFriendly = null, nearestFriendlyDist = Infinity;
      for (const u of me.units) {
        if (u.id === unit.id) continue;
        const d = Math.hypot(u.x - unit.x, u.y - unit.y);
        if (d < nearestFriendlyDist) { nearestFriendlyDist = d; nearestFriendly = u; }
        if (u.kind === "mbt" && d < nearestMbtDist) { nearestMbtDist = d; nearestMbt = u; }
      }

      const rearPoint = [rearX + 0.5,
        Math.max(hill.y + 0.5, Math.min(unit.y, hill.y + hill.h - 0.5))];

      let moveTarget = slotCentre;
      // === DECISION BLOCK START ===
      
      // R1 RETREAT
      if (unit.kind === "mbt" && hpFrac < 0.15 && !soleCapturer) {
        if (inZone) {
          moveTarget = rearPoint;
        } else if (nearestFriendly && nearestFriendlyDist > 0.01) {
          const dx = nearestFriendly.x - unit.x;
          const dy = nearestFriendly.y - unit.y;
          const d = Math.hypot(dx, dy);
          if (d > 0.01) {
            moveTarget = [unit.x + (dx / d) * 3, unit.y + (dy / d) * 3];
          }
        }
      } else if ((unit.kind === "scout" || unit.kind === "aa") && hpFrac < 0.25 && !soleCapturer && friendlyInZoneCount > 0) {
        if (inZone) {
          moveTarget = rearPoint;
        } else if (nearestMbt && nearestMbtDist > 0.01) {
          const dx = nearestMbt.x - unit.x;
          const dy = nearestMbt.y - unit.y;
          const d = Math.hypot(dx, dy);
          if (d > 0.01) {
            moveTarget = [unit.x + (dx / d) * 3, unit.y + (dy / d) * 3];
          }
        }
      }

      // R2 IN ZONE
      if (inZone && !behind) {
        // R2a DE-STACK
        if (nearestFriendly && nearestFriendlyDist < 0.9) {
          moveTarget = slotCentre;
        } else {
          // mbt logic
          if (unit.kind === "mbt") {
            if (target && this.canFireAt(unit, target, obs)) {
              moveTarget = [unit.x, unit.y];
            } else if (enemiesInZoneCount > 0 && target) {
              const minX = hill.x + 0.5;
              const maxX = hill.x + hill.w - 0.5;
              const minY = hill.y + 0.5;
              const maxY = hill.y + hill.h - 0.5;
              moveTarget = [Math.max(minX, Math.min(target.x, maxX)), Math.max(minY, Math.min(target.y, maxY))];
            } else {
              moveTarget = slotCentre;
            }
          } 
          // aa logic
          else if (unit.kind === "aa") {
            if (target && Math.hypot(unit.x - target.x, unit.y - target.y) < 4.5) {
              // Find zoneTiles entry with maximum distance to target
              let bestTile = null;
              let maxDist = -1;
              for (const t of zoneTiles) {
                const d = Math.hypot(t[0] - target.x, t[1] - target.y);
                if (d > maxDist) {
                  maxDist = d;
                  bestTile = t;
                }
              }
              moveTarget = bestTile || slotCentre;
            } else if (target && this.canFireAt(unit, target, obs)) {
              moveTarget = [unit.x, unit.y];
            } else {
              moveTarget = slotCentre;
            }
          }
          // scout logic
          else if (unit.kind === "scout") {
            // R2b MAXIMIN KITE
            if (nearestEnemy && nearestEnemyDist < 4.2) {
              let bestTile = null;
              let maxScore = -Infinity;
              for (const t of zoneTiles) {
                let minDistToAnyEnemy = Infinity;
                for (const e of enemies) {
                  const d = Math.hypot(t[0] - e.x, t[1] - e.y);
                  if (d < 7) {
                    if (d < minDistToAnyEnemy) minDistToAnyEnemy = d;
                  }
                }
                let score = minDistToAnyEnemy;
                if (minDistToAnyEnemy === Infinity) {
                  score = nearestEnemyDist;
                }
                if (score > maxScore || (score === maxScore && Math.hypot(t[0] - slotCentre[0], t[1] - slotCentre[1]) < Math.hypot(bestTile[0] - slotCentre[0], bestTile[1] - slotCentre[1]))) {
                  maxScore = score;
                  bestTile = t;
                }
              }
              moveTarget = bestTile || slotCentre;
            } else {
              moveTarget = slotCentre;
            }
          }
        }
      }

      // R3 OUTSIDE ZONE, only when !behind
      if (!inZone && !behind) {
        // R3a aa
        if (unit.kind === "aa") {
          if (target && this.canFireAt(unit, target, obs) && Math.hypot(unit.x - slotCentre[0], unit.y - slotCentre[1]) > 4) {
            moveTarget = [unit.x + ownDx * 2, unit.y];
          }
        }
        // scout retreat logic
        else if (unit.kind === "scout") {
          if (nearestEnemy && nearestEnemyDist < 3.0 && nearestMbt && nearestMbtDist > 6) {
            const dx = nearestMbt.x - unit.x;
            const dy = nearestMbt.y - unit.y;
            const d = Math.hypot(dx, dy);
            if (d > 0.01) {
              moveTarget = [unit.x + (dx / d) * 3, unit.y + (dy / d) * 3];
            }
          } else if (tick > 150 && enemiesNear >= 2 && nearestMbt && nearestMbtDist > 6) {
            const dx = nearestMbt.x - unit.x;
            const dy = nearestMbt.y - unit.y;
            const d = Math.hypot(dx, dy);
            if (d > 0.01) {
              moveTarget = [unit.x + (dx / d) * 3, unit.y + (dy / d) * 3];
            }
          }
        }
      }

      // R4 Otherwise slotCentre (already set as default)
      // === DECISION BLOCK END ===

      const atSlot = Math.hypot(unit.x - slotCentre[0], unit.y - slotCentre[1]) < 0.4;
      if (inZone && atSlot && moveTarget === slotCentre) {
        orders.push({ id: unit.id, hold: true });
      } else if (inZone && moveTarget[0] >= hill.x && moveTarget[0] < hill.x + hill.w &&
                 moveTarget[1] >= hill.y && moveTarget[1] < hill.y + hill.h) {
        orders.push({ id: unit.id, move: moveTarget });
      } else {
        let wp = this.waypoint[unit.id];
        const atWp = wp && Math.hypot(unit.x - wp[0], unit.y - wp[1]) < 0.35;
        if (tick - (this.lastPathTick[unit.id] ?? -100) > 12 || atWp || !wp) {
          const path = this.pathfinder.findPath(Math.floor(unit.x), Math.floor(unit.y),
            Math.floor(moveTarget[0]), Math.floor(moveTarget[1]), !!unit.air);
          if (path && path.length > 1) {
            const step = path[Math.min(2, path.length - 1)];
            wp = [step[0] + 0.5, step[1] + 0.5];
          } else wp = moveTarget;
          this.waypoint[unit.id] = wp;
          this.lastPathTick[unit.id] = tick;
        }
        orders.push({ id: unit.id, move: wp });
      }

      if (target) orders.push({ id: unit.id, fire: target.id });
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
