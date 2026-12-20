const controller = {
  pathfinder: null, lastPathTick: {}, hillZone: null, waypoint: {},
  hello(h) { this.pathfinder = null; this.lastPathTick = {}; this.hillZone = null; this.waypoint = {}; },
  draft(h) { return ["mbt", "mbt", "scout", "engineer"]; }, // cost 90
  tick(obs) {
    const orders = [];
    const { me, enemies, map, hill, side, tick } = obs;
    if (!this.hillZone) this.hillZone = { x: hill.x, y: hill.y, w: hill.w, h: hill.h };
    if (!this.pathfinder) this.pathfinder = new BFSPathfinder(obs.rules, map);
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
        moveTarget = [frontX + 0.5, this.hillZone.y + 0.5];
      } else if (unit.kind === "mbt") {
        const idx = me.units.filter(u => u.kind === "mbt").findIndex(u => u.id === unit.id);
        moveTarget = [frontX + 0.5, this.hillZone.y + (idx === 0 ? 1.5 : 2.5)];
      } else if (unit.kind === "aa") {
        moveTarget = [rearX + 0.5, this.hillZone.y + 1.5];
      } else if (unit.kind === "engineer") {
        const nextEntry = unit.minesLeft > 0 ? entries.find(([ex, ey]) => !obs.myMines.some(m => m.x === ex && m.y === ey)) : null;
        moveTarget = nextEntry ? [nextEntry[0] + 0.5, nextEntry[1] + 0.5] : [rearX + 0.5, this.hillZone.y + 3.5];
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
            const step = path[Math.min(3, path.length - 1)];
            orders.push({ id: unit.id, move: [step[0] + 0.5, step[1] + 0.5] });
          } else {
            orders.push({ id: unit.id, move: moveTarget });
          }
          this.lastPathTick[unit.id] = tick;
        }
      }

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
    const W = this.map.w, H = this.map.h;
    const dist = new Float64Array(W * H).fill(Infinity);
    const prev = new Int32Array(W * H).fill(-1);
    const done = new Uint8Array(W * H);
    const start = startY * W + startX, goal = endY * W + endX;
    dist[start] = 0;
    const open = [start];
    const dirs = [[0,-1],[0,1],[-1,0],[1,0]];
    while (open.length > 0) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (dist[open[i]] < dist[open[bi]]) bi = i;
      const cur = open.splice(bi, 1)[0];
      if (cur >= W * H) continue;
      if (cur === goal) break;
      done[cur] = 1;
      const cx = cur % W, cy = Math.floor(cur / W);
      for (const [dx, dy] of dirs) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        const ni = ny * W + nx;
        const nd = dist[cur] + (isAirUnit ? 1 : 1 / this.rules.terrainSpeed[this.map.terrain[ny][nx]]);
        if (nd < dist[ni]) { dist[ni] = nd; prev[ni] = cur; open.push(ni); }
      }
    }
    if (dist[goal] === Infinity) return null;
    const path = []; let cur = goal;
    while (cur !== -1) { path.unshift([cur % W, Math.floor(cur / W)]); cur = prev[cur]; }
    return path;
  }
}
