const controller = {
  pathfinder: null,
  lastPathTick: {},
  waypoint: {},

  hello(h) {
    this.pathfinder = null;
    this.lastPathTick = {};
    this.waypoint = {};
    this.scoutLatch = false;
    this.clusterLatch = false;
    this.clusterCount = 0;
    this.bastionLatch = false;
    this.bastionCount = 0;
    this.southLatch = false;
  },

  draft(h) {
    return ["mbt", "mbt", "scout", "aa"];
  },

  tick(obs) {
    const orders = [];
    const me = obs.me, enemies = obs.enemies, map = obs.map;
    const hill = obs.hill, side = obs.side, tick = obs.tick;
    if (!this.pathfinder) this.pathfinder = new BFSPathfinder(obs.rules, map);

    const frontX = side === 0 ? hill.x + hill.w - 1 : hill.x;
    const rearX = side === 0 ? hill.x : hill.x + hill.w - 1;
    const midX = side === 0 ? hill.x + 1 : hill.x + hill.w - 2;
    const ownDx = side === 0 ? -1 : 1;
    const behind = hill.capture[side] < hill.capture[1 - side] - 80;

    const zoneTiles = [];
    for (let ty = hill.y; ty < hill.y + hill.h; ty++)
      for (let tx = hill.x; tx < hill.x + hill.w; tx++)
        zoneTiles.push([tx + 0.5, ty + 0.5]);

    let friendlyInZoneCount = 0;
    let mbtNearZone = false;
    for (const u of me.units) {
      if (this.isInHillZone(u, hill)) friendlyInZoneCount++;
      if (u.kind === "mbt" && Math.hypot(u.x - (hill.x + hill.w / 2), u.y - (hill.y + hill.h / 2)) <= 8.5) mbtNearZone = true;
    }
    const friendlyAliveCount = me.units.length;
    for (const e of enemies) if (e.kind === "scout") this.scoutLatch = true;
    const enemyScoutVisible = !!this.scoutLatch;
    let foeMbtY1 = null, foeMbtY2 = null;
    for (const e of enemies) {
      if (e.kind === "mbt" && Math.hypot(e.x - (hill.x + hill.w / 2), e.y - (hill.y + hill.h / 2)) <= 7) { if (foeMbtY1 === null) foeMbtY1 = e.y; else if (foeMbtY2 === null) foeMbtY2 = e.y; }
    }
    if (foeMbtY1 !== null && foeMbtY2 !== null && Math.abs(foeMbtY1 - foeMbtY2) < 2.2 && !this.scoutLatch) this.clusterCount = (this.clusterCount || 0) + 1; else this.clusterCount = 0;
    if (this.clusterCount >= 30) this.clusterLatch = true;
    const clusterLatch = !!this.clusterLatch;
    let bY1 = null, bY2 = null;
    for (const e of enemies) {
      if (e.kind === "mbt") { const dc = Math.hypot(e.x - (hill.x + hill.w / 2), e.y - (hill.y + hill.h / 2)); if (dc <= 10.5) { if (bY1 === null) bY1 = e.y; else if (bY2 === null) bY2 = e.y; } }
    }
    const bastionPending = bY1 !== null && bY2 !== null && Math.abs(bY1 - bY2) < 2.2 && (bY1 + bY2) / 2 <= 13.2 && !this.scoutLatch;
    if (bastionPending) this.bastionLatch = true;
    const bastionLatch = !!this.bastionLatch;
    let engineerVisible = false;
    for (const e of enemies) if (e.kind === "engineer") engineerVisible = true;
    for (const e of enemies) if (e.kind === "mbt" && e.y > 14.2) this.southLatch = true;
    const southLatch = !!this.southLatch;
    let scoutUnit = null;
    for (const u of me.units) if (u.kind === "scout") scoutUnit = u;
    const scoutNearZone = scoutUnit && Math.hypot(scoutUnit.x - (hill.x + hill.w / 2), scoutUnit.y - (hill.y + hill.h / 2)) < 7;
    const scoutHpFrac = scoutUnit ? scoutUnit.hp / scoutUnit.maxHp : 0;
    let foeMbtHp = 0, ownMbtHp = 0;
    for (const e of enemies) if (e.kind === "mbt") foeMbtHp += e.hp;
    for (const u of me.units) if (u.kind === "mbt") ownMbtHp += u.hp;
    const brawlLost = foeMbtHp > ownMbtHp + 40;
    let isBridge = false;
    for (let ty = 0; ty < map.h && !isBridge; ty++)
      for (let tx = 16; tx <= 23; tx++) if (map.terrain[ty][tx] === 3) { isBridge = true; break; }
    let artilleryVisible = false;
    for (const e of enemies) if (e.kind === "artillery") artilleryVisible = true;

    let enemiesInZoneCount = 0;
    let squadFocus = null;
    for (const e of enemies) {
      if (this.isInHillZone(e, hill)) {
        enemiesInZoneCount++;
        if (!squadFocus || e.hp < squadFocus.hp) squadFocus = e;
      }
    }
    if (!isBridge) {
      let finisher = null;
      for (const e of enemies) if (e.hp / e.maxHp < 0.35 && (!finisher || e.hp < finisher.hp)) finisher = e;
      if (finisher) squadFocus = finisher;
    }
    if (!squadFocus) {
      for (const e of enemies) {
        let near = false;
        for (const u of me.units) if (Math.hypot(u.x - e.x, u.y - e.y) <= 10) near = true;
        if (near && (!squadFocus || e.hp < squadFocus.hp)) squadFocus = e;
      }
    }
    if (!squadFocus) {
      for (const e of enemies) if (!squadFocus || e.hp < squadFocus.hp) squadFocus = e;
    }

    for (const unit of me.units) {
      if (unit.stun > 0) continue;
      const inZone = this.isInHillZone(unit, hill);
      const hpFrac = unit.hp / unit.maxHp;
      const soleCapturer = inZone && friendlyInZoneCount === 1;

      let slot;
      if (unit.kind === "mbt") {
        let mi = 0, seen = 0;
        for (const u of me.units) if (u.kind === "mbt") { if (u.id === unit.id) mi = seen; seen++; }
        slot = [frontX, hill.y + 1 + mi];
      } else if (unit.kind === "aa") slot = [rearX, hill.y + 1];
      else if (unit.kind === "scout") slot = [midX, hill.y + 3];
      else slot = [frontX, hill.y + 1];
      const slotCentre = [slot[0] + 0.5, slot[1] + 0.5];
      let artSlotCentre = slotCentre;
      if (unit.kind === "mbt") {
        let ami = 0, aseen = 0;
        for (const u of me.units) if (u.kind === "mbt") { if (u.id === unit.id) ami = aseen; aseen++; }
        artSlotCentre = [frontX + 0.5, hill.y + (ami === 0 ? 0.5 : 3.5)];
      }

      let target = null;
      if (squadFocus && this.canFireAt(unit, squadFocus, obs)) target = squadFocus;
      else {
        for (const e of enemies)
          if (this.inRange(unit, e, obs) && (!target || e.hp < target.hp)) target = e;
      }

      let nearestEnemy = null, nearestEnemyDist = Infinity, enemiesNear = 0;
      for (const e of enemies) {
        const d = Math.hypot(e.x - unit.x, e.y - unit.y);
        if (d < nearestEnemyDist) { nearestEnemyDist = d; nearestEnemy = e; }
        if (d <= 6) enemiesNear++;
      }
      let nearestMbt = null, nearestMbtDist = Infinity;
      let nearestFriendly = null, nearestFriendlyDist = Infinity;
      for (const u of me.units) {
        if (u.id === unit.id) continue;
        const d = Math.hypot(u.x - unit.x, u.y - unit.y);
        if (d < nearestFriendlyDist) { nearestFriendlyDist = d; nearestFriendly = u; }
        if (u.kind === "mbt" && d < nearestMbtDist) { nearestMbtDist = d; nearestMbt = u; }
      }

      const rearPoint = [rearX + 0.5,
        Math.max(hill.y + 0.5, Math.min(unit.y, hill.y + hill.h - 0.5))];
      const homePoint = [side === 0 ? 1.5 : map.w - 1.5, unit.y < map.h / 2 ? 2.5 : map.h - 2.5];
      const shadowPoint = [rearX + 0.5 + ownDx * 7.5, hill.y + 2.5];
      const altHomePoint = [side === 0 ? 1.5 : map.w - 1.5, unit.y < map.h / 2 ? map.h - 2.5 : 2.5];
      const fleeHome = Math.hypot(unit.x - homePoint[0], unit.y - homePoint[1]) < 2.5 ? altHomePoint : homePoint;

      let moveTarget = slotCentre;
      let done = false;
      // === DECISION BLOCK START ===
      if (!done && unit.kind === "mbt" && hpFrac < 0.15 && !soleCapturer) {
        if (inZone) { moveTarget = rearPoint; } else if (nearestFriendly && nearestFriendlyDist > 0.01) { const dx = nearestFriendly.x - unit.x, dy = nearestFriendly.y - unit.y, d = Math.hypot(dx, dy); moveTarget = [unit.x + dx * 3 / d, unit.y + dy * 3 / d]; }
      } else if (!done && (unit.kind === "scout" || unit.kind === "aa") && hpFrac < 0.25 && !soleCapturer && friendlyInZoneCount > 0) {
        if (inZone) { moveTarget = rearPoint; } else if (nearestMbt && nearestMbtDist > 0.01) { const dx = nearestMbt.x - unit.x, dy = nearestMbt.y - unit.y, d = Math.hypot(dx, dy); moveTarget = [unit.x + dx * 3 / d, unit.y + dy * 3 / d]; }
      } else if (!done && unit.kind === "scout") {
        const bastionBranch = bastionLatch && !isBridge && enemiesInZoneCount > 0 && (hpFrac < 0.45 || brawlLost);
        const clusterBranch = clusterLatch && !isBridge && enemiesInZoneCount > 0 && hpFrac < 0.45;
        if (bastionBranch) { moveTarget = (hpFrac < 0.25 || brawlLost) ? fleeHome : rearPoint; } else if (clusterBranch) { moveTarget = (hpFrac < 0.25 || brawlLost) ? fleeHome : rearPoint; }
        const scoutTrig = isBridge ? ((enemiesInZoneCount > 0 && hpFrac < 0.6) || (inZone && nearestEnemy && nearestEnemyDist < 7.5 && friendlyInZoneCount < 2 && tick >= 85)) : ((clusterLatch || bastionLatch) ? false : ((enemiesInZoneCount > 0 && hpFrac < 0.85) || (inZone && nearestEnemy && nearestEnemyDist < 7.5 && (friendlyInZoneCount < 2 || enemyScoutVisible) && (enemyScoutVisible || southLatch || tick >= 120))));
        if (!done && scoutTrig) {
          if (isBridge && unit.y >= hill.y - 0.5 && unit.y < hill.y + hill.h + 0.5 && unit.x >= hill.x - 3 && unit.x < hill.x + hill.w + 3) { const ex = Math.max(hill.x + 0.5, Math.min(unit.x, hill.x + hill.w - 0.5)), ey = unit.y < hill.y + 2 ? hill.y - 1.5 : hill.y + hill.h + 0.5; if (Math.hypot(unit.x - ex, unit.y - ey) < 0.8) { moveTarget = homePoint; } else { moveTarget = [ex, ey]; } } else { moveTarget = fleeHome; }
        }
      } else if (!done && unit.kind === "mbt" && bastionLatch && friendlyAliveCount <= 2 && hpFrac < 0.55 && brawlLost && (enemiesInZoneCount > 0 || (nearestEnemy && nearestEnemyDist < 8))) { moveTarget = homePoint; }
      else if (!done && unit.kind === "mbt" && friendlyAliveCount === 1 && hpFrac < (bastionLatch ? (brawlLost ? 0.55 : 0.2) : (clusterLatch ? (brawlLost ? 0.45 : 0.2) : 0.7)) && (enemiesInZoneCount > 0 || (nearestEnemy && nearestEnemyDist < 8)) && (!squadFocus || squadFocus.hp > 45 || hpFrac < 0.3)) { moveTarget = homePoint; }
      else if (!done && unit.kind === "aa" && bastionLatch && friendlyAliveCount <= 2 && hpFrac < 0.45 && brawlLost && (enemiesInZoneCount > 0 || (nearestEnemy && nearestEnemyDist < 8))) { moveTarget = fleeHome; }
      else if (!done && unit.kind === "aa" && friendlyAliveCount === 1 && hpFrac < (bastionLatch ? 0.3 : (clusterLatch ? (brawlLost ? 0.45 : 0.3) : 0.65)) && (enemiesInZoneCount > 0 || (nearestEnemy && nearestEnemyDist < 8))) { moveTarget = fleeHome; }
      else if (!done && unit.kind === "scout" && !inZone) {
        const latchRejoin = (clusterLatch || bastionLatch) && hpFrac > 0.45 && friendlyInZoneCount >= 1 && !brawlLost;
        const capEntry = enemiesInZoneCount === 0 && (!nearestEnemy || nearestEnemyDist > (clusterLatch ? 5.5 : 8));
        const join = friendlyInZoneCount >= 1 && hpFrac > 0.95 && nearestEnemy && nearestEnemyDist > 4.5 && (!enemyScoutVisible || artilleryVisible);
        const cleanup = tick > 280 && friendlyInZoneCount >= 2 && enemiesInZoneCount <= 1 && hpFrac > 0.5;
        if (latchRejoin) { moveTarget = rearPoint; } else if (capEntry) { moveTarget = slotCentre; } else if (join) { moveTarget = slotCentre; } else if (cleanup) { moveTarget = slotCentre; } else if (friendlyAliveCount <= 2) { moveTarget = fleeHome; } else { moveTarget = shadowPoint; }
      } else if (!done && unit.kind === "aa" && scoutUnit && scoutNearZone && scoutHpFrac < 0.9) { const ey = Math.max(hill.y + 0.5, Math.min(unit.y, hill.y + hill.h - 0.5)); moveTarget = [hill.x + hill.w - 0.5, ey]; }
      else if (!done && unit.kind === "aa" && !inZone && !isBridge && !artilleryVisible && target && this.canFireAt(unit, target, obs) && Math.hypot(unit.x - target.x, unit.y - target.y) <= 6.5 && (friendlyInZoneCount >= 1 || mbtNearZone) && (!nearestEnemy || nearestEnemyDist > 5.5)) { moveTarget = [unit.x, unit.y]; }
      else if (!done && inZone) {
        const effSlot = artilleryVisible ? artSlotCentre : slotCentre;
        const dEff = Math.hypot(unit.x - effSlot[0], unit.y - effSlot[1]);
        if (unit.kind === "mbt") {
          if (isBridge) {
            if (target && this.canFireAt(unit, target, obs)) { moveTarget = [unit.x, unit.y]; } else if (enemiesInZoneCount > 0 && target) { const tx = Math.max(hill.x + 0.5, Math.min(target.x, hill.x + hill.w - 0.5)), ty = Math.max(hill.y + 0.5, Math.min(target.y, hill.y + hill.h - 0.5)); moveTarget = [tx, ty]; } else { moveTarget = slotCentre; }
          } else {
            if (dEff >= 3.0) { moveTarget = effSlot; } else if (target && this.canFireAt(unit, target, obs)) { moveTarget = [unit.x, unit.y]; } else if (enemiesInZoneCount > 0 && target) { const tx = Math.max(hill.x + 0.5, Math.min(target.x, hill.x + hill.w - 0.5)), ty = Math.max(hill.y + 0.5, Math.min(target.y, hill.y + hill.h - 0.5)); moveTarget = [tx, ty]; } else { moveTarget = effSlot; }
          }
        } else if (unit.kind === "aa") {
          if (target && Math.hypot(unit.x - target.x, unit.y - target.y) < 4.5) { const tx = Math.max(hill.x + 0.5, Math.min(target.x, hill.x + hill.w - 0.5)), ty = Math.max(hill.y + 0.5, Math.min(target.y, hill.y + hill.h - 0.5)); moveTarget = [tx, ty]; } else if (target && this.canFireAt(unit, target, obs)) { moveTarget = [unit.x, unit.y]; } else { moveTarget = slotCentre; }
        } else if (unit.kind === "scout" && (clusterLatch || bastionLatch) && !isBridge) { moveTarget = rearPoint; }
        else if (unit.kind === "scout") {
          let best = null, bestD = -1;
          if (nearestEnemy && nearestEnemyDist < 4.2) {
            for (const t of zoneTiles) { const d = Math.hypot(t[0] - nearestEnemy.x, t[1] - nearestEnemy.y); if (isBridge) { if (d > bestD) { best = t; bestD = d; } } else { if (d <= 4.5 && d > bestD) { best = t; bestD = d; } } }
            if (!best && !isBridge) { for (const t of zoneTiles) { const d = Math.hypot(t[0] - nearestEnemy.x, t[1] - nearestEnemy.y); if (d > bestD) { best = t; bestD = d; } } }
          }
          moveTarget = best ? best : slotCentre;
        } else { moveTarget = slotCentre; }
      } else if (!done && !inZone && !behind) {
        if (unit.kind === "aa" && target && this.canFireAt(unit, target, obs) && Math.hypot(unit.x - target.x, unit.y - target.y) < 4.5) { moveTarget = [unit.x + ownDx * 2, unit.y]; }
        else if (unit.kind === "scout" && nearestEnemy && nearestEnemyDist < 3.0 && nearestMbt && nearestMbtDist > 6) { const dx = nearestMbt.x - unit.x, dy = nearestMbt.y - unit.y, d = Math.hypot(dx, dy); moveTarget = [unit.x + dx * 3 / d, unit.y + dy * 3 / d]; }
        else if ((unit.kind === "scout" || unit.kind === "aa") && tick > 150 && enemiesNear >= 2 && nearestMbt && nearestMbtDist > 6) { const dx = nearestMbt.x - unit.x, dy = nearestMbt.y - unit.y, d = Math.hypot(dx, dy); moveTarget = [unit.x + dx * 3 / d, unit.y + dy * 3 / d]; }
      } else if (!done) { moveTarget = slotCentre; }
      // === DECISION BLOCK END ===

      const atSlot = Math.hypot(unit.x - slotCentre[0], unit.y - slotCentre[1]) < 0.4;
      if (inZone && atSlot && moveTarget === slotCentre) {
        orders.push({ id: unit.id, hold: true });
      } else if (inZone && moveTarget[0] >= hill.x && moveTarget[0] < hill.x + hill.w && moveTarget[1] >= hill.y && moveTarget[1] < hill.y + hill.h) {
        orders.push({ id: unit.id, move: moveTarget });
      } else {
        let wp = this.waypoint[unit.id];
        const atWp = wp && Math.hypot(unit.x - wp[0], unit.y - wp[1]) < 0.35;
        if (tick - (this.lastPathTick[unit.id] ?? -100) > 12 || atWp || !wp) {
          const path = this.pathfinder.findPath(Math.floor(unit.x), Math.floor(unit.y), Math.floor(moveTarget[0]), Math.floor(moveTarget[1]), !!unit.air);
          if (path && path.length > 1) { let wi = Math.min(2, path.length - 1); if (moveTarget === homePoint || moveTarget === altHomePoint) { for (let pi = path.length - 1; pi > wi; pi--) { if (this.lineClear(unit.x, unit.y, path[pi][0] + 0.5, path[pi][1] + 0.5, obs)) { wi = pi; break; } } } wp = [path[wi][0] + 0.5, path[wi][1] + 0.5]; } else wp = moveTarget;
          this.waypoint[unit.id] = wp;
          this.lastPathTick[unit.id] = tick;
        }
        orders.push({ id: unit.id, move: wp });
      }

      if (target) orders.push({ id: unit.id, fire: target.id });
    }
    return orders;
  },

  canFireAt(unit, target, obs) {
    if (!target) return false;
    const k = obs.rules.kinds[unit.kind];
    if (!k) return false;
    const d = Math.hypot(unit.x - target.x, unit.y - target.y);
    return d <= k.range && d >= (k.minRange || 0);
  },

  inRange(unit, target, obs) {
    const k = obs.rules.kinds[unit.kind];
    if (!k) return false;
    return Math.hypot(unit.x - target.x, unit.y - target.y) <= k.range;
  },

  lineClear(x0, y0, x1, y1, obs) {
    const d = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(d / 0.4));
    for (let i = 1; i < steps; i++) {
      const x = x0 + (x1 - x0) * (i / steps), y = y0 + (y1 - y0) * (i / steps);
      const tx = Math.floor(x), ty = Math.floor(y);
      if (tx < 0 || tx >= obs.map.w || ty < 0 || ty >= obs.map.h) return false;
      if (obs.rules.terrainSpeed[obs.map.terrain[ty][tx]] <= 0) return false;
    }
    return true;
  },

  isInHillZone(unit, hill) {
    const tx = Math.floor(unit.x), ty = Math.floor(unit.y);
    return tx >= hill.x && tx < hill.x + hill.w && ty >= hill.y && ty < hill.y + hill.h;
  }
};

