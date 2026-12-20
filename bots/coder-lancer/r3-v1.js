const controller = {
  state: null,
  hello(h) {
    this.state = { 
      pathCache: new Map(), 
      unitState: new Map(),
      lastMineTick: 0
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
          tiles.push([x + 0.5, y + 0.5]);
        }
      }
    }
    return tiles;
  },
  getZoneSlots(hill, map, rules, side) {
    const tiles = this.getPassableInZone(hill, map, rules);
    if (side === 0) {
      tiles.sort((a, b) => a[0] - b[0]);
    } else {
      tiles.sort((a, b) => b[0] - a[0]);
    }
    return tiles;
  },
  getSlotForUnit(unit, units, hill, map, rules, side) {
    const capturers = units.filter(u => !u.air && u.kind !== "drone");
    const slots = this.getZoneSlots(hill, map, rules, side);
    const unitIndex = capturers.findIndex(u => u.id === unit.id);
    
    if (unit.kind === "scout") {
      return slots[Math.floor(slots.length / 2)]; // centre-most back tile
    } else if (unit.kind === "mbt") {
      const mbtIndex = capturers.filter(u => u.kind === "mbt").findIndex(u => u.id === unit.id);
      if (mbtIndex === 0) {
        // anchor - front-centre tile
        return slots[0];
      } else {
        // screen - front tile on the side the enemy approaches
        const enemyY = enemies.length > 0 ? enemies[0].y : hill.y + hill.h / 2;
        const closestSlot = slots.find(s => Math.abs(s[1] - enemyY) < 1.5);
        return closestSlot || slots[0];
      }
    } else if (unit.kind === "engineer") {
      return slots[slots.length - 1]; // back tile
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
  tick(obs) {
    const orders = [];
    const { me, enemies, hill, map, rules } = obs;
    const side = obs.side;
    const enemySide = 1 - side;
    const spawnX = side === 0 ? 1.5 : 38.5;
    const retreatX = side === 0 ? spawnX - 3 : spawnX + 3;
    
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
    
    for (const unit of me.units) {
      const state = unitStates.get(unit.id);
      const isCapturer = !unit.air && unit.kind !== "drone";
      const isRetreating = unit.hp < unit.maxHp * 0.35;
      const isNearSpawn = unit.x < 5 || unit.x > 35;
      
      if (isRetreating && !inZone(unit)) {
        const retreatTarget = [retreatX, unit.y];
        orders.push({ id: unit.id, move: retreatTarget });
        const target = this.pickTarget(obs, unit, enemies, enemies);
        if (target) orders.push({ id: unit.id, fire: target.id });
        continue;
      }
      
      if (unit.kind === "drone") {
        const center = [hill.x + hill.w / 2, hill.y + hill.h / 2];
        const dx = side === 0 ? 3 : -3;
        const targetX = center[0] + dx;
        const targetY = center[1];
        orders.push({ id: unit.id, move: [targetX, targetY] });
        const target = this.pickTarget(obs, unit, enemies, enemies);
        if (target) orders.push({ id: unit.id, fire: target.id });
        continue;
      }
      
      if (isCapturer) {
        const slot = this.getSlotForUnit(unit, me.units, hill, map, rules, side);
        const slotKey = `${Math.floor(slot.x)},${Math.floor(slot.y)}`;
        const isSlot = this.dist(unit, slot) < 0.6;
        const shouldHold = isSlot && inZone(unit);
        
        if (shouldHold) {
          orders.push({ id: unit.id, hold: true });
          const target = this.pickTarget(obs, unit, enemies, enemies);
          if (target) orders.push({ id: unit.id, fire: target.id });
        } else {
          const path = this.bfs(obs, unit.x, unit.y, Math.floor(slot.x), Math.floor(slot.y));
          if (path.length > 0) {
            orders.push({ id: unit.id, move: path[0] });
            const target = this.pickTarget(obs, unit, enemies, enemies);
            if (target) orders.push({ id: unit.id, fire: target.id });
          } else {
            orders.push({ id: unit.id, move: [slot.x, slot.y] });
            const target = this.pickTarget(obs, unit, enemies, enemies);
            if (target) orders.push({ id: unit.id, fire: target.id });
          }
        }
        
        if (unit.kind === "engineer" && inZone(unit) && unit.minesLeft > 0) {
          orders.push({ id: unit.id, mine: true });
        }
        continue;
      }
      
      const target = this.pickTarget(obs, unit, enemies, enemies);
      if (target) {
        orders.push({ id: unit.id, fire: target.id });
      }
    }
    
    return orders;
  }
};
