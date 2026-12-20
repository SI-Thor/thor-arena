const controller = {
  state: null,
  hello(h) {
    this.state = {
      pathCache: new Map(),
      unitState: new Map(),
      lastMineTick: 0,
      mineIndex: 0
    };
  },
  draft(h) {
    return ["mbt", "mbt", "scout", "engineer"];
  },
  dist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  },
  inZone(u, h) {
    return u.x >= h.x && u.x < h.x + h.w && u.y >= h.y && u.y < h.y + h.h;
  },
  bfs(obs, fromX, fromY, toX, toY) {
    const { map, rules } = obs;
    const q = [[Math.floor(fromX), Math.floor(fromY)]];
    const visited = new Set();
    const parent = new Map();
    const dx = [0, 1, 0, -1];
    const dy = [1, 0, -1, 0];
    let i = 0;
    while (i < q.length) {
      const [x, y] = q[i++];
      if (x === toX && y === toY) break;
      if (visited.has(x + ',' + y)) continue;
      visited.add(x + ',' + y);
      for (let d = 0; d < 4; d++) {
        const nx = x + dx[d];
        const ny = y + dy[d];
        if (nx < 0 || nx >= map.w || ny < 0 || ny >= map.h) continue;
        if (visited.has(nx + ',' + ny)) continue;
        if (rules.terrainSpeed[map.terrain[ny][nx]] <= 0) continue;
        q.push([nx, ny]);
        parent.set(nx + ',' + ny, x + ',' + y);
      }
    }
    const path = [];
    let cur = toX + ',' + toY;
    while (parent.has(cur)) {
      const [x, y] = cur.split(',').map(Number);
      path.unshift([x + 0.5, y + 0.5]);
      cur = parent.get(cur);
    }
    return path;
  },
  getPassableInZone(hill, map, rules) {
    const tiles = [];
    for (let y = hill.y; y < hill.y + hill.h; y++) {
      for (let x = hill.x; x < hill.x + hill.w; x++) {
        if (rules.terrainSpeed[map.terrain[y][x]] > 0) {
          tiles.push({x: x + 0.5, y: y + 0.5});
        }
      }
    }
    return tiles;
  },
  getZoneSlots(hill, map, rules, side) {
    const tiles = this.getPassableInZone(hill, map, rules);
    const ownEdgeX = side === 0 ? hill.x : hill.x + hill.w - 1;
    tiles.sort((a, b) => Math.abs(a.x - ownEdgeX) - Math.abs(b.x - ownEdgeX));
    return tiles;
  },
  getSlotForUnit(unit, units, hill, map, rules, side) {
    const capturers = units.filter(u => !u.air && u.kind !== "drone");
    const slots = this.getZoneSlots(hill, map, rules, side);
    const unitIndex = capturers.findIndex(u => u.id === unit.id);
    
    if (unit.kind === "scout") {
      const backHalf = slots.slice(Math.floor(slots.length / 2));
      return backHalf.reduce((nearest, slot) => {
        const dist = Math.abs(slot.x - (hill.x + hill.w / 2));
        return dist < nearest.dist ? {slot, dist} : nearest;
      }, {slot: slots[0], dist: Infinity}).slot;
    } else if (unit.kind === "mbt") {
      const mbtIndex = capturers.filter(u => u.kind === "mbt").findIndex(u => u.id === unit.id);
      if (mbtIndex === 0) {
        return slots.reduce((nearest, slot) => {
          const dist = Math.abs(slot.x - ownEdgeX);
          return dist > nearest.dist ? {slot, dist} : nearest;
        }, {slot: slots[0], dist: -1}).slot;
      } else {
        const enemyY = enemies.length > 0 ? enemies[0].y : hill.y + hill.h / 2;
        const closestSlot = slots.find(s => Math.abs(s.y - enemyY) < 1.5);
        return closestSlot || slots[0];
      }
    } else if (unit.kind === "engineer") {
      const backSlot = slots[slots.length - 1];
      const runnerSlot = this.getSlotForUnit({kind: "scout"}, units, hill, map, rules, side);
      const dist = this.dist(backSlot, runnerSlot);
      return slots.reduce((nearest, slot) => {
        const d = this.dist(slot, runnerSlot);
        return d > dist ? {slot, dist: d} : nearest;
      }, {slot: backSlot, dist: dist}).slot;
    }
    return { x: hill.x + hill.w / 2, y: hill.y + hill.h / 2 };
  },
  pickFocusTarget(obs, enemies, me, hill) {
    const inZoneEnemies = enemies.filter(e => !e.air && this.inZone(e, hill));
    const nearZoneEnemies = enemies.filter(e => !e.air && this.dist(e, {x: hill.x + hill.w / 2, y: hill.y + hill.h / 2}) < 9);
    
    if (inZoneEnemies.length > 0) {
      return inZoneEnemies.reduce((min, e) => e.hp < min.hp ? e : min, { hp: Infinity });
    }
    
    if (nearZoneEnemies.length > 0) {
      return nearZoneEnemies.reduce((min, e) => e.hp < min.hp ? e : min, { hp: Infinity });
    }
    
    return enemies.reduce((min, e) => e.hp < min.hp ? e : min, { hp: Infinity });
  },
  isLaneClear(obs, shooter, target) {
    const { map, rules } = obs;
    const dx = target.x - shooter.x;
    const dy = target.y - shooter.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.1) return true;
    
    const step = 0.1;
    const steps = Math.ceil(len / step);
    const stepX = dx / len * step;
    const stepY = dy / len * step;
    
    for (let i = 0; i < steps; i++) {
      const x = shooter.x + stepX * i;
      const y = shooter.y + stepY * i;
      const tileX = Math.floor(x);
      const tileY = Math.floor(y);
      
      if (tileX < 0 || tileX >= map.w || tileY < 0 || tileY >= map.h) continue;
      
      if (rules.terrainSpeed[map.terrain[tileY][tileX]] <= 0) {
        return false;
      }
      
      const friendlyUnits = me.units.filter(u => 
        !u.air && 
        Math.hypot(u.x - x, u.y - y) < 0.6 && 
        u.id !== shooter.id
      );
      
      if (friendlyUnits.length > 0) {
        return false;
      }
    }
    return true;
  },
  getThreat(obs, enemies, hill) {
    const inZoneEnemies = enemies.filter(e => !e.air && this.inZone(e, hill));
    const nearZoneEnemies = enemies.filter(e => !e.air && this.dist(e, {x: hill.x + hill.w / 2, y: hill.y + hill.h / 2}) < 9);
    
    if (nearZoneEnemies.length > 0) {
      return nearZoneEnemies.reduce((min, e) => e.hp < min.hp ? e : min, { hp: Infinity });
    }
    
    return null;
  },
  getInterceptPoint(threat, hill) {
    const center = {x: hill.x + hill.w / 2, y: hill.y + hill.h / 2};
    const dx = center.x - threat.x;
    const dy = center.y - threat.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.1) return center;
    
    const scale = 5.0 / len;
    const intercept = {
      x: threat.x + dx * scale,
      y: threat.y + dy * scale
    };
    
    return {
      x: Math.max(0, Math.min(intercept.x, 39)),
      y: Math.max(0, Math.min(intercept.y, 27))
    };
  },
  tick(obs) {
    const orders = [];
    const { me, enemies, hill, map, rules, tick } = obs;
    const side = obs.side;
    const enemySide = 1 - side;
    const spawnX = side === 0 ? 1.5 : 38.5;
    const retreatX = side === 0 ? spawnX - 3 : spawnX + 3;
    
    if (!this.state) this.hello({});
    
    for (const unit of me.units) {
      if (!this.state.unitState.has(unit.id)) {
        this.state.unitState.set(unit.id, { 
          path: [], 
          waypoint: null, 
          lastMoveTick: 0, 
          targetKey: null,
          lastPathTick: 0,
          lastMineTick: 0
        });
      }
    }
    
    const unitStates = this.state.unitState;
    const inZone = (u) => u.x >= hill.x && u.x < hill.x + hill.w && u.y >= hill.y && u.y < hill.y + hill.h;
    const isCapturing = () => {
      const capturers = me.units.filter(u => !u.air && inZone(u));
      const enemyInZone = enemies.some(e => !e.air && inZone(e));
      return capturers.length > 0 && !enemyInZone;
    };
    
    const passableTiles = this.getPassableInZone(hill, map, rules);
    const enemyInZone = enemies.some(e => !e.air && inZone(e));
    const focusTarget = this.pickFocusTarget(obs, enemies, me, hill);
    
    const mbts = me.units.filter(u => u.kind === "mbt");
    const scouts = me.units.filter(u => u.kind === "scout");
    const engineers = me.units.filter(u => u.kind === "engineer");
    
    // Assign roles by draft index
    const runner = scouts[0];
    const anchor = mbts[0];
    const screen = mbts[1];
    const miner = engineers[0];
    
    const capturersInZone = me.units.filter(u => !u.air && inZone(u));
    const threat = this.getThreat(obs, enemies, hill);
    
    // Endgame conditions
    const ourCap = hill.capture[side];
    const enemyCap = hill.capture[enemySide];
    
    for (const unit of me.units) {
      const state = unitStates.get(unit.id);
      const isCapturer = !unit.air && unit.kind !== "drone";
      const isRetreating = unit.hp < unit.maxHp * 0.35;
      const isNearSpawn = unit.x < 5 || unit.x > 35;
      
      if (isRetreating && !inZone(unit)) {
        const retreatTarget = [retreatX, unit.y];
        orders.push({ id: unit.id, move: retreatTarget });
        const target = this.pickFocusTarget(obs, enemies, me, hill);
        if (target) orders.push({ id: unit.id, fire: target.id });
        continue;
      }
      
      if (unit.kind === "drone") {
        const center = [hill.x + hill.w / 2, hill.y + hill.h / 2];
        const dx = side === 0 ? 3 : -3;
        const targetX = center[0] + dx;
        const targetY = center[1];
        orders.push({ id: unit.id, move: [targetX, targetY] });
        const target = this.pickFocusTarget(obs, enemies, me, hill);
        if (target) orders.push({ id: unit.id, fire: target.id });
        continue;
      }
      
      if (isCapturer) {
        let goal = null;
        let target = null;
        
        if (ourCap >= 800) {
          // Endgame: hold slots
          goal = this.getSlotForUnit(unit, me.units, hill, map, rules, side);
        } else if (enemyCap >= 800 && capturersInZone.length === 0) {
          // Enemy has high capture, contest zone
          goal = {x: hill.x + hill.w / 2, y: hill.y + hill.h / 2};
        } else if (threat && unit.kind === "mbt" && unit.id === screen.id) {
          // Screen intercept
          const intercept = this.getInterceptPoint(threat, hill);
          goal = intercept;
          target = threat;
        } else {
          // Normal slot assignment
          goal = this.getSlotForUnit(unit, me.units, hill, map, rules, side);
        }
        
        if (goal) {
          const slotKey = `${Math.floor(goal.x)},${Math.floor(goal.y)}`;
          const isSlot = this.dist(unit, goal) < 0.4;
          
          if (isSlot) {
            orders.push({ id: unit.id, hold: true });
            if (target) {
              orders.push({ id: unit.id, fire: target.id });
            } else {
              const focus = this.pickFocusTarget(obs, enemies, me, hill);
              if (focus) orders.push({ id: unit.id, fire: focus.id });
            }
          } else {
            const path = this.bfs(obs, unit.x, unit.y, Math.floor(goal.x), Math.floor(goal.y));
            if (path.length > 0) {
              orders.push({ id: unit.id, move: path[0] });
            } else {
              orders.push({ id: unit.id, move: [goal.x, goal.y] });
            }
            
            if (target) {
              orders.push({ id: unit.id, fire: target.id });
            } else {
              const focus = this.pickFocusTarget(obs, enemies, me, hill);
              if (focus) orders.push({ id: unit.id, fire: focus.id });
            }
          }
        }
        
        if (unit.kind === "engineer" && inZone(unit) && unit.minesLeft > 0) {
          // Mine placement logic
          const mineTiles = [];
          const ownEdgeX = side === 0 ? hill.x : hill.x + hill.w - 1;
          const enemyEdgeX = side === 0 ? hill.x + hill.w - 1 : hill.x;
          
          // Entry tile
          if (side === 0) {
            const entryTile = passableTiles.find(t => t.x === hill.x);
            if (entryTile) mineTiles.push(entryTile);
          } else {
            const entryTile = passableTiles.find(t => t.x === hill.x + hill.w - 1);
            if (entryTile) mineTiles.push(entryTile);
          }
          
          // Centre adjacent
          const centre = {x: hill.x + hill.w / 2, y: hill.y + hill.h / 2};
          const adjTiles = passableTiles.filter(t => this.dist(t, centre) < 2.5 && this.dist(t, centre) > 0.5);
          mineTiles.push(...adjTiles);
          
          // Front tile
          const frontTile = passableTiles[0];
          if (frontTile) mineTiles.push(frontTile);
          
          // Entry enemy tile
          if (side === 0) {
            const entryTile = passableTiles.find(t => t.x === hill.x + hill.w - 1);
            if (entryTile) mineTiles.push(entryTile);
          } else {
            const entryTile = passableTiles.find(t => t.x === hill.x);
            if (entryTile) mineTiles.push(entryTile);
          }
          
          if (mineTiles.length > 0) {
            const mineTile = mineTiles[this.state.mineIndex % mineTiles.length];
            const dist = this.dist(unit, mineTile);
            if (dist < 0.6 && unit.minesLeft > 0 && tick - state.lastMineTick >= 25) {
              // Check if tile is already mined
              const alreadyMined = obs.myMines.some(m => Math.abs(m.x - mineTile.x) < 0.5 && Math.abs(m.y - mineTile.y) < 0.5);
              if (!alreadyMined) {
                orders.push({ id: unit.id, mine: true });
                state.lastMineTick = tick;
                this.state.mineIndex++;
              }
            } else if (dist < 0.6) {
              // Move to next mine tile
              this.state.mineIndex++;
            } else {
              // Move to mine tile
              const path = this.bfs(obs, unit.x, unit.y, Math.floor(mineTile.x), Math.floor(mineTile.y));
              if (path.length > 0) {
                orders.push({ id: unit.id, move: path[0] });
              } else {
                orders.push({ id: unit.id, move: [mineTile.x, mineTile.y] });
              }
            }
          }
        }
        continue;
      }
      
      // Non-capturers
      const focus = this.pickFocusTarget(obs, enemies, me, hill);
      if (focus) {
        orders.push({ id: unit.id, fire: focus.id });
      }
    }
    
    return orders;
  }
};