class BFSPathfinder {
  constructor(rules, map) { this.rules = rules; this.map = map; }
  findPath(startX, startY, endX, endY, isAirUnit = false) {
    if (startX === endX && startY === endY) return [[startX, startY]];
    const W = this.map.w, H = this.map.h;
    const prev = new Int32Array(W * H).fill(-2);
    const q = [startY * W + startX];
    prev[startY * W + startX] = -1;
    let qi = 0;
    const goal = endY * W + endX;
    while (qi < q.length) {
      const cur = q[qi++];
      if (cur === goal) break;
      const cx = cur % W, cy = (cur / W) | 0;
      for (let i = 0; i < 4; i++) {
        const nx = cx + (i === 0 ? -1 : i === 1 ? 1 : 0);
        const ny = cy + (i === 2 ? -1 : i === 3 ? 1 : 0);
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        const n = ny * W + nx;
        if (prev[n] !== -2) continue;
        if (!isAirUnit && this.rules.terrainSpeed[this.map.terrain[ny][nx]] <= 0) { prev[n] = -3; continue; }
        prev[n] = cur;
        q.push(n);
      }
    }
    if (prev[goal] === -2 || prev[goal] === -3) return null;
    const path = [];
    let cur = goal;
    while (cur !== -1) { path.push([cur % W, (cur / W) | 0]); cur = prev[cur]; }
    path.reverse();
    return path;
  }
}
