const controller = {
  hello(h) {
    // No initialization needed
  },

  draft(h) {
    // Legal draft with 3 mbt and 1 aa to stay under 100 points
    // Total cost: 30 + 30 + 22 + 12 = 94
    return ["mbt", "mbt", "aa", "scout"];
  },

  tick(obs) {
    const orders = [];
    const me = obs.me;
    const enemies = obs.enemies;
    const hill = obs.hill;
    
    // Find the nearest visible enemy
    let nearestEnemy = null;
    let minDistance = Infinity;
    
    for (const enemy of enemies) {
      const dx = enemy.x - me.units[0].x;
      const dy = enemy.y - me.units[0].y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      
      if (distance < minDistance) {
        minDistance = distance;
        nearestEnemy = enemy;
      }
    }
    
    // Target selection priority:
    // 1. Nearest visible enemy
    // 2. Hill if no enemies visible
    let target = null;
    
    if (nearestEnemy) {
      target = nearestEnemy;
    } else {
      // No visible enemies, charge the hill
      target = {
        x: hill.x + hill.w / 2,
        y: hill.y + hill.h / 2
      };
    }
    
    // Process each unit
    for (const unit of me.units) {
      // Move towards target
      orders.push({
        id: unit.id,
        move: [target.x, target.y]
      });
      
      // If unit can fire and has a target
      if (unit.kind !== "scout" && unit.kind !== "drone" && unit.kind !== "support") {
        // Find lowest HP enemy in range
        let lowestHpEnemy = null;
        let minHp = Infinity;
        
        for (const enemy of enemies) {
          const dx = enemy.x - unit.x;
          const dy = enemy.y - unit.y;
          const distance = Math.sqrt(dx * dx + dy * dy);
          
          // Check if enemy is in range
          const range = obs.rules.kinds[unit.kind].range;
          if (distance <= range && enemy.hp < minHp) {
            minHp = enemy.hp;
            lowestHpEnemy = enemy;
          }
        }
        
        if (lowestHpEnemy) {
          // Fire at the lowest HP enemy
          orders.push({
            id: unit.id,
            fire: lowestHpEnemy.id
          });
        }
      }
      
      // Engineers lay mines
      if (unit.kind === "engineer" && unit.minesLeft > 0) {
        // Lay mine at current position
        orders.push({
          id: unit.id,
          mine: true
        });
      }
    }
    
    return orders;
  }
};
