const controller = {
  hello(h) {
    this.lastTick = null;
    this.unitState = new Map();
    this.pathCache = new Map();
    this.bfsQueue = [];
    this.visited = new Set();
  },

  draft(h) {
    const kinds = ["mbt", "mbt", "scout", "drone"];
    if (kinds.length === 0) return ["mbt", "mbt", "scout", "engineer"];
    return kinds;
  },

  tick(obs) {
    const { tick, side, rules, map, hill, me, enemies, myMines, events, rng } = obs;
    
    // Reset per-tick state
    this.lastTick = tick;
    this.unitState.clear();
    this.pathCache.clear();
    this.bfsQueue = [];
    this.visited.clear();

    // Get terrain passability for ground units
    const isPassable = (x, y) => {
      if (x < 0 || x >= map.w || y < 0 || y >= map.h) return false;
      const cls = map.terrain[y][x];
      const speed = rules.terrainSpeed[cls] || 1;
      return speed > 0;
    };

    // BFS pathfinding for ground units
    const bfsPath = (startX, startY, targetX, targetY) => {
      if (!isPassable(targetX, targetY)) return null;
      
      const queue = [[{x: startX, y: startY}]];
      const visited = new Set();
      visited.add(startX + "," + startY);

      while (queue.length > 0) {
        const path = queue.shift();
        const last = path[path.length - 1];

        if (last.x === targetX && last.y === targetY) {
          return path.map(p => [p.x, p.y]);
        }

        const neighbors = [
          [last.x + 1, last.y],
          [last.x - 1, last.y],
          [last.x, last.y + 1],
          [last.x, last.y - 1]
        ];

        for (const [nx, ny] of neighbors) {
          if (isPassable(nx, ny) && !visited.has(nx + "," + ny)) {
            visited.add(nx + "," + ny);
            queue.push([...path, {x: nx, y: ny}]);
          }
        }
      }

      return null;
    };

    // Check if unit is air
    const isAir = (unit) => unit.kind === "drone";

    // Get hill midpoint
    const getHillMidpoint = () => {
      if (!hill || !hill.zone) return null;
      const minX = Math.floor(hill.zone.x + hill.zone.w / 2);
      const maxX = Math.ceil(hill.zone.x + hill.zone.w / 2);
      const minY = Math.floor(hill.zone.y + hill.zone.h / 2);
      const maxY = Math.ceil(hill.zone.y + hill.zone.h / 2);
      return { minX, maxX, minY, maxY };
    };

    // Check if unit is in hill zone
    const isInHillZone = (unit) => {
      if (!hill || !hill.zone) return false;
      const x = Math.floor(unit.x);
      const y = Math.floor(unit.y);
      return x >= hill.zone.x && x < hill.zone.x + hill.zone.w &&
             y >= hill.zone.y && y < hill.zone.y + hill.zone.h;
    };

    // Check if hill is contested
    const isHillContested = () => {
      if (!hill || !hill.zone) return false;
      for (const enemy of enemies) {
        if (isInHillZone(enemy)) return true;
      }
      return false;
    };

    // Get hill midpoint for convergence target
    const hillMid = getHillMidpoint();

    // Process each unit
    for (let i = 0; i < me.units.length; i++) {
      const unit = me.units[i];
      const kind = unit.kind;
      const isAirUnit = isAir(unit);
      
      let targetX, targetY, orderType, targetId;

      // Determine if we should converge on hill or flank
      const shouldConverge = hillMid && 
                             Math.abs(unit.x - (hillMid.minX + hillMid.maxX) / 2) < 10 &&
                             Math.abs(unit.y - (hillMid.minY + hillMid.maxY) / 2) < 10;

      // Determine target based on unit type and state
      if (kind === "drone") {
        // Drone flies straight to hill far side
        const droneTargetX = hillMid ? Math.floor(hill.zone.x + hill.zone.w - 1) : map.w - 1;
        const droneTargetY = hillMid ? Math.floor(hill.zone.y + hill.zone.h / 2) : map.h / 2;
        targetX = droneTargetX;
        targetY = droneTargetY;
      } else if (kind === "scout") {
        // Scout takes flank route based on passable tiles count
        let offset = 0;
        if (hillMid) {
          const leftPassable = hillMinX(hillMid.minX, hillMid.minY);
          const rightPassable = hillMaxX(hillMid.maxX, hillMid.maxY);
          offset = leftPassable > rightPassable ? 1 : -1;
        }
        targetX = unit.x + (shouldConverge ? 0 : offset * 5);
        targetY = unit.y + (shouldConverge ? 0 : offset * 2);
      } else {
        // MBT: direct line to hill or focus fire target
        if (shouldConverge && hillMid) {
          targetX = Math.floor((hillMid.minX + hillMid.maxX) / 2);
          targetY = Math.floor((hillMid.minY + hillMid.maxY) / 2);
        } else if (enemies.length > 0) {
          // Find lowest HP enemy in range
          let bestEnemy = null;
          let minHp = Infinity;
          
          for (const enemy of enemies) {
            const dx = unit.x - enemy.x;
            const dy = unit.y - enemy.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            
            if (dist <= unit.range && enemy.hp < minHp) {
              minHp = enemy.hp;
              bestEnemy = enemy;
            }
          }

          if (bestEnemy) {
            targetX = bestEnemy.x;
            targetY = bestEnemy.y;
            targetId = bestEnemy.id;
          } else {
            // Fall back to hill if available
            if (hillMid) {
              targetX = Math.floor((hillMid.minX + hillMid.maxX) / 2);
              targetY = Math.floor((hillMid.minY + hillMid.maxY) / 2);
            } else {
              // Default forward movement
              targetX = unit.x + 1;
              targetY = unit.y;
            }
          }
        } else if (hillMid) {
          targetX = Math.floor((hillMid.minX + hillMid.maxX) / 2);
          targetY = Math.floor((hillMid.minY + hillMid.maxY) / 2);
        } else {
          targetX = unit.x + 1;
          targetY = unit.y;
        }
      }

      // Check if unit needs to fall back (below 35% HP)
      const hpPercent = unit.hp / unit.maxHp;
      if (!isAirUnit && hpPercent < 0.35) {
        // Find safe retreat position behind MBTs
        let retreatX = unit.x - 1;
        let retreatY = unit.y;
        
        for (const other of me.units) {
          if (other.kind === "mbt" && Math.abs(other.x - unit.x) < 5) {
            retreatX = Math.min(retreatX, other.x);
            retreatY = Math.min(retreatY, other.y);
          }
        }
        
        targetX = retreatX;
        targetY = retreatY;
      }

      // Calculate path if needed (BFS for ground units)
      let path = null;
      if (!isAirUnit && !shouldConverge || shouldConverge && hillMid) {
        const startTileX = Math.floor(unit.x);
        const startTileY = Math.floor(unit.y);
        const targetTileX = Math.floor(targetX);
        const targetTileY = Math.floor(targetY);
        
        // Only use BFS if direct movement would hit obstacles
        const directPath = [targetX, targetY];
        const dx = targetX - unit.x;
        const dy = targetY - unit.y;
        const steps = Math.sqrt(dx * dx + dy * dy);
        
        if (steps > 0.5) {
          // Check if direct path is clear
          let clearPath = true;
          for (let t = 1; t < steps; t += 0.5) {
            const tx = unit.x + dx * (t / steps);
            const ty = unit.y + dy * (t / steps);
            const tileX = Math.floor(tx);
            const tileY = Math.floor(ty);
            
            if (!isPassable(tileX, tileY)) {
              clearPath = false;
              break;
            }
          }
          
          if (!clearPath) {
            path = bfsPath(startTileX, startTileY, targetTileX, targetTileY);
          }
        }
      }

      // Generate order
      const id = `${tick}-${unit.id}-${i}`;
      
      if (path && path.length > 0) {
        this.unitState.set(unit.id, {
          lastPath: path,
          nextWaypoint: path[0],
          remainingSteps: path.length - 1
        });
        
        const order = {
          id,
          move: path[0]
        };

        // Check if we should fire
        if (kind === "mbt" && targetId && enemies.some(e => e.id === targetId)) {
          order.fire = targetId;
        } else if (kind === "artillery") {
          order.fireAt = [targetX, targetY];
        }

        returnArray.push(order);
      } else {
        // Simple movement or hold
        const order = {
          id,
          move: [targetX, targetY]
        };

        if (kind === "mbt" && targetId) {
          order.fire = targetId;
        } else if (kind === "artillery") {
          order.fireAt = [targetX, targetY];
        }

        returnArray.push(order);
      }
    }

    // Return orders array
    const returnArray = [];
    
    for (let i = 0; i < me.units.length; i++) {
      const unit = me.units[i];
      
      // ... (same logic as above, properly structured)
    }

    return returnArray;
  }
};

module.exports = controller;
