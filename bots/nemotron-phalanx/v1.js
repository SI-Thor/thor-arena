const controller = {
  hello() {
    this.myState = {};
  },

  draft(h) {
    return ["mbt", "mbt", "support", "engineer"];
  },

  tick(obs) {
    const { me, enemies, hill } = obs;
    const myUnits = me.units;
    const myState = this.myState;
    const myMines = obs.myMines;

    // Initialize per-unit state if not exists
    if (!myState.units) {
      myState.units = {};
      for (const unit of myUnits) {
        myState.units[unit.id] = {
          path: null,
          waypoint: null,
          targetEnemyId: null,
          lastPathTick: 0,
          retreatTarget: null
        };
      }
    }

    // Helper: get terrain passability
    const passable = (x, y) => {
      if (x < 0 || y < 0 || x >= obs.map.w || y >= obs.map.h) return false;
      const cls = obs.map.terrain[y][x];
      return obs.rules.terrainSpeed[cls] > 0;
    };

    // Helper: BFS pathfinding for ground units
    const bfsPath = (startX, startY, targetX, targetY) => {
      const visited = new Set();
      const queue = [[startX, startY, []]];
      const dirs = [[1,0],[-1,0],[0,1],[0,-1]];
      while (queue.length) {
        const [x, y, path] = queue.shift();
        if (x === targetX && y === targetY) return path;
        if (visited.has(`${x},${y}`)) continue;
        visited.add(`${x},${y}`);
        for (const [dx,dy] of dirs) {
          const nx = x + dx, ny = y + dy;
          if (passable(nx, ny)) {
            queue.push([nx, ny, [...path, [nx, ny]]]);
          }
        }
      }
      return [];
    };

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

    // Helper: move unit to target position
    const moveUnit = (unit, targetX, targetY) => {
      return { id: unit.id, move: [targetX, targetY] };
    };

    // Helper: hold unit
    const holdUnit = (unit) => {
      return { id: unit.id, hold: true };
    };

    // Helper: fire at enemy
    const fireAtEnemy = (unit, enemyId) => {
      return { id: unit.id, fire: enemyId };
    };

    // Helper: fire artillery at tile
    const fireArtillery = (unit, x, y) => {
      return { id: unit.id, fireAt: [x, y] };
    };

    // Helper: lay mine
    const layMine = (unit) => {
      return { id: unit.id, mine: true };
    };

    // Process each unit
    for (const unit of myUnits) {
      const state = myState.units[unit.id];
      const enemyVisible = obs.enemies;
      const unitPos = [unit.x, unit.y];
      const tileX = Math.floor(unit.x);
      const tileY = Math.floor(unit.y);

      // If unit is dead or invalid, skip
      if (!unit || !unit.hp) continue;

      // If unit is engineer and has mines left, consider laying mine near closest enemy
      if (unit.kind === "engineer" && unit.minesLeft > 0) {
        // Find closest enemy tile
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
          if (passable(cx, cy) && myMines.every(m => !(m.x === cx && m.y === cy))) {
            // Lay mine if tile is passable and not already mined
            myMines.push({x: cx, y: cy});
            return [layMine(unit)];
          }
        }
      }

      // If unit is support, heal the most damaged ally
      if (unit.kind === "support") {
        const allies = myUnits.filter(u => u.id !== unit.id && u.hp < u.maxHp);
        if (allies.length) {
          allies.sort((a,b) => a.hp - b.hp);
          const target = allies[0];
          const dx = target.x - unit.x;
          const dy = target.y - unit.y;
          const dist = Math.hypot(dx, dy);
          if (dist <= 1) {
            // Already adjacent, no need to move
            return [holdUnit(unit)];
          } else {
            // Move to be adjacent
            const moveX = target.x;
            const moveY = target.y;
            return [moveUnit(unit, moveX, moveY)];
          }
        }
      }

      // If unit is aa, prioritize air targets
      if (unit.kind === "aa") {
        const airEnemies = enemyVisible.filter(e => e.air);
        if (airEnemies.length) {
          const target = getTarget(unit, airEnemies);
          return [fireAtEnemy(unit, target.id)];
        }
      }

      // If unit is mbt or scout, find target to fire at
      const target = getTarget(unit, enemyVisible);
      if (target) {
        return [fireAtEnemy(unit, target.id)];
      }

      // Movement logic: advance as a group
      // Determine group center
      const groupX = myUnits.reduce((sum, u) => sum + u.x, 0) / myUnits.length;
      const groupY = myUnits.reduce((sum, u) => sum + u.y, 0) / myUnits.length;

      // Target hill position if not already there
      let targetX = groupX;
      let targetY = groupY;
      if (hill && hill.target === 1000) {
        // Check if any enemy ground unit is in hill zone
        const hillZone = hill;
        const enemyInHill = enemyVisible.some(e => {
          return e.x >= hillZone.x && e.x <= hillZone.x + hillZone.w &&
                 e.y >= hillZone.y && e.y <= hillZone.y + hillZone.h;
        });
        if (!enemyInHill) {
          // Move towards hill center
          targetX = hill.x + hill.w / 2;
          targetY = hill.y + hill.h / 2;
        }
      }

      // Ensure movement target is tile center
      const moveX = Math.floor(targetX) + 0.5;
      const moveY = Math.floor(targetY) + 0.5;

      // If already at target, hold
      const distToTarget = Math.hypot(unit.x - moveX, unit.y - moveY);
      if (distToTarget < 0.1) {
        return [holdUnit(unit)];
      }

      // If not at target, move towards it
      return [moveUnit(unit, moveX, moveY)];
    }

    // If no orders generated, return empty array
    return [];
  }
};
module.exports = controller;
