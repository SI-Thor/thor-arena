const controller = {
  hello(h) {
    this.lastTick = null;
    this.unitState = new Map();
    this.pathCache = new Map();
    this.bfsQueue = [];
    this.visited = new Set();
  },

  draft(h) {
    return ["mbt", "mbt", "scout", "drone"];
  },

  tick(obs) {
    const { tick, side, rules, map, hill, me, enemies, myMines, events, rng } = obs;
    
    this.lastTick = tick;
    this.unitState.clear();
    this.pathCache.clear();
    this.bfsQueue = [];
    this.visited.clear();

    const isPassable = (x, y) => {
      if (x < 0 || x >= map.w || y < 0 || y >= map.h) return false;
      const cls = map.terrain[y][x];
      const speed = rules.terrainSpeed[cls] || 1;
      return speed > 0;
    };

    const isAir = (unit) => unit.kind === "drone";

    const getHillZone = () => {
      if (!hill || !hill.zone) return null;
      return {
        minX: Math.floor(hill.zone.x),
        maxX: Math.ceil(hill.zone.x + hill.zone.w),
        minY: Math.floor(hill.zone.y),
        maxY: Math.ceil(hill.zone.y + hill.zone.h)
      };
    };

    const getHillMidpoint = (zone) => {
      if (!zone) return null;
      return {
        centerX: Math.floor(zone.x + zone.w / 2),
        centerY: Math.floor(zone.y + zone.h / 2)
      };
    };

    const isHillContested = (zone) => {
      if (!zone) return false;
      for (const enemy of enemies) {
        const ex = Math.floor(enemy.x);
        const ey = Math.floor(enemy.y);
        if (ex >= zone.minX && ex < zone.maxX && ey >= zone.minY && ey < zone.maxY) {
          return true;
        }
      }
      return false;
    };

    const bfsPath = (startX, startY, targetX, targetY) => {
      if (!isPassable(targetX, targetY)) return null;
      
      const queue = [[{x: startX + 0.5, y: startY + 0.5}]];
      const visited = new Set();
      visited.add((startX + 0.5).toFixed(2) + "," + (startY + 0.5).toFixed(2));

      while (queue.length > 0) {
        const path = queue.shift();
        const last = path[path.length - 1];

        if (Math.abs(last.x - targetX) < 0.1 && Math.abs(last.y - targetY) < 0.1) {
          return path.map(p => [p.x, p.y]);
        }

        const neighbors = [
          [last.x + 1, last.y],
          [last.x - 1, last.y],
          [last.x, last.y + 1],
          [last.x, last.y - 1]
        ];

        for (const [nx, ny] of neighbors) {
          if (isPassable(nx, ny) && !visited.has((nx + 0.5).toFixed(2) + "," + (ny + 0.5).toFixed(2))) {
            visited.add((nx + 0.5).toFixed(2) + "," + (ny + 0.5).toFixed(2));
            queue.push([...path, {x: nx + 0.5, y: ny + 0.5}]);
          }
        }
      }

      return null;
    };

    const orders = [];
    
    for (let i = 0; i < me.units.length; i++) {
      const unit = me.units[i];
      const kind = unit.kind;
      const isAirUnit = isAir(unit);
      
      let targetX, targetY, orderType, targetId;
      let shouldConverge = false;

      const hillZone = getHillZone();
      const hillMid = getHillMidpoint(hillZone);
      const isContested = isHillContested(hillZone);

      if (hillMid && hillZone) {
        const distToHillCenter = Math.sqrt(
          Math.pow(unit.x - hillMid.centerX, 2) + 
          Math.pow(unit.y - hillMid.centerY, 2)
        );
        
        shouldConverge = distToHillCenter < 15;
      }

      if (kind === "drone") {
        if (enemies.length > 0) {
          let bestEnemy = null;
          let minDist = Infinity;
          
          for (const enemy of enemies) {
            const dx = unit.x - enemy.x;
            const dy = unit.y - enemy.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            
            if (dist < minDist) {
              minDist = dist;
              bestEnemy = enemy;
            }
          }

          if (bestEnemy) {
            targetX = bestEnemy.x;
            targetY = bestEnemy.y;
            targetId = bestEnemy.id;
          } else if (hillMid) {
            targetX = Math.floor(hill.zone.x + hill.zone.w - 1);
            targetY = Math.floor(hill.zone.y + hill.zone.h / 2);
          } else {
            targetX = unit.x + 1;
            targetY = unit.y;
          }
        } else if (hillMid) {
          targetX = Math.floor(hill.zone.x + hill.zone.w - 1);
          targetY = Math.floor(hill.zone.y + hill.zone.h / 2);
        } else {
          targetX = unit.x + 1;
          targetY = unit.y;
        }
      } 
      else if (kind === "scout") {
        let offset = 0;
        
        if (hillZone && hillMid) {
          const leftPassable = isPassable(hillMid.centerX - 5, hillMid.centerY);
          const rightPassable = isPassable(hillMid.centerX + 5, hillMid.centerY);
          
          offset = leftPassable && !rightPassable ? 1 : (rightPassable && !leftPassable ? -1 : 0);
        }

        if (shouldConverge && hillMid) {
          targetX = Math.floor(hillMid.centerX + offset * 2);
          targetY = Math.floor(hillMid.centerY + offset);
        } else if (enemies.length > 0) {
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
            if (hillMid && hillZone) {
              const leftPassable = isPassable(hillMid.centerX - 5, hillMid.centerY);
              const rightPassable = isPassable(hillMid.centerX + 5, hillMid.centerY);
              
              if (leftPassable && !rightPassable) {
                targetX = Math.floor(hillMid.centerX - 3);
                targetY = Math.floor(hillMid.centerY - 2);
              } else if (rightPassable && !leftPassable) {
                targetX = Math.floor(hillMid.centerX + 3);
                targetY = Math.floor(hillMid.centerY + 2);
              } else {
                targetX = unit.x + 1;
                targetY = unit.y;
              }
            } else {
              targetX = unit.x + 1;
              targetY = unit.y;
            }
          }
        } else if (hillMid && hillZone) {
          const leftPassable = isPassable(hillMid.centerX - 5, hillMid.centerY);
          const rightPassable = isPassable(hillMid.centerX + 5, hillMid.centerY);
          
          if (leftPassable && !rightPassable) {
            targetX = Math.floor(hillMid.centerX - 3);
            targetY = Math.floor(hillMid.centerY - 2);
          } else if (rightPassable && !leftPassable) {
            targetX = Math.floor(hillMid.centerX + 3);
            targetY = Math.floor(hillMid.centerY + 2);
          } else {
            targetX = unit.x + 1;
            targetY = unit.y;
          }
        } else {
          targetX = unit.x + 1;
          targetY = unit.y;
        }
      } 
      else {
        if (shouldConverge && hillMid) {
          targetX = Math.floor(hillMid.centerX);
          targetY = Math.floor(hillMid.centerY);
        } else if (enemies.length > 0) {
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
            if (hillMid && hillZone) {
              targetX = Math.floor(hillMid.centerX);
              targetY = Math.floor(hillMid.centerY);
            } else {
              targetX = unit.x + 1;
              targetY = unit.y;
            }
          }
        } else if (hillMid && hillZone) {
          targetX = Math.floor(hillMid.centerX);
          targetY = Math.floor(hillMid.centerY);
        } else {
          targetX = unit.x + 1;
          targetY = unit.y;
        }
      }

      const hpPercent = unit.hp / unit.maxHp;
      if (!isAirUnit && hpPercent < 0.35) {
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

      let path = null;
      const startTileX = Math.floor(unit.x);
      const startTileY = Math.floor(unit.y);
      const targetTileX = Math.floor(targetX);
      const targetTileY = Math.floor(targetY);
      
      const dx = targetX - unit.x;
      const dy = targetY - unit.y;
      const steps = Math.sqrt(dx * dx + dy * dy);
      
      if (steps > 0.5) {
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

      const id = `${tick}-${unit.id}`;
      
      const order = {
        id,
        move: path ? path[0] : [targetX, targetY]
      };

      if (kind === "mbt" && targetId && enemies.some(e => e.id === targetId)) {
        order.fire = targetId;
      } else if (kind === "artillery") {
        order.fireAt = [targetX, targetY];
      }

      orders.push(order);
    }

    return orders;
  }
};

module.exports = controller;
