const controller = {
  hello() {},
  draft() {
    return ["mbt", "mbt", "scout", "scout"];
  },
  tick(obs) {
    const { me, enemies, hill, rng } = obs;
    const orders = [];
    
    for (const unit of me.units) {
      if (unit.stun) continue;
      
      const target = enemies.length > 0 
        ? enemies.reduce((best, enemy) => {
            const dist = Math.hypot(enemy.x - unit.x, enemy.y - unit.y);
            return dist < best.dist ? { enemy, dist } : best;
          }, { enemy: null, dist: Infinity }).enemy
        : null;
      
      if (target) {
        const dist = Math.hypot(target.x - unit.x, target.y - unit.y);
        if (dist <= 6) {
          orders.push({ id: unit.id, fire: target.id });
        } else {
          orders.push({ id: unit.id, move: [target.x, target.y] });
        }
      } else {
        const targetX = hill.x + hill.w/2 + (rng() - 0.5) * 2;
        const targetY = hill.y + hill.h/2 + (rng() - 0.5) * 2;
        orders.push({ id: unit.id, move: [targetX, targetY] });
      }
    }
    
    return orders;
  }
};
