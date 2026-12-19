const controller = {
  state: null,

  hello(h) {
    this.state = {
      lastEnemyPositions: new Map(),
      artilleryTarget: null,
      scoutPosition: null,
      mbtPosition: null,
      lastHillCapture: 0,
      pathCache: new Map()
    };
  },

  draft(h) {
    return ["artillery", "artillery", "scout", "mbt"];
  },

  tick(obs) {
    const { me, enemies, map, hill, rules } = obs;
    const orders = [];
    const state = this.state;

    // Reset path cache each tick
    state.pathCache.clear();

    // Update last enemy positions
    for (const enemy of enemies) {
      state.lastEnemyPositions.set(enemy.id, { x: enemy.x, y: enemy.y });
    }

    // Find visible enemies
    const visibleEnemies = enemies.filter(e => e.sight > 0);
    const visibleEnemyPositions = visibleEnemies.map(e => ({ x: e.x, y: e.y }));

    // Find closest visible enemy
    let closestEnemy = null;
    let minDist = Infinity;
    for (const enemy of visibleEnemies) {
      const dist = Math.sqrt((enemy.x - hill.x) ** 2 + (enemy.y - hill.y) ** 2);
      if (dist < minDist) {
        minDist = dist;
        closestEnemy = enemy;
      }
    }

    // Find artillery units
    const artilleryUnits = me.units.filter(u => u.kind === "artillery");
    // Find scout unit
    const scoutUnit = me.units.find(u => u.kind === "scout");
    // Find mbt unit
    const mbtUnit = me.units.find(u => u.kind === "mbt");

    // Scout logic
    if (scoutUnit) {
      let targetX = hill.x;
      let targetY = hill.y;
      
      // If we have a last known position, use it
      const lastPos = state.lastEnemyPositions.get(closestEnemy?.id);
      if (lastPos) {
        targetX = lastPos.x;
        targetY = lastPos.y;
      }

      // Scout should move to hill area and hold
      const distToHill = Math.sqrt((scoutUnit.x - hill.x) ** 2 + (scoutUnit.y - hill.y) ** 2);
      if (distToHill > 10) {
        // Move toward hill
        const dx = hill.x - scoutUnit.x;
        const dy = hill.y - scoutUnit.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 0) {
          const moveX = scoutUnit.x + (dx / dist) * 2;
          const moveY = scoutUnit.y + (dy / dist) * 2;
          orders.push({ id: scoutUnit.id, move: [moveX, moveY] });
        }
      } else {
        // Hold position
        orders.push({ id: scoutUnit.id, hold: true });
      }
    }

    // Artillery logic
    for (const art of artilleryUnits) {
      if (visibleEnemies.length > 0) {
        // Fire at visible enemies
        if (closestEnemy) {
          const dist = Math.sqrt((art.x - closestEnemy.x) ** 2 + (art.y - closestEnemy.y) ** 2);
          if (dist > 4 && dist < 11) {
            // Within range, fire directly
            orders.push({ id: art.id, fire: closestEnemy.id });
          } else if (dist >= 11) {
            // Too far, indirect fire
            orders.push({ id: art.id, fireAt: [closestEnemy.x, closestEnemy.y] });
          } else {
            // Too close, move back
            const dx = art.x - closestEnemy.x;
            const dy = art.y - closestEnemy.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist > 0) {
              const moveX = art.x + (dx / dist) * 2;
              const moveY = art.y + (dy / dist) * 2;
              orders.push({ id: art.id, move: [moveX, moveY] });
            }
          }
        }
      } else {
        // No visible enemies, fire at last known position
        if (state.lastEnemyPositions.size > 0) {
          const lastPos = Array.from(state.lastEnemyPositions.values())[0];
          orders.push({ id: art.id, fireAt: [lastPos.x, lastPos.y] });
        }
      }
    }

    // MBT logic
    if (mbtUnit) {
      if (visibleEnemies.length > 0) {
        // Focus fire on closest enemy
        if (closestEnemy) {
          const dist = Math.sqrt((mbtUnit.x - closestEnemy.x) ** 2 + (mbtUnit.y - closestEnemy.y) ** 2);
          if (dist <= 6) {
            // Within range, fire
            orders.push({ id: mbtUnit.id, fire: closestEnemy.id });
          } else {
            // Move toward enemy
            const dx = closestEnemy.x - mbtUnit.x;
            const dy = closestEnemy.y - mbtUnit.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist > 0) {
              const moveX = mbtUnit.x + (dx / dist) * 2;
              const moveY = mbtUnit.y + (dy / dist) * 2;
              orders.push({ id: mbtUnit.id, move: [moveX, moveY] });
            }
          }
        }
      } else {
        // No visible enemies, move toward hill
        const dx = hill.x - mbtUnit.x;
        const dy = hill.y - mbtUnit.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 0) {
          const moveX = mbtUnit.x + (dx / dist) * 2;
          const moveY = mbtUnit.y + (dy / dist) * 2;
          orders.push({ id: mbtUnit.id, move: [moveX, moveY] });
        }
      }
    }

    // Capture hill logic
    if (visibleEnemies.length === 0 && 
        hill.capture[obs.side] < 1000 &&
        (obs.tick - state.lastHillCapture) > 100) {
      // Hill is uncontested, attempt capture
      if (scoutUnit && mbtUnit) {
        const dx = hill.x - scoutUnit.x;
        const dy = hill.y - scoutUnit.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 2) {
          const moveX = scoutUnit.x + (dx / dist) * 2;
          const moveY = scoutUnit.y + (dy / dist) * 2;
          orders.push({ id: scoutUnit.id, move: [moveX, moveY] });
        }
        
        const dx2 = hill.x - mbtUnit.x;
        const dy2 = hill.y - mbtUnit.y;
        const dist2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);
        if (dist2 > 2) {
          const moveX = mbtUnit.x + (dx2 / dist2) * 2;
          const moveY = mbtUnit.y + (dy2 / dist2) * 2;
          orders.push({ id: mbtUnit.id, move: [moveX, moveY] });
        }
      }
    }

    return orders;
  }
};
