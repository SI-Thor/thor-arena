const controller = {
  state: null,
  
  hello(h) {
    this.state = {
      pathCache: new Map(),
      lastPathTick: 0,
      unitState: new Map()
    };
  },

  draft(h) {
    return ["scout", "scout", "drone", "mbt", "engineer"];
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
    
    // Find closest enemy
    let closestEnemy = null;
    let minDist = Infinity;
    for (const enemy of enemies) {
      const dist = Math.hypot(enemy.x - me.units[0].x, enemy.y - me.units[0].y);
      if (dist < minDist) {
        minDist = dist;
        closestEnemy = enemy;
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
