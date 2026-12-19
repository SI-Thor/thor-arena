const controller = {
  hello(h) {
    this.lastSeen = {};
    this.scouts = [];
    this.drones = [];
    this.artillery = [];
    this.mbt = [];
    this.engineer = [];
    this.squad = [];
    this.hillZone = null;
  },

  draft(h) {
    return ["mbt", "artillery", "scout", "engineer"];
  },

  tick(obs) {
    const orders = [];
    const { me, enemies, map, hill, side, tick } = obs;
    
    // Update squad units
    this.squad = me.units;
    this.scouts = me.units.filter(u => u.kind === "scout");
    this.drones = me.units.filter(u => u.kind === "drone");
    this.artillery = me.units.filter(u => u.kind === "artillery");
    this.mbt = me.units.filter(u => u.kind === "mbt");
    this.engineer = me.units.filter(u => u.kind === "engineer");
    
    // Update hill zone
    if (hill) {
      this.hillZone = hill;
    }
    
    // Update last seen positions
    enemies.forEach(e => {
      this.lastSeen[e.id] = { x: e.x, y: e.y, tick: tick };
    });
    
    // Find closest enemy to hill
    let closestEnemy = null;
    let minDist = Infinity;
    enemies.forEach(e => {
      if (this.hillZone) {
        const dist = Math.sqrt(Math.pow(e.x - this.hillZone.x, 2) + Math.pow(e.y - this.hillZone.y, 2));
        if (dist < minDist) {
          minDist = dist;
          closestEnemy = e;
        }
      }
    });
    
    // Move scouts and drones ahead
    this.scouts.forEach(scout => {
      if (this.hillZone) {
        const targetX = side === 0 ? this.hillZone.x + 5 : this.hillZone.x - 5;
        const targetY = this.hillZone.y;
        const distToTarget = Math.sqrt(Math.pow(scout.x - targetX, 2) + Math.pow(scout.y - targetY, 2));
        
        if (distToTarget > 2) {
          orders.push({ id: scout.id, move: [targetX, targetY] });
        } else {
          orders.push({ id: scout.id, hold: true });
        }
      }
    });
    
    this.drones.forEach(drone => {
      if (this.hillZone) {
        const targetX = side === 0 ? this.hillZone.x + 5 : this.hillZone.x - 5;
        const targetY = this.hillZone.y;
        const distToTarget = Math.sqrt(Math.pow(drone.x - targetX, 2) + Math.pow(drone.y - targetY, 2));
        
        if (distToTarget > 2) {
          orders.push({ id: drone.id, move: [targetX, targetY] });
        } else {
          orders.push({ id: drone.id, hold: true });
        }
      }
    });
    
    // Artillery targeting
    this.artillery.forEach(art => {
      // Fire at last seen position if enemy is not visible
      let target = null;
      
      // Find nearest last seen enemy
      let nearestLastSeen = null;
      let minLastSeenDist = Infinity;
      
      Object.entries(this.lastSeen).forEach(([id, pos]) => {
        if (pos.tick + 10 > tick) { // Last seen within 10 ticks
          const dist = Math.sqrt(Math.pow(art.x - pos.x, 2) + Math.pow(art.y - pos.y, 2));
          if (dist < minLastSeenDist) {
            minLastSeenDist = dist;
            nearestLastSeen = pos;
          }
        }
      });
      
      if (nearestLastSeen) {
        target = nearestLastSeen;
      }
      
      // If no last seen, fire at visible enemies
      if (!target && enemies.length > 0) {
        const sorted = enemies.sort((a, b) => a.hp - b.hp);
        const lowest = sorted[0];
        if (lowest) {
          target = { x: lowest.x, y: lowest.y };
        }
      }
      
      if (target) {
        orders.push({ id: art.id, fireAt: [target.x, target.y] });
      }
    });
    
    // Engineer mines
    this.engineer.forEach(eng => {
      // Mine hill approaches
      if (this.hillZone) {
        const distToHill = Math.sqrt(Math.pow(eng.x - this.hillZone.x, 2) + Math.pow(eng.y - this.hillZone.y, 2));
        if (distToHill < 8 && eng.minesLeft > 0) {
          orders.push({ id: eng.id, mine: true });
        }
      }
      
      // Mine when near enemies
      if (enemies.length > 0) {
        const nearestEnemy = enemies.reduce((min, enemy) => {
          const dist = Math.sqrt(Math.pow(eng.x - enemy.x, 2) + Math.pow(eng.y - enemy.y, 2));
          return dist < min.dist ? { dist, enemy } : min;
        }, { dist: Infinity, enemy: null });
        
        if (nearestEnemy.enemy && nearestEnemy.dist < 5 && eng.minesLeft > 0) {
          orders.push({ id: eng.id, mine: true });
        }
      }
    });
    
    // MBT and Scout movement
    const groundUnits = [...this.mbt, ...this.scouts];
    groundUnits.forEach(unit => {
      // Kiting logic
      if (unit.hp < unit.maxHp * 0.4) {
        // Pull back
        const retreatX = unit.x - (side === 0 ? -2 : 2);
        const retreatY = unit.y - 2;
        orders.push({ id: unit.id, move: [retreatX, retreatY] });
        return;
      }
      
      // Move toward hill
      if (this.hillZone) {
        const targetX = side === 0 ? this.hillZone.x + 3 : this.hillZone.x - 3;
        const targetY = this.hillZone.y;
        const distToTarget = Math.sqrt(Math.pow(unit.x - targetX, 2) + Math.pow(unit.y - targetY, 2));
        
        if (distToTarget > 5) {
          orders.push({ id: unit.id, move: [targetX, targetY] });
        } else {
          // Fire at enemies
          if (enemies.length > 0) {
            const sorted = enemies.sort((a, b) => a.hp - b.hp);
            const lowest = sorted[0];
            if (lowest) {
              orders.push({ id: unit.id, fire: lowest.id });
            }
          }
        }
      }
    });
    
    // Default movement for any units not ordered yet
    me.units.forEach(unit => {
      if (!orders.some(o => o.id === unit.id)) {
        if (this.hillZone) {
          const targetX = side === 0 ? this.hillZone.x + 3 : this.hillZone.x - 3;
          const targetY = this.hillZone.y;
          orders.push({ id: unit.id, move: [targetX, targetY] });
        }
      }
    });
    
    return orders;
  }
};
