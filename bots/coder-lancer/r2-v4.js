const controller = {
  state: null,
  hello(h) {
    this.state = { pathCache: new Map(), unitState: new Map() };
  },
  draft(h) {
    return ["scout", "scout", "drone", "mbt", "engineer", "scout"];
  },
  dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); },
  inZone(u, h) { return u.x >= h.x && u.x < h.x + h.w && u.y >= h.y && u.y < h.y + h.h; },
  bfs(obs, fromX, fromY, toX, toY) {
    const { map, rules } = obs;
    if (fromX === toX && fromY === toY) return [];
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
  slotFor(u, h, units, passableTiles) {
    const capturers = units.filter(x => !x.air && x.kind !== "drone");
    const idx = capturers.findIndex(x => x.id === u.id);
    if (idx === -1) return { x: h.x + h.w / 2, y: h.y + h.h / 2 };
    const sortedTiles = passableTiles.sort((a, b) => {
      const distA = Math.hypot(a[0] - (h.x + h.w / 2), a[1] - (h.y + h.h / 2));
      const distB = Math.hypot(b[0] - (h.x + h.w / 2), b[1] - (h.y + h.h / 2));
      return distA - distB;
    });
    if (idx >= sortedTiles.length) return { x: h.x + h.w / 2, y: h.y + h.h / 2 };
    return { x: sortedTiles[idx][0], y: sortedTiles[idx][1] };
  },
  pickTarget(obs, u, inZoneEnemies, allEnemies) {
    const { rules } = obs;
    const range = rules.kinds[u.kind].range;
    const minRange = rules.kinds[u.kind].minRange;
    let target = null;
    let minDist = Infinity;
    const inRange = allEnemies.filter(e => {
      const d = this.dist(u, e);
      return d >= minRange && d <= range;
    });
    if (inRange.length === 0) return null;
    const inZoneInRange = inRange.filter(e => this.inZone(e, obs.hill));
    const targets = inZoneInRange.length > 0 ? inZoneInRange : inRange;
    for (const e of targets) {
      const d = this.dist(u, e);
      if (d < minDist) {
        minDist = d;
        target = e;
      }
    }
    return target;
  },
  moveTo(unit, tx, ty, obs) {
    const st = this.state.unitState.get(unit.id);
    const key = `${Math.floor(tx)},${Math.floor(ty)}`;
    if (key !== st.targetKey || obs.tick - st.lastPathTick > 30 || !st.path.length) {
      st.path = this.bfs(obs, unit.x, unit.y, Math.floor(tx), Math.floor(ty));
      st.wi = 0;
      st.targetKey = key;
      st.lastPathTick = obs.tick;
    }
    if (st.path.length === 0) return [tx, ty];
    const wp = st.path[Math.min(st.wi + 2, st.path.length - 1)];
    if (this.dist(unit, wp) < 0.45) st.wi += 2;
    return wp;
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
          wi: 0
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
    const lowestHp = enemies.reduce((min, e) => e.hp < min.hp ? e : min, { hp: Infinity });
    
    for (const unit of me.units) {
      const state = unitStates.get(unit.id);
      const isCapturer = !unit.air && unit.kind !== "drone";
      const isRetreating = unit.hp < unit.maxHp * 0.35;
      const isNearSpawn = unit.x < 5 || unit.x > 35;
      
      if (isRetreating && !inZone(unit)) {
        const retreatTarget = [retreatX, unit.y];
        const wp = this.moveTo(unit, retreatTarget[0], retreatTarget[1], obs);
        orders.push({ id: unit.id, move: wp });
        const target = this.pickTarget(obs, unit, enemies, enemies);
        if (target) orders.push({ id: unit.id, fire: target.id });
        continue;
      }
      
      if (unit.kind === "drone") {
        const center = [hill.x + hill.w / 2, hill.y + hill.h / 2];
        const dx = side === 0 ? 3 : -3;
        const targetX = center[0] + dx;
        const targetY = center[1];
        const wp = this.moveTo(unit, targetX, targetY, obs);
        orders.push({ id: unit.id, move: wp });
        const target = this.pickTarget(obs, unit, enemies, enemies);
        if (target) orders.push({ id: unit.id, fire: target.id });
        continue;
      }
      
      if (isCapturer) {
        const slot = this.slotFor(unit, hill, me.units, passableTiles);
        const slotKey = `${Math.floor(slot.x)},${Math.floor(slot.y)}`;
        const isSlot = this.dist(unit, slot) < 0.6;
        const shouldHold = isSlot && inZone(unit);
        
        if (shouldHold) {
          orders.push({ id: unit.id, hold: true });
          const target = this.pickTarget(obs, unit, enemies, enemies);
          if (target) orders.push({ id: unit.id, fire: target.id });
        } else {
          const wp = this.moveTo(unit, slot.x, slot.y, obs);
          orders.push({ id: unit.id, move: wp });
          const target = this.pickTarget(obs, unit, enemies, enemies);
          if (target) orders.push({ id: unit.id, fire: target.id });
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
