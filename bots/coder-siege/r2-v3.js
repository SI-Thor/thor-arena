const controller = {
  hello(h) {
    this.state = {
      lastEnemyPositions: new Map(),
      unitPaths: new Map(),
      lastHillCapture: 0,
      pathCache: new Map(),
      stuckUnits: new Map()
    };
  },
  
  draft(h) {
    return ["artillery","artillery","scout","mbt"];
  },
  
  tick(obs) {
    const { me, enemies, hill, map, rules, tick, side } = obs;
    const state = this.state;
    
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
      
      // Static ring positions
      const ownSide = side === 0 ? 0 : 1;
      const ringX = ownSide === 0 ? hillCenterX - 8.5 : hillCenterX + 8.5;
      const ringY = i === 0 ? hillCenterY - 2.5 : hillCenterY + 2.5;
      
      // Clamp Y to valid range
      const clampedRingY = Math.max(2, Math.min(25, ringY));
      
      // Check if ring position is passable
      let adjustedRingX = ringX;
      let adjustedRingY = clampedRingY;
      if (map.terrain[Math.floor(ringX)][Math.floor(clampedRingY)] === 0) {
        // Search for nearest passable tile
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            const tx = Math.floor(ringX + dx);
            const ty = Math.floor(clampedRingY + dy);
            if (tx >= 0 && tx < map.w && ty >= 0 && ty < map.h) {
              if (map.terrain[tx][ty] > 0) {
                adjustedRingX = tx + 0.5;
                adjustedRingY = ty + 0.5;
                break;
              }
            }
          }
        }
      } else {
        adjustedRingX = ringX + 0.5;
        adjustedRingY = clampedRingY + 0.5;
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
            const lead = Math.min(2.5, Math.abs(velX * flight) + Math.abs(velY * flight));
            targetX += Math.round(velX * flight);
            targetY += Math.round(velY * flight);
          }
        }
        
        targetTile = [targetX, targetY];
        shouldFire = true;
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
      
      // Determine standoff position
      let standoffX = adjustedRingX;
      let standoffY = adjustedRingY;
      
      if (focusEnemy) {
        // Move to standoff ring around focus enemy
        const dx = art.x - focusEnemy.x;
        const dy = art.y - focusEnemy.y;
        const dist = Math.sqrt(dx*dx + dy*dy);
        const dirX = dx / dist;
        const dirY = dy / dist;
        
        const targetDist = Math.min(10.5, Math.max(5, dist));
        standoffX = focusEnemy.x + dirX * targetDist;
        standoffY = focusEnemy.y + dirY * targetDist;
      } else {
        // Move to standoff ring around hill center
        standoffX = adjustedRingX;
        standoffY = adjustedRingY;
      }
      
      // Adjust to passable tile
      const tx = Math.floor(standoffX);
      const ty = Math.floor(standoffY);
      const adjustedX = Math.max(0, Math.min(map.w - 1, tx));
      const adjustedY = Math.max(0, Math.min(map.h - 1, ty));
      
      // Check if we should move
      const distToStandoff = Math.sqrt((art.x - adjustedX)**2 + (art.y - adjustedY)**2);
      if (distToStandoff > 1.5) {
        moveTarget = [adjustedX + 0.5, adjustedY + 0.5];
      }
      
      // Fire at target if in range
      if (shouldFire && targetTile) {
        const [tx, ty] = targetTile;
        const dist = Math.sqrt((tx + 0.5 - art.x)**2 + (ty + 0.5 - art.y)**2);
        // Splash guard
        let canFire = true;
        if (dist >= 4 && dist <= 11) {
          for (const unit of me.units) {
            if (unit.kind === "artillery") continue;
            const unitDist = Math.sqrt((tx + 0.5 - unit.x)**2 + (ty + 0.5 - unit.y)**2);
            if (unitDist <= 1.2 && unit.hp < 40) {
              canFire = false;
              break;
            }
          }
          if (canFire) {
            orders.push({id: art.id, fireAt: [tx, ty]});
          }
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
      // Find focus enemy (lowest hp in zone or visible)
      let focusEnemy = null;
      let minHp = Infinity;
      
      for (const enemy of visibleEnemies) {
        if (enemy.air) continue;
        const dist = Math.sqrt((enemy.x - mbt.x)**2 + (enemy.y - mbt.y)**2);
        if (dist <= 6 && enemy.hp < minHp) {
          minHp = enemy.hp;
          focusEnemy = enemy;
        }
      }
      
      // If no focus enemy in range, find lowest hp visible
      if (!focusEnemy) {
        for (const enemy of visibleEnemies) {
          if (enemy.air) continue;
          const dist = Math.sqrt((enemy.x - mbt.x)**2 + (enemy.y - mbt.y)**2);
          if (dist <= 6 && enemy.hp < minHp) {
            minHp = enemy.hp;
            focusEnemy = enemy;
          }
        }
      }
      
      // Determine if we should move toward focus or stay in slot
      let moveTarget = null;
      
      if (focusEnemy) {
        const distToFocus = Math.sqrt((focusEnemy.x - mbt.x)**2 + (focusEnemy.y - mbt.y)**2);
        
        // If enemy within 7 of a gun, move toward enemy until range 6
        let nearestGunDist = Infinity;
        for (const art of artilleryUnits) {
          const dist = Math.sqrt((art.x - focusEnemy.x)**2 + (art.y - focusEnemy.y)**2);
          if (dist < nearestGunDist) {
            nearestGunDist = dist;
          }
        }
        
        if (nearestGunDist < 7) {
          // Move toward enemy until range 6
          const dx = focusEnemy.x - mbt.x;
          const dy = focusEnemy.y - mbt.y;
          const dist = Math.sqrt(dx*dx + dy*dy);
          const dirX = dx / dist;
          const dirY = dy / dist;
          
          const targetX = focusEnemy.x - dirX * 6;
          const targetY = focusEnemy.y - dirY * 6;
          
          moveTarget = [targetX + 0.5, targetY + 0.5];
        } else if (distToFocus <= 11) {
          // Move toward focus
          moveTarget = [focusEnemy.x + 0.5, focusEnemy.y + 0.5];
        } else {
          // Stay in slot
          moveTarget = [hill.x + hill.w / 2 + 0.5, hill.y + hill.h / 2 + 0.5];
        }
      } else {
        // Stay in slot
        moveTarget = [hill.x + hill.w / 2 + 0.5, hill.y + hill.h / 2 + 0.5];
      }
      
      // Fire at focus if in range
      if (focusEnemy) {
        const dist = Math.sqrt((focusEnemy.x - mbt.x)**2 + (focusEnemy.y - mbt.y)**2);
        if (dist <= 6) {
          orders.push({id: mbt.id, fire: focusEnemy.id});
        }
      }
      
      // Move to target
      if (moveTarget) {
        orders.push({id: mbt.id, move: moveTarget});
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
