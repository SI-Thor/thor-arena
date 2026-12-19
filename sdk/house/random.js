const controller = {
  hello() {},
  draft(h) {
    const kinds = ["mbt", "scout", "artillery", "engineer", "drone", "support", "aa"];
    const costs = { mbt: 30, scout: 12, artillery: 28, engineer: 18, drone: 14, support: 20, aa: 22 };
    const squad = [];
    let budget = 100;
    while (squad.length < 6 && budget >= 12) { // 12 = cheapest kind; below that nothing fits
      const kind = kinds[Math.floor(Math.random() * kinds.length)];
      if (costs[kind] <= budget) {
        squad.push(kind);
        budget -= costs[kind];
      }
    }
    return squad.length >= 3 ? squad : ["mbt", "mbt", "scout", "engineer"];
  },
  tick(obs) {
    const orders = [];
    const { me, enemies, map, rng } = obs;
    const { terrain } = map;
    
    for (const unit of me.units) {
      const order = { id: unit.id };
      const roll = rng();
      
      if (roll < 0.5) {
        // Move to random passable tile
        let target;
        let attempts = 0;
        do {
          target = [Math.floor(rng() * map.w), Math.floor(rng() * map.h)];
          attempts++;
        } while (terrain[target[1]][target[0]] === 0 && attempts < 100);
        
        if (attempts < 100) {
          order.move = target;
        } else {
          order.hold = true;
        }
      } else if (roll < 0.8 && enemies.length > 0) {
        // Fire at random visible enemy
        const target = enemies[Math.floor(rng() * enemies.length)];
        order.fire = target.id;
      } else {
        // Hold
        order.hold = true;
      }
      
      // Engineer mine laying
      if (unit.kind === "engineer" && rng() < 0.2 && unit.minesLeft > 0) {
        order.mine = true;
      }
      
      orders.push(order);
    }
    
    return orders;
  }
};
