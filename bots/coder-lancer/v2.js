const controller = {
  state: null,
  
  hello(h) {
    this.state = {
      pathCache: new Map(),
      unitState: new Map()
    };
  },

  draft(h) {
    return ["scout", "scout", "drone", "mbt", "engineer"];
  },

  // BFS pathfinding to tile centres
  findPath(obs, fromX, fromY, toX, toY) {
    const { map, rules } = obs;
    const queue = [[fromX, fromY, []]];
    const visited = new Set();
    const key = `${Math.floor(fromX)},${Math.floor(fromY)},${Math.floor(toX)},${Math.floor(toY)}`;
    
    if (this.state.pathCache.has(key)) {
      return this.state.pathCache.get(key);
    }
    
    visited.add(`${Math.floor(fromX)},${Math.floor(fromY)}`);
    
    while (queue.length > 0) {
      const [x, y, path] = queue.shift();
      
      if (Math.abs(x - toX) < 0.5 && Math.abs(y - toY) < 0.5) {
        this.state.pathCache.set(key, path);
        return path;
      }
      
      const directions = [
        [0, 1], [0, -1], [1, 0], [-1, 0],
        [1, 1], [1, -1], [-1, 1], [-1, -1]
      ];
      
      for (const [dx, dy] of directions) {
        const nx = x + dx;
        const ny = y + dy;
        const tileKey = `${Math.floor(nx)},${Math.floor(ny)}`;
        
        if (visited.has(tileKey)) continue;
        if (nx < 0 || nx >= map.w || ny < 0 || ny >= map.h) continue;
        
        const terrainClass = map.terrain[Math.floor(ny)][Math.floor(nx)];
        if (rules.terrainSpeed[terrainClass] <= 0) continue;
        
        visited.add(tileKey);
        queue.push([nx, ny, [...path, [nx, ny]]]);
      }
    }
    
    this.state.pathCache.set(key, []);
    return [];
  },

  tick(obs) {
    const orders = [];
    const { me, enemies, hill, map, rules } = obs;
    
    // Update unit state
    for (const unit of me.units) {
      if (!this.state.unitState.has(unit.id)) {
        this.state.unitState.set(unit.id, {
          path: [],
          waypoint: null,
          lastMoveTick: 0,
          lastTarget: null
        });
      }
    }
    
    // Focus fire on lowest hp enemy
    let target = null;
    let minHp = Infinity;
    for (const enemy of enemies) {
      if (enemy.hp < minHp) {
        minHp = enemy.hp;
        target = enemy;
      }
    }
    
    // Process each unit
    for (const unit of me.units) {
      const unitState = this.state.unitState.get(unit.id);
      
      // Kiting logic
      if (unit.hp < unit.maxHp * 0.4) {
        // Move back 3 tiles toward spawn
        const direction = unit.side === 0 ? 1 : -1;
        const targetX = unit.x - direction * 3;
        const targetY = unit.y;
        orders.push({ id: unit.id, move: [targetX, targetY] });
        if (target) {
          orders.push({ id: unit.id, fire: target.id });
        }
        continue;
      }
      
      // Engineer mines hill
      if (unit.kind === "engineer" && target) {
        const inHill = Math.abs(unit.x - hill.x) < hill.w/2 && Math.abs(unit.y - hill.y) < hill.h/2;
        if (inHill && unit.minesLeft > 0) {
          orders.push({ id: unit.id, mine: true });
        }
      }
      
      // Scout and drone move toward hill
      if (unit.kind === "scout" || unit.kind === "drone") {
        // Move toward hill
        const targetX = hill.x;
        const targetY = hill.y;
        orders.push({ id: unit.id, move: [targetX, targetY] });
        if (target) {
          orders.push({ id: unit.id, fire: target.id });
        }
        continue;
      }
      
      // MBT follows and captures
      if (unit.kind === "mbt") {
        // Move toward hill
        const targetX = hill.x;
        const targetY = hill.y;
        orders.push({ id: unit.id, move: [targetX, targetY] });
        if (target) {
          orders.push({ id: unit.id, fire: target.id });
        }
        continue;
      }
      
      // Other units
      if (target) {
        orders.push({ id: unit.id, fire: target.id });
      }
    }
    
    return orders;
  }
};
