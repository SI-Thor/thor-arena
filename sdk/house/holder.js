const controller = {
  hello(h) {
    // No initialization needed
  },
  
  draft(h) {
    return ["mbt", "aa", "support", "engineer"];
  },
  
  tick(obs) {
    const orders = [];
    const { me, enemies, hill, map, myMines } = obs;
    
    // Find the hill zone edge nearest to our spawn
    const hillCenterX = hill.x + hill.w / 2;
    const hillCenterY = hill.y + hill.h / 2;
    
    // Determine which side we're on
    const isLeftSide = obs.side === 0;
    
    // Calculate the optimal position at the hill edge
    let targetX, targetY;
    
    if (isLeftSide) {
      // Left side - approach from left
      targetX = hill.x + 1;
      targetY = hill.y + Math.floor(hill.h / 2);
    } else {
      // Right side - approach from right
      targetX = hill.x + hill.w - 1;
      targetY = hill.y + Math.floor(hill.h / 2);
    }
    
    // Check if we're in the hill zone
    const inHillZone = (me.units[0].x >= hill.x && 
                       me.units[0].x < hill.x + hill.w &&
                       me.units[0].y >= hill.y && 
                       me.units[0].y < hill.y + hill.h);
    
    // Find closest enemy in range
    let closestEnemy = null;
    let minDistance = Infinity;
    
    for (const enemy of enemies) {
      const dx = me.units[0].x - enemy.x;
      const dy = me.units[0].y - enemy.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      
      // Check if enemy is in range (considering weapon range)
      const weaponRange = obs.rules.kinds[me.units[0].kind].range;
      if (distance <= weaponRange && distance < minDistance) {
        minDistance = distance;
        closestEnemy = enemy;
      }
    }
    
    // For each unit, determine action
    for (const unit of me.units) {
      // Skip if unit is dead
      if (unit.hp <= 0) continue;
      
      // Move to hill zone if not there
      if (!inHillZone) {
        // Move towards hill edge
        orders.push({
          id: unit.id,
          move: [targetX, targetY]
        });
      } else {
        // Check if we need to move due to being pushed out or enemy nearby
        let shouldMove = false;
        let moveX = unit.x;
        let moveY = unit.y;
        
        // Check if enemy is within 2 tiles
        for (const enemy of enemies) {
          const dx = unit.x - enemy.x;
          const dy = unit.y - enemy.y;
          const distance = Math.sqrt(dx * dx + dy * dy);
          
          if (distance <= 2) {
            shouldMove = true;
            // Kite back 2 tiles from the enemy
            const angle = Math.atan2(dy, dx);
            moveX = unit.x + Math.cos(angle) * 2;
            moveY = unit.y + Math.sin(angle) * 2;
            break;
          }
        }
        
        // If we should move, do it
        if (shouldMove) {
          orders.push({
            id: unit.id,
            move: [moveX, moveY]
          });
        } else {
          // Hold position
          orders.push({
            id: unit.id,
            hold: true
          });
        }
      }
      
      // Fire at closest enemy in range
      if (closestEnemy) {
        orders.push({
          id: unit.id,
          fire: closestEnemy.id
        });
      }
      
      // Engineer mines if it's an engineer and not on a mine
      if (unit.kind === "engineer") {
        // Check if we're on a tile that doesn't have a mine
        let hasMine = false;
        for (const mine of myMines) {
          if (Math.floor(mine.x) === Math.floor(unit.x) && 
              Math.floor(mine.y) === Math.floor(unit.y)) {
            hasMine = true;
            break;
          }
        }
        
        // Lay mine if not on a mine
        if (!hasMine) {
          orders.push({
            id: unit.id,
            mine: true
          });
        }
      }
    }
    
    return orders;
  }
};
