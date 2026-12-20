const controller = {
  pathfinder: null, lastPathTick: {}, hillZone: null, waypoint: {},
  hello(h) { this.pathfinder = null; this.lastPathTick = {}; this.hillZone = null; this.waypoint = {}; },
  draft(h) { return ["mbt", "mbt", "scout", "engineer"]; }, // cost 90
  tick(obs) {
    const orders = [];
    const { me, enemies, map, hill, side, tick } = obs;
    if (tick % 20 === 0) {
      // Debug print for pathfinding checks
      // console.log(`Tick ${tick}: Pathfinding check for unit ${me.units.find(u => u.id === 1)?.id}`);
    }

    for (const unit of me.units) {
      if (unit.hp <= 0) continue;
      const slotOffsets = [[0.5,0.5],[3.5,0.5],[0.5,3.5],[3.5,3.5],[1.5,1.5],[2.5,2.5]];
      const unitIndex = me.units.findIndex(u => u.id === unit.id);
      const off = slotOffsets[unitIndex % slotOffsets.length];
      let moveTarget = null;

      // Side-aware zone geometry. frontX = zone column facing the enemy.
      const frontX = side === 0 ? this.hillZone.x + this.hillZone.w - 1 : this.hillZone.x;
      const rearX = side === 0 ? this.hillZone.x : this.hillZone.x + this.hillZone.w - 1;
      const outsideX = side === 0 ? this.hillZone.x + this.hillZone.w : this.hillZone.x - 1;
      const entries = [[frontX, this.hillZone.y + 1], [frontX, this.hillZone.y + 2], [outsideX, this.hillZone.y + 1], [outsideX, this.hillZone.y + 2]];
      const inZone = this.isInHillZone(unit, this.hillZone);
      // Count friendly ground capturers currently in the zone (last-capturer guard).
      const zoneCapturers = me.units.filter(u => u.hp > 0 && !u.air && this.isInHillZone(u, this.hillZone));
      const isContested = zoneCapturers.length > 0 && enemies.some(e => Math.hypot(unit.x - e.x, unit.y - e.y) < 1.5);
      const isLastCapturer = inZone && zoneCapturers.length === 1;

      // Movement goal by kind: scouts rush the front slots (they arrive
      // ~50 ticks before MBTs and bank early capture), the MBT anchors the
      // front-centre, aa fires from the rear column (range 7 reaches across
      // the zone), engineer cycles the enemy entry tiles laying mines.
      if (unit.kind === "scout") {
        moveTarget = [frontX + 0.5, this.hillZone.y + 1.5];
      } else if (unit.kind === "mbt") {
        const idx = me.units.filter(u => u.kind === "mbt").findIndex(u => u.id === unit.id);
        moveTarget = [frontX + 0.5, this.hillZone.y + (idx === 0 ? 0.5 : 3.5)];
      } else if (unit.kind === "aa") {
        moveTarget = [rearX + 0.5, this.hillZone.y + 1.5];
      } else if (unit.kind === "engineer") {
        const nextEntry = unit.minesLeft > 0 ? entries.find(([ex, ey]) => !obs.myMines.some(m => m.x === ex && m.y === ey)) : null;
        moveTarget = nextEntry ? [nextEntry[0] + 0.5, nextEntry[1] + 0.5] : [rearX + 0.5, this.hillZone.y + 2.5];
      } else {
        moveTarget = [this.hillZone.x + this.hillZone.w / 2, this.hillZone.y + this.hillZone.h / 2];
      }

      const target = this.findFocusTarget(unit, enemies, obs);

      if (moveTarget) {
        this.waypoint[unit.id] = moveTarget;
        const pathRecheck = (tick - (this.lastPathTick[unit.id] ?? -100)) > 8;
        if (pathRecheck) {
          const path = this.pathfinder.findPath(Math.floor(unit.x), Math.floor(unit.y), Math.floor(moveTarget[0]), Math.floor(moveTarget[1]), unit.air);
          if (path && path.length > 1) {
            const step = path[Math.min(4, path.length - 1)];
            orders.push({ id: unit.id, move: [step[0] + 0.5, step[1] + 0.5] });
          } else {
            orders.push({ id: unit.id, move: moveTarget });
          }
          this.lastPathTick[unit.id] = tick;
        }
      }

      const targetReached = target && Math.hypot(unit.x - target.x, unit.y - target.y) <= 1.5;
      if (targetReached) {
        if (unit.kind === "scout") {
            // Scout reached the enemy base, stop moving.
            moveTarget = [target.x + 0.5, target.y + 0.5];
        }
      }

      const target = this.findFocusTarget(unit, enemies, obs);

      if (target && this.canFireAt(unit, target, obs)) {
        if (unit.kind === "artillery") orders.push({ id: unit.id, fireAt: [target.x + 0.5, target.y + 0.5] });
        else orders.push({ id: unit.id, fire: target.id });
      }

      if (unit.kind === "engineer" && unit.minesLeft > 0) {
        const onEntry = entries.some(([ex, ey]) => Math.floor(unit.x) === ex && Math.floor(unit.y) === ey && !obs.myMines.some(m => m.x === ex && m.y === ey));
        if (onEntry) orders.push({ id: unit.id, mine: true });
      }
    }
    return orders;
  },
  findFocusTarget(unit, enemies, obs) {
    let target = null;
    let bestScore = Infinity;
    for (const enemy of enemies) {
      if (!this.inRange(unit, enemy, obs)) continue;
      const inZone = this.isInHillZone(enemy, obs.hill);
      const score = enemy.hp - (inZone ? 1000 : 0);
      if (score < bestScore) { bestScore = score; target = enemy; }
    }
    return target;
  },
  isInHillZone(unit, hillZone) {
    const tx = Math.floor(unit.x), ty = Math.floor(unit.y);
    return tx >= hillZone.x && tx < hillZone.x + hillZone.w && ty >= hillZone.y && ty < hillZone.h;
  },
  inRange(unit, target, obs) {
    const r = obs.rules.kinds[unit.kind]?.range;
    return Math.hypot(unit.x - target.x, unit.y - target.y) <= r;
  },
  canFireAt(unit, target, obs) {
    const k = obs.rules.kinds[unit.kind];
    if (!k) return false;
    const d = Math.hypot(unit.x - target.x, unit.y - target.y);
    return d <= k.range && d >= k.minRange;
  }
};
class BFSPathfinder {
  constructor(rules, map) { this.rules = rules; this.map = map; }
  findPath(startX, startY, endX, endY, isAirUnit = false) {
    if (startX === endX && startY === endY) return [];
    const queue = [[startX, startY]];
    const visited = new Set([startX + "," + startY]);
    const parent = new Map([[startX + "," + startY, null]]);
    const dirs = [[0,-1],[0,1],[-1,0],[1,0]];
    while (queue.length > 0) {
      const [x, y] = queue.shift();
      if (x === endX && y === endY) {
        const path = []; let cur = x + "," + y;
        while (cur !== null) { path.unshift(cur.split(",").map(Number)); cur = parent.get(cur); }
        return path;
      }
      for (const [dx, dy] of dirs) {
        const nx = x + dx, ny = y + dy, key = nx + "," + ny;
        if (nx < 0 || nx >= this.map.w || ny < 0 || ny >= this.map.h) continue;
        if (!isAirUnit && this.rules.terrainSpeed[this.map.terrain[ny][nx]] <= 0) continue;
        if (visited.has(key)) continue;
        visited.add(key);
        queue.push([nx, ny]);
      }
    }
    return null;
  }
}
