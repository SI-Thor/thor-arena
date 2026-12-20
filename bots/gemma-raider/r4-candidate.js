const controller = {
  pathfinder: null, lastPathTick: {}, hillZone: null, waypoint: {},
  hello(h) { this.pathfinder = null; this.lastPathTick = {}; this.hillZone = null; this.waypoint = {} },
  draft(h) { return ["mbt", "mbt", "aa", "engineer"]; },
  tick(obs) {
    const orders = [];
    const { me, enemies, map, hill, side, tick } = obs;
    if (!this.hillZone) this.hillZone = { x: hill.x, y: hill.y, w: hill.w, h: hill.h };
    if (!this.pathfinder) this.pathfinder = new BFSPathfinder(obs.rules, map);
    for (const unit of me.units) {
      if (unit.hp <= 0) continue;
      let moveTarget = null;
      const frontX = side === 0 ? this.hillZone.x + this.hillZone.w - 1 : this.hillZone.x;
      const rearX = side === 0 ? this.hillZone.x : this.hillZone.x + this.hillZone.w - 1;
      const outsideX = side === 0 ? this.hillZone.x + this.hillZone.w : this.hillZone.x - 1;
      const entries = [[this.hillZone.x, this.hillZone.y], [this.hillZone.x + 1, this.hillZone.y], [this.hillZone.x + 2, this.hillZone.y], [this.hillZone.x + 3, this.hillZone.y], [outsideX, this.hillZone.y + 1], [outsideX, this.hillZone.y + 2]];
      const inZone = this.isInHillZone(unit, this.hillZone);
      const zoneCapturers = me.units.filter(u => u.hp > 0 && !u.air && this.isInHillZone(u, this.hillZone));
      if (unit.kind === "scout") {
        moveTarget = [rearX + 0.5, this.hillZone.y + 2.5];
      } else if (unit.kind === "mbt") {
        const idx = me.units.filter(u => u.kind === "mbt").findIndex(u => u.id === unit.id);
        moveTarget = [rearX + 0.5, this.hillZone.y + (idx === 0 ? 0.5 : 3.5)];
      } else if (unit.kind === "aa") {
        moveTarget = zoneCapturers.length < 2 ? [rearX + 0.5, this.hillZone.y + 1.5] : [side === 0 ? this.hillZone.x - 1.5 : this.hillZone.x + this.hillZone.w + 0.5, this.hillZone.y + 1.5];
      } else if (unit.kind === "engineer") {
        const capDeficit = obs.hill.capture[1 - side] - obs.hill.capture[side];
        const nextEntry = (unit.minesLeft > 0 && capDeficit <= 500) ? entries.find(e => !obs.myMines.some(m => m.x === e[0] && m.y === e[1])) : null;
        moveTarget = nextEntry ? [nextEntry[0] + 0.5, nextEntry[1] + 0.5] : (capDeficit > 500 ? [frontX + 0.5, this.hillZone.y + 2.5] : [rearX + 0.5, this.hillZone.y + 2.5]);
      } else {
        moveTarget = [this.hillZone.x + this.hillZone.w / 2, this.hillZone.y + this.hillZone.h / 2];
      }
      const target = this.findFocusTarget(unit, enemies, obs);
      if (unit.hp / unit.maxHp < 0.3 && zoneCapturers.length > 0) {
        if (unit.kind === "scout") {
          moveTarget = [this.hillZone.x + this.hillZone.w / 2, this.hillZone.y + this.hillZone.h / 2];
        }
      }
      const targetToFire = this.findFocusTarget(unit, enemies, obs);
      if (targetToFire && this.canFireAt(unit, targetToFire, obs)) {
        if (unit.kind === "scout" && enemies.some(e => Math.hypot(unit.x - e.x, unit.y - e.y) < 1000)) {
          // Scout needs to find enemy, so move toward enemy
          moveTarget = [unit.x, unit.y];
        }
      }

      const targetFire = this.findFocusTarget(unit, enemies, obs);
      if (targetFire && this.canFireAt(unit, targetFire, obs)) {
        orders.push({ id: unit.id, fire: targetFire.id });
      }

      if (moveTarget) {
        this.waypoint[unit.id] = moveTarget;
        const pathRecheck = (tick - (this.lastPathTick[unit.id] ?? -100)) > 5;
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
      const kw = enemy.kind === "mbt" ? -300 : enemy.kind === "artillery" ? -350 : enemy.kind === "aa" ? -250 : enemy.kind === "support" ? -200 : enemy.kind === "engineer" ? -150 : enemy.kind === "scout" ? 500 : enemy.kind === "drone" ? 500 : 0;
      let score = enemy.hp + kw - (inZone ? 1000 : 0) - (1 - enemy.hp / enemy.maxHp) * 100;
      if (unit.kind === "aa") {
        if (enemy.air) score -= 2000;
        if (enemy.kind === "scout") score -= 800;
      }
      if (score < bestScore) { bestScore = score; target = enemy; }
    }
    return target;
  },
  isInHillZone(unit, hillZone) {
    const tx = Math.floor(unit.x), ty = Math.floor(unit.y);
    return tx >= hillZone.x && tx < hillZone.x + hillZone.w && ty >= hillZone.y && ty < hillZone.y + hillZone.h;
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
    let head = 0;
    const visited = new Set([`${startX},${startY}`]);
    const parent = new Map([[`${startX},${startY}`, null]]);
    const dirs = [[0,-1],[0,1],[-1,0],[1,0]];
    while (head < queue.length) {
      const [x, y] = queue[head++];
      if (x === endX && y === endY) {
        const path = []; let cur = x + "," + y;
        while (cur !== null) { path.unshift(cur.split(",").map(Number)); cur = parent.get(cur); }
        return path;
      }
      for (const [dx, dy] of dirs) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= this.map.w || ny < 0 || ny >= this.map.h) continue;
        if (!isAirUnit && this.rules.terrainSpeed[this.map.terrain[ny][nx]] <= 0) continue;
        if (!visited.has(`${nx},${ny}`)) {
          visited.add(`${nx},${ny}`);
          parent.set(`${nx},${ny}`, x + "," + y);
          queue.push([nx, ny]);
        }
      }
    }
    return null;
  }
}
