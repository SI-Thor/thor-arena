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
  slotFor(u, h, units) {
    const slot = { x: h.x + h.w / 2, y: h.y + h.h / 2 };
    if (u.kind === "scout") {
      const idx = units.filter(x => x.kind === "scout").findIndex(x => x.id === u.id);
      slot.x += idx + 1;
      slot.y += idx + 1;
    } else if (u.kind === "engineer") {
      slot.x += 1;
      slot.y += 2;
    } else if (u.kind === "mbt") {
      slot.x = h.x + h.w / 2;
      slot.y = h.y + h.h / 2;
    }
    return slot;
  },
  pickTarget(obs, u) {
    const { enemies, rules } = obs;
    const range = rules.kinds[u.kind].range;
    const minRange = rules.kinds[u.kind].minRange;
    let target = null;
    let minDist = Infinity;
    for (const e of enemies) {
      const d = this.dist(u, e);
      if (d >= minRange && d <= range && d < minDist) {
        minDist = d;
        target = e;
      }
    }
    return target;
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
        this.state.unitState.set(unit.id, { path: [], waypoint: null, lastMoveTick: 0, targetKey: null });
      }
    }
    
    const unitStates = this.state.unitState;
    const inZone = (u) => u.x >= hill.x && u.x < hill.x + hill.w && u.y >= hill.y && u.y < hill.y + hill.h;
    const isCapturing = () => {
      const capturers = me.units.filter(u => !u.air && inZone(u));
      const enemyInZone = enemies.some(e => !e.air && inZone(e));
      return capturers.length > 0 && !enemyInZone;
    };
    
    const enemyInZone = enemies.some(e => !e.air && inZone(e));
    const lowestHp = enemies.reduce((min, e) => e.hp < min.hp ? e : min, { hp: Infinity });
    
    for (const unit of me.units) {
      const state = unitStates.get(unit.id);
      const target = this.pickTarget(obs, unit);
      const isCapturer = !unit.air && unit.kind !== "drone";
      const isRetreating = unit.hp < unit.maxHp * 0.4;
      const isNearSpawn = unit.x < 5 || unit.x > 35;
      
      if (isRetreating && !inZone(unit)) {
        const retreatTarget = [retreatX, unit.y];
        orders.push({ id: unit.id, move: retreatTarget });
        if (target) orders.push({ id: unit.id, fire: target.id });
        continue;
      }
      
      if (unit.kind === "drone") {
        const center = [hill.x + hill.w / 2, hill.y + hill.h / 2];
        const dx = side === 0 ? 3 : -3;
        const targetX = center[0] + dx;
        const targetY = center[1];
        orders.push({ id: unit.id, move: [targetX, targetY] });
        if (target) orders.push({ id: unit.id, fire: target.id });
        continue;
      }
      
      if (isCapturer) {
        const slot = this.slotFor(unit, hill, me.units);
        const slotKey = `${slot.x},${slot.y}`;
        const isSlot = this.dist(unit, slot) < 0.6;
        const shouldHold = isSlot && inZone(unit);
        
        if (shouldHold) {
          orders.push({ id: unit.id, hold: true });
          if (target) orders.push({ id: unit.id, fire: target.id });
        } else {
          const path = this.bfs(obs, unit.x, unit.y, slot.x, slot.y);
          if (path.length > 0) {
            orders.push({ id: unit.id, move: path[0] });
            if (target) orders.push({ id: unit.id, fire: target.id });
          } else {
            orders.push({ id: unit.id, move: [slot.x, slot.y] });
            if (target) orders.push({ id: unit.id, fire: target.id });
          }
        }
        
        if (unit.kind === "engineer" && inZone(unit) && unit.minesLeft > 0) {
          orders.push({ id: unit.id, mine: true });
        }
        continue;
      }
      
      if (target) {
        orders.push({ id: unit.id, fire: target.id });
      }
    }
    
    return orders;
  }
};
