const controller = {
  hello() {
    this.myState = {};
  },

  draft(h) {
    return ["mbt", "aa", "support", "engineer"];
  },

  tick(obs) {
    const { me, enemies, hill } = obs;
    const myUnits = me.units;
    const myState = this.myState;
    const myMines = obs.myMines;

    // Initialize per-unit state
    if (!myState.units) {
      myState.units = {};
      for (const unit of myUnits) {
        myState.units[unit.id] = {
          path: null,
          waypoint: null,
          targetEnemyId: null,
          lastPathTick: 0,
          retreatTarget: null,
          lastRetreatTick: 0
        };
      }
    }

    // Helper: terrain passability
    const passable = (x, y) => {
      if (x < 0 || y < 0 || x >= obs.map.w || y >= obs.map.h) return false;
      const cls = obs.map.terrain[y][x];
      return obs.rules.terrainSpeed[cls] > 0;
    };

    // Helper: BFS pathfinding to tile centre
    const bfsPath = (sx, sy, tx, ty) => {
      const visited = new Set();
      const queue = [[sx, sy, []]];
      const dirs = [[1,0],[-1,0],[0,1],[0,-1]];
      while (queue.length) {
        const [x, y, path] = queue.shift();
        if (x === tx && y === ty) return path;
        if (visited.has(`${x},${y}`)) continue;
        visited.add(`${x},${y}`);
        for (const [dx, dy] of dirs) {
          const nx = x + dx, ny = y + dy;
          if (passable(nx, ny)) {
            queue.push([nx, ny, [...path, [nx, ny]]]);
          }
        }
      }
      return [];
    };

    // Helper: get tile centre
    const tileCenter = (x, y) => [Math.floor(x) + 0.5, Math.floor(y) + 0.5];

    // Helper: find nearest enemy in range
    const findNearestEnemy = (unit, enemyList) => {
      let closest = null;
      let minDist = Infinity;
      for (const e of enemyList) {
        const dx = e.x - unit.x;
        const dy = e.y - unit.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= unit.sight && dist < minDist) {
          minDist = dist;
          closest = e;
        }
      }
      return closest;
    };

    // Helper: focus fire on lowest HP enemy
    const getTarget = (unit, enemyList) => {
      if (!enemyList.length) return null;
      enemyList.sort((a,b) => a.hp - b.hp);
      return enemyList[0];
    };

    // Helper: move unit to target
    const moveUnit = (unit, x, y) => ({ id: unit.id, move: [x, y] });

    // Helper: hold unit
    const holdUnit = (unit) => ({ id: unit.id, hold: true });

    // Helper: fire at enemy id
    const fireAtEnemy = (unit, enemyId) => ({ id: unit.id, fire: enemyId });

    // Helper: fire artillery at tile
    const fireArtillery = (unit, x, y) => ({ id: unit.id, fireAt: [x, y] });

    // Helper: lay mine
    const layMine = (unit) => ({ id: unit.id, mine: true });

    // Process each unit
    const orders = [];
    for (const unit of myUnits) {
      const state = myState.units[unit.id];
      const enemyVisible = obs.enemies;
      const unitPos = [unit.x, unit.y];
      const tileX = Math.floor(unit.x);
      const tileY = Math.floor(unit.y);

      // Skip dead units
      if (!unit || !unit.hp) continue;

      // Engineer: lay mine near closest enemy if safe
      if (unit.kind === "engineer" && unit.minesLeft > 0) {
        let closestEnemyTile = null;
        let minDist = Infinity;
        for (const e of enemyVisible) {
          const dx = e.x - tileX;
          const dy = e.y - tileY;
          const dist = Math.hypot(dx, dy);
          if (dist < minDist) {
            minDist = dist;
            closestEnemyTile = [Math.floor(e.x), Math.floor(e.y)];
          }
        }
        if (closestEnemyTile) {
          const [cx, cy] = closestEnemyTile;
          if (passable(cx, cy) && !myMines.some(m => m.x === cx && m.y === cy)) {
            myMines.push({x: cx, y: cy});
            orders.push(layMine(unit));
            continue;
          }
        }
      }

      // Support: heal most damaged adjacent ally
      if (unit.kind === "support") {
        const allies = myUnits.filter(u => u.id !== unit.id && u.hp < u.maxHp);
        if (allies.length) {
          allies.sort((a,b) => a.hp - b.hp);
          const target = allies[0];
          const dx = target.x - unit.x;
          const dy = target.y - unit.y;
          const dist = Math.hypot(dx, dy);
          if (dist <= 1) {
            orders.push(holdUnit(unit));
          } else {
            const [mx, my] = tileCenter(target.x, target.y);
            orders.push(moveUnit(unit, mx, my));
          }
          continue;
        }
      }

      // AA: prioritize air targets
      if (unit.kind === "aa") {
        const airEnemies = enemyVisible.filter(e => e.air);
        if (airEnemies.length) {
          const target = getTarget(unit, airEnemies);
          orders.push(fireAtEnemy(unit, target.id));
          continue;
        }
      }

      // All units: find nearest enemy to focus fire
      const target = getTarget(unit, enemyVisible);
      if (target) {
        orders.push(fireAtEnemy(unit, target.id));
        continue;
      }

      // Movement: advance as a group toward hill if uncontested
      const groupX = myUnits.reduce((s, u) => s + u.x, 0) / myUnits.length;
      const groupY = myUnits.reduce((s, u) => s + u.y, 0) / myUnits.length;

      let moveX = groupX;
      let moveY = groupY;

      // If hill is active and uncontested, move to hill centre
      if (hill && hill.target === 1000) {
        const enemyInHill = enemyVisible.some(e => {
          return e.x >= hill.x && e.x <= hill.x + hill.w &&
                 e.y >= hill.y && e.y <= hill.y + hill.h;
        });
        if (!enemyInHill) {
          moveX = hill.x + hill.w / 2;
          moveY = hill.y + hill.h / 2;
        }
      }

      // Convert to tile centre
      const [mx, my] = tileCenter(moveX, moveY);

      // Check if already at target
      const distToTarget = Math.hypot(unit.x - mx, unit.y - my);
      if (distToTarget < 0.1) {
        orders.push(holdUnit(unit));
        continue;
      }

      // BFS path to target tile centre
      const path = bfsPath(tileX, tileY, Math.floor(mx), Math.floor(my));
      if (path.length) {
        const nextStep = path[0];
        const [nx, ny] = tileCenter(nextStep[0], nextStep[1]);
        orders.push(moveUnit(unit, nx, ny));
      } else {
        // No path, hold
        orders.push(holdUnit(unit));
      }
    }

    // If no orders, return empty
    return orders;
  }
};
module.exports = controller;
