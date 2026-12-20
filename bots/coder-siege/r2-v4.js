const controller = {
  hello(h) {
    this.state = {
      lastEnemyPositions: new Map(),
      unitPaths: new Map(),
      lastHillCapture: 0,
      pathCache: new Map()
    };
  },
  
  draft(h) {
    return ["artillery","artillery","scout","mbt"];
  },
  
  tick(obs) {
    const { me, enemies, hill, map, rules, tick, side } = obs;
    const state = this.state;
    
    // Reset path cache every tick
    state.pathCache.clear();
    
    // Update last enemy positions
    for (const enemy of enemies) {
      const last = state.lastEnemyPositions.get(enemy.id) || {x: enemy.x, y: enemy.y, tick};
      state.lastEnemyPositions.set(enemy.id, {
        x: enemy.x,
        y: enemy.y,
        tick,
        vx: enemy.x - last.x,
        vy: enemy.y - last.y
      });
    }
    
    // Visible enemies (no sight filter)
    const visibleEnemies = enemies || [];
    
    // Orders array
    const orders = [];
    
    // Find unit kinds
    const artilleryUnits = me.units.filter(u => u.kind === "artillery");
    const scoutUnits = me.units.filter(u => u.kind === "scout");
    const mbtUnits = me.units.filter(u => u.kind === "mbt");
    const engineerUnits = me.units.filter(u => u.kind === "engineer");
    
    // Hill center
    const hillCenterX = hill.x + hill.w / 2;
    const hillCenterY = hill.y + hill.h / 2;
    
    // Find focus enemy (closest visible enemy to hill)
    let focusEnemy = null;
    let minDistToHill = Infinity;
    for (const enemy of visibleEnemies) {
      const dist = Math.sqrt((enemy.x - hillCenterX)**2 + (enemy.y - hillCenterY)**2);
      if (dist < minDistToHill) {
        minDistToHill = dist;
        focusEnemy = enemy;
      }
    }
    
    // Artillery logic
    for (let i = 0; i < artilleryUnits.length; i++) {
      const art = artilleryUnits[i];
      let targetTile = null;
      let moveTarget = null;
      let shouldFire = false;
      
      // Determine standoff position for this artillery
      const ownSide = side === 0 ? 0 : 1;
      let standoffX = hillCenterX;
      let standoffY = hillCenterY;
      
      if (focusEnemy) {
        // Move to standoff ring around focus enemy
        const dx = art.x - focusEnemy.x;
        const dy = art.y - focusEnemy.y;
        const dist = Math.sqrt(dx*dx + dy*dy);
        const dirX = dx / dist;
        const dirY = dy / dist;
        
        const targetDist = Math.min(11, Math.max(5, dist));
        standoffX = focusEnemy.x + dirX * targetDist;
        standoffY = focusEnemy.y + dirY * targetDist;
      } else {
        // Move to standoff ring around hill center
        const targetDist = 9;
        const dirX = ownSide === 0 ? -1 : 1;
        standoffX = hillCenterX + dirX * targetDist;
        standoffY = hillCenterY;
      }
      
      // Adjust standoff Y for gun separation
      const offset = (i === 0 ? -2 : 2);
      standoffY += offset;
      
      // Clamp standoff position to map bounds
      standoffX = Math.max(1.5, Math.min(map.w - 1.5, standoffX));
      standoffY = Math.max(2.5, Math.min(map.h - 2.5, standoffY));
      
      // Check if we should move
      const distToStandoff = Math.sqrt((art.x - standoffX)**2 + (art.y - standoffY)**2);
      if (distToStandoff > 1.5) {
        moveTarget = [standoffX, standoffY];
      }
      
      // Find target enemy
      let targetEnemy = null;
      let minHp = Infinity;
      
      for (const enemy of visibleEnemies) {
        if (enemy.air) continue;
        const dist = Math.sqrt((enemy.x - art.x)**2 + (enemy.y - art.y)**2);
        if (dist >= 4 && dist <= 11 && enemy.hp < minHp) {
          minHp = enemy.hp;
          targetEnemy = enemy;
        }
      }
      
      // If we have a visible target, fire at it
      if (targetEnemy) {
        const lastPos = state.lastEnemyPositions.get(targetEnemy.id);
        let targetX = Math.floor(targetEnemy.x);
        let targetY = Math.floor(targetEnemy.y);
        
        // Lead target if moving
        if (lastPos && tick - lastPos.tick < 150) {
          const velX = lastPos.vx;
          const velY = lastPos.vy;
          const dist = Math.sqrt((targetEnemy.x - art.x)**2 + (targetEnemy.y - art.y)**2);
          if (dist >= 8) {
            const flight = Math.max(1, Math.round(dist));
            const leadX = Math.min(2, Math.floor(velX * flight));
            const leadY = Math.min(2, Math.floor(velY * flight));
            targetX += leadX;
            targetY += leadY;
          }
        }
        
        // Check splash guard
        let splashSafe = true;
        for (const unit of me.units) {
          if (unit.kind === "artillery" || unit.kind === "mbt" || unit.kind === "scout") {
            const dist = Math.sqrt((unit.x - (targetX + 0.5))**2 + (unit.y - (targetY + 0.5))**2);
            if (dist <= 1.2 && unit.hp < 40) {
              splashSafe = false;
              break;
            }
          }
        }
        
        if (splashSafe) {
          targetTile = [targetX, targetY];
          shouldFire = true;
        }
      } else {
        // Try last known position
        let lastKnown = null;
        let lastKnownDist = Infinity;
        for (const [id, pos] of state.lastEnemyPositions.entries()) {
          if (tick - pos.tick < 150) {
            const dist = Math.sqrt((pos.x - art.x)**2 + (pos.y - art.y)**2);
            if (dist >= 4 && dist <= 11 && dist < lastKnownDist) {
              lastKnownDist = dist;
              lastKnown = pos;
            }
          }
        }
        
        if (lastKnown) {
          targetTile = [Math.floor(lastKnown.x), Math.floor(lastKnown.y)];
          shouldFire = true;
        }
      }
      
      // Fire at target if in range
      if (shouldFire && targetTile) {
        const [tx, ty] = targetTile;
        const dist = Math.sqrt((tx + 0.5 - art.x)**2 + (ty + 0.5 - art.y)**2);
        if (dist >= 4 && dist <= 11) {
          orders.push({id: art.id, fireAt: [tx, ty]});
        }
      }
      
      // Move if needed
      if (moveTarget) {
        orders.push({id: art.id, move: moveTarget});
      }
    }
    
    // Scout logic
    for (const scout of scoutUnits) {
      // Scout moves to center of hill zone
      const targetX = hill.x + hill.w / 2;
      const targetY = hill.y + hill.h / 2;
      
      // Check if in zone
      const inZone = (scout.x >= hill.x && scout.x < hill.x + hill.w &&
                      scout.y >= hill.y && scout.y < hill.y + hill.h);
      
      if (!inZone) {
        // Move to center of hill zone
        orders.push({id: scout.id, move: [targetX + 0.5, targetY + 0.5]});
      } else {
        // Stay capturing and spot
        // Fire at lowest hp enemy in range
        let targetEnemy = null;
        let minHp = Infinity;
        for (const enemy of visibleEnemies) {
          if (enemy.air) continue;
          const dist = Math.sqrt((enemy.x - scout.x)**2 + (enemy.y - scout.y)**2);
          if (dist <= 4 && enemy.hp < minHp) {
            minHp = enemy.hp;
            targetEnemy = enemy;
          }
        }
        
        if (targetEnemy) {
          orders.push({id: scout.id, fire: targetEnemy.id});
        }
        
        // Continue capturing
        orders.push({id: scout.id, hold: true});
      }
    }
    
    // MBT logic
    for (const mbt of mbtUnits) {
      // Move to center of hill zone if not there
      const targetX = hill.x + hill.w / 2;
      const targetY = hill.y + hill.h / 2;
      
      // Check if in zone
      const inZone = (mbt.x >= hill.x && mbt.x < hill.x + hill.w &&
                      mbt.y >= hill.y && mbt.y < hill.y + hill.h);
      
      if (!inZone) {
        // Move to center of hill zone
        orders.push({id: mbt.id, move: [targetX + 0.5, targetY + 0.5]});
      } else {
        // Fire at lowest hp enemy in range
        let targetEnemy = null;
        let minHp = Infinity;
        for (const enemy of visibleEnemies) {
          if (enemy.air) continue;
          const dist = Math.sqrt((enemy.x - mbt.x)**2 + (enemy.y - mbt.y)**2);
          if (dist <= 6 && enemy.hp < minHp) {
            minHp = enemy.hp;
            targetEnemy = enemy;
          }
        }
        
        if (targetEnemy) {
          orders.push({id: mbt.id, fire: targetEnemy.id});
        }
        
        // Continue capturing
        orders.push({id: mbt.id, hold: true});
      }
    }
    
    // Engineer logic
    for (const engineer of engineerUnits) {
      // Move to zone entry point
      const targetX = side === 0 ? hill.x + 1 : hill.x + hill.w - 2;
      const targetY = hill.y + hill.h / 2;
      
      // Check if in zone
      const inZone = (engineer.x >= hill.x && engineer.x < hill.x + hill.w &&
                      engineer.y >= hill.y && engineer.y < hill.y + hill.h);
      
      if (!inZone) {
        // Move to zone entry
        orders.push({id: engineer.id, move: [targetX + 0.5, targetY + 0.5]});
      } else {
        // Mine if in position
        if (engineer.minesLeft > 0) {
          orders.push({id: engineer.id, mine: true});
        }
        
        // Fire at lowest hp enemy in range
        let targetEnemy = null;
        let minHp = Infinity;
        for (const enemy of visibleEnemies) {
          if (enemy.air) continue;
          const dist = Math.sqrt((enemy.x - engineer.x)**2 + (enemy.y - engineer.y)**2);
          if (dist <= 4 && enemy.hp < minHp) {
            minHp = enemy.hp;
            targetEnemy = enemy;
          }
        }
        
        if (targetEnemy) {
          orders.push({id: engineer.id, fire: targetEnemy.id});
        }
        
        // Continue capturing
        orders.push({id: engineer.id, hold: true});
      }
    }
    
    return orders;
  }
};
