const controller = {
  hello(h) {
    this.st = { per: {}, slots: null, passGrid: null, focusId: null, bfsParent: null, bfsQueue: null, bfsVisited: null, geo: null };
  },
  draft(h) {
    return ["mbt", "scout", "mbt", "aa"];
  },
  d2(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  },
  pass(obs, tx, ty) {
    const { map, rules } = obs;
    return tx >= 0 && ty >= 0 && tx < map.w && ty < map.h && rules.terrainSpeed[map.terrain[ty][tx]] > 0;
  },
  zoneTiles(obs) {
    const { hill, map } = obs;
    const tiles = [];
    for (let y = hill.y; y < hill.y + hill.w; y++) {
      for (let x = hill.x; x < hill.x + hill.w; x++) {
        if (this.pass(obs, x, y)) {
          tiles.push({ tx: x, ty: y, x: x + 0.5, y: y + 0.5 });
        }
      }
    }
    return tiles;
  },
  bfs(obs, sx, sy, gx, gy) {
    const { map, rules } = obs;
    if (!this.st.passGrid) {
      this.st.passGrid = new Uint8Array(map.w * map.h);
      for (let y = 0; y < map.h; y++) {
        for (let x = 0; x < map.w; x++) {
          this.st.passGrid[y * map.w + x] = rules.terrainSpeed[map.terrain[y][x]] > 0 ? 1 : 0;
        }
      }
    }
    if (!this.st.bfsParent || this.st.bfsParent.length !== map.w*map.h) {
      this.st.bfsParent = new Int32Array(map.w*map.h);
      this.st.bfsQueue = new Int32Array(map.w*map.h);
      this.st.bfsVisited = new Uint8Array(map.w*map.h);
    }
    const parent = this.st.bfsParent;
    parent.fill(-1);
    const queue = this.st.bfsQueue;
    const visited = this.st.bfsVisited;
    visited.fill(0);
    const directions = [[0, 1], [1, 0], [0, -1], [-1, 0]];
    const startIdx = sy * map.w + sx;
    visited[startIdx] = 1;
    queue[0] = startIdx;
    let head = 0;
    let tail = 1;
    let found = false;
    let goalIdx = gy * map.w + gx;
    if (!this.st.passGrid[goalIdx]) {
      for (let r = 1; r <= 3; r++) {
        for (let dx = -r; dx <= r; dx++) {
          for (let dy = -r; dy <= r; dy++) {
            if (Math.abs(dx) === r || Math.abs(dy) === r) {
              const nx = gx + dx;
              const ny = gy + dy;
              if (this.pass(obs, nx, ny)) {
                goalIdx = ny * map.w + nx;
                found = true;
                break;
              }
            }
          }
          if (found) break;
        }
        if (found) break;
      }
      if (!found) return [];
    }
    let qi = 0;
    while (qi < queue.length) {
      const idx = queue[qi++];
      const x = idx % map.w;
      const y = Math.floor(idx / map.w);
      if (idx === goalIdx) break;
      for (const [dx, dy] of directions) {
        const nx = x + dx;
        const ny = y + dy;
        const nIdx = ny * map.w + nx;
        if (!visited[nIdx] && this.st.passGrid[nIdx]) {
          visited[nIdx] = 1;
          parent[nIdx] = idx;
          queue[tail++] = nIdx;
        }
      }
    }
    const path = [];
    let current = goalIdx;
    while (parent[current] !== -1) {
      const x = current % map.w;
      const y = Math.floor(current / map.w);
      path.push({ x: x + 0.5, y: y + 0.5 });
      current = parent[current];
    }
    path.reverse();
    return path;
  },
  moveTo(obs, u, goalTile, orders) {
    if (!goalTile) {
      orders.push({ id: u.id, hold: true });
      return;
    }
    const st = this.st.per[u.id] || (this.st.per[u.id] = { path: [], wp: 0, goalKey: "", lastPath: -99 });
    const key = goalTile.tx + "," + goalTile.ty;
    const reached = st.path.length && st.wp >= st.path.length;
    const goalChanged = key !== st.goalKey;
    const shouldRepath = (!st.path.length || goalChanged || (obs.tick - st.lastPath >= 10 && ((obs.tick + u.id * 3) % 5 === 0 || st.wp >= st.path.length))) && (obs.tick - st.lastPath >= 4 || !st.path.length);
    if (shouldRepath) {
      const path = this.bfs(obs, Math.floor(u.x), Math.floor(u.y), goalTile.tx, goalTile.ty);
      st.path = path;
      st.wp = 0;
      st.goalKey = key;
      st.lastPath = obs.tick;
    }
    while (st.wp < st.path.length && this.d2(u, st.path[st.wp]) < 0.35) {
      st.wp++;
    }
    if (st.wp < st.path.length) {
      orders.push({ id: u.id, move: [st.path[st.wp].x, st.path[st.wp].y] });
    } else if (this.d2(u, { x: goalTile.tx + 0.5, y: goalTile.ty + 0.5 }) > 0.4) {
      orders.push({ id: u.id, move: [goalTile.tx + 0.5, goalTile.ty + 0.5] });
    } else {
      orders.push({ id: u.id, hold: true });
    }
  },
  laneClear(obs, shooter, target) {
    const { me, rules } = obs;
    const shooterTile = { tx: Math.floor(shooter.x), ty: Math.floor(shooter.y) };
    const targetTile = { tx: Math.floor(target.x), ty: Math.floor(target.y) };
    const dx = target.x - shooter.x;
    const dy = target.y - shooter.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return true;
    const segment = [shooter, target];
    for (const f of me.units) {
      if (f.id === shooter.id) continue;
      if (f.air) continue;
      const fx = f.x - shooter.x;
      const fy = f.y - shooter.y;
      const dot = fx * dx + fy * dy;
      const t = Math.max(0, Math.min(1, dot / len2));
      const closestX = shooter.x + t * dx;
      const closestY = shooter.y + t * dy;
      const dist = this.d2({ x: closestX, y: closestY }, f);
      if (dist < 0.6 && t > 0.05 && t < 0.95) return false;
    }
    return true;
  },
  shoot(obs, u, target, orders) {
    if (!target) return;
    const { rules } = obs;
    const rng = rules.kinds[u.kind].range;
    if (this.d2(u, target) <= rng && this.laneClear(obs, u, target)) {
      orders.push({ id: u.id, fire: target.id });
    }
  },
  pickFocus(obs) {
    const { enemies, hill } = obs;
    const centre = { x: hill.x + hill.w / 2, y: hill.y + hill.h / 2 };
    const ground = enemies.filter(e => !e.air);
    const inZ = ground.filter(e => e.x >= hill.x && e.x < hill.x + hill.w && e.y >= hill.y && e.y < hill.y + hill.h);
    let pool = inZ.length ? inZ : ground.filter(e => this.d2(e, centre) < 9);
    if (!pool.length) pool = ground;
    if (!pool.length) pool = enemies;
    if (!pool.length) return null;
    let lowest = pool[0];
    const bonus = {
      mbt: 25,
      aa: 30,
      artillery: 35,
      scout: 10,
      engineer: 0,
      support: 15,
      drone: 0
    };
    for (let i = 1; i < pool.length; i++) {
      const a = pool[i];
      const b = lowest;
      const scoreA = a.hp - (bonus[a.kind] || 0);
      const scoreB = b.hp - (bonus[b.kind] || 0);
      if (scoreA < scoreB || (scoreA === scoreB && a.hp < b.hp) || (scoreA === scoreB && a.hp === b.hp && a.id < b.id)) {
        lowest = a;
      }
    }
    return lowest;
  },
  ownHalfGoal(obs, tiles, ownTx, preferTy) {
    const pool0 = tiles.filter(t => Math.abs(t.tx - ownTx) <= 1);
    const pool = pool0.length ? pool0 : tiles;
    let best = pool[0];
    let bestRow = Math.abs(best.ty - preferTy);
    let bestMin = -1;
    for (const t of pool) {
      let minD = Infinity;
      for (const e of obs.enemies) {
        if (e.air) continue;
        const dd = this.d2(t, e);
        if (dd < minD) minD = dd;
      }
      if (minD === Infinity) minD = 99;
      const rowD = Math.abs(t.ty - preferTy);
      if (rowD < bestRow || (rowD === bestRow && minD > bestMin)) {
        best = t; bestRow = rowD; bestMin = minD;
      }
    }
    return best;
  },
  pickShot(obs, u, focus) {
    const bonus = (e) => e.kind === "mbt" ? 25 : (e.kind === "aa" || e.kind === "artillery") ? 35 : e.kind === "scout" ? 10 : e.kind === "support" ? 15 : 0;
    const score = (e) => e.hp - bonus(e);
    const cands = [];
    if (focus) cands.push(focus);
    const rest = obs.enemies.filter(e => !focus || e.id !== focus.id);
    rest.sort((a, b) => (score(a) - score(b)) || (a.hp - b.hp) || (a.id - b.id));
    for (const e of rest) cands.push(e);
    const rng = obs.rules.kinds[u.kind].range;
    for (const e of cands) {
      if (this.d2(u, e) <= rng && this.laneClear(obs, u, e)) return e;
    }
    return null;
  },
  tick(obs) {
    if (!this.st) this.hello({});
    const { me, enemies, hill, map, rules, tick, side } = obs;
    const centre = { x: hill.x + hill.w / 2, y: hill.y + hill.h / 2 };
    const inZone = (e) => e.x >= hill.x && e.x < hill.x + hill.w && e.y >= hill.y && e.y < hill.y + hill.h;
    if (!this.st.geo) {
      let tiles = this.zoneTiles(obs);
      if (!tiles.length) tiles = [{ tx: hill.x + 1, ty: hill.y + 1, x: hill.x + 1.5, y: hill.y + 1.5 }];
      const ownTx = side === 0 ? hill.x : hill.x + hill.w - 1;
      let maxFrontDist = 0;
      for (const t of tiles) {
        const dd = Math.abs(t.tx - ownTx);
        if (dd > maxFrontDist) maxFrontDist = dd;
      }
      const sorted = [...tiles].sort((a, b) => Math.abs(a.tx - ownTx) - Math.abs(b.tx - ownTx) || Math.abs(a.ty - (hill.y + 1.5)) - Math.abs(b.ty - (hill.y + 1.5)));
      const back = sorted[0];
      const front = sorted[sorted.length - 1];
      const centreTile = tiles.reduce((a, b) => this.d2(a, centre) < this.d2(b, centre) ? a : b);
      const frontCentre = tiles.filter(t => Math.abs(t.tx - ownTx) === maxFrontDist).reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b);
      this.st.geo = { tiles, ownTx, maxFrontDist, back, front, centreTile, frontCentre };
    }
    const { tiles, ownTx, maxFrontDist, back, front, centreTile, frontCentre } = this.st.geo;
    const mbts = me.units.filter(u => u.kind === "mbt");
    const scout = me.units.find(u => u.kind === "scout") || null;
    const aa = me.units.find(u => u.kind === "aa") || null;
    let anchor = mbts[0] || null;
    let screen = mbts[1] || null;
    if (anchor && screen && anchor.hp < 0.45*anchor.maxHp && screen.hp > anchor.hp + 40) {
      const tmp = anchor;
      anchor = screen;
      screen = tmp;
    }
    const focus = this.pickFocus(obs);
    let threat = null;
    for (const e of enemies) {
      if (!e.air && this.d2(e, centre) < 9 && !(e.x >= hill.x && e.x < hill.x + hill.w && e.y >= hill.y && e.y < hill.y + hill.h)) {
        if (!threat || e.hp < threat.hp) threat = e;
      }
    }
    const capIn = me.units.filter(u => !u.air && u.x >= hill.x && u.x < hill.x + hill.w && u.y >= hill.y && u.y < hill.y + hill.h).length;
    const lead = hill.capture[side] - hill.capture[1 - side];
    const ourCap = hill.capture[side];
    const foeCap = hill.capture[1 - side];
    const orders = [];
    const visGround = enemies.filter(e => !e.air);
    const pushMode = tick >= 350 && visGround.length >= 1 && visGround.length <= 2 && visGround.every(e => e.kind === "mbt");
    for (const u of me.units) {
      let role;
      if (u === scout) role = "runner";
      else if (u === anchor) role = "anchor";
      else if (u === screen) role = "screen";
      else if (u === aa) role = "gunner";
      else role = "capturer";
      let goalTile;
      if (role === "runner") {
        if (!inZone(scout)) {
          goalTile = centreTile;
        } else {
          if (enemies.length) {
            let bestTile = tiles[0];
            let maxMinD = -1;
            for (const t of tiles) {
              let minD = Infinity;
              for (const e of enemies) {
                const dd = this.d2(t, e);
                if (dd < minD) minD = dd;
              }
              if (minD === Infinity) minD = 99;
              if (minD > maxMinD || (minD === maxMinD && Math.abs(t.tx - ownTx) < Math.abs(bestTile.tx - ownTx)) || (minD === maxMinD && Math.abs(t.tx - ownTx) === Math.abs(bestTile.tx - ownTx) && Math.abs(t.ty - (hill.y + 1.5)) < Math.abs(bestTile.ty - (hill.y + 1.5)))) {
                maxMinD = minD;
                bestTile = t;
              }
            }
            goalTile = bestTile;
          } else {
            goalTile = centreTile;
          }
        }
      } else if (role === "anchor") {
        if (pushMode) {
          const frontCol = tiles.filter(t => Math.abs(t.tx - ownTx) === maxFrontDist);
          goalTile = frontCol.reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b);
        } else {
          goalTile = this.ownHalfGoal(obs, tiles, ownTx, hill.y + 0.5);
        }
      } else if (role === "gunner") {
        const ownCol = tiles.filter(t => t.tx === ownTx);
        const ownEntry = ownCol.length ? ownCol.reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b) : centreTile;
        goalTile = ownEntry;
        if (enemies.some(e => !e.air && this.d2(e, aa) < 5.0)) {
          const dx = side === 0 ? -4 : 4;
          const tx = Math.max(0, Math.min(map.w - 1, Math.floor(aa.x) + dx));
          const ty = Math.max(0, Math.min(map.h - 1, Math.floor(aa.y)));
          if (this.pass(obs, tx, ty)) {
            goalTile = { tx, ty };
          }
        }
      } else if (role === "screen") {
        if (pushMode) {
          let bestTile = frontCentre;
          let maxMinD = -1;
          for (const t of tiles.filter(t => Math.abs(t.tx - ownTx) === maxFrontDist)) {
            let minD = Infinity;
            for (const e of visGround) {
              const dd = this.d2(t, e);
              if (dd < minD) minD = dd;
            }
            if (minD === Infinity) minD = 99;
            if (minD > maxMinD) {
              maxMinD = minD;
              bestTile = t;
            }
          }
          goalTile = bestTile;
        } else if (threat && ourCap < 800 && (threat.kind === "mbt" || threat.kind === "aa" || threat.kind === "artillery")) {
          const vx = centre.x - threat.x;
          const vy = centre.y - threat.y;
          const L = Math.hypot(vx, vy);
          let gx, gy;
          if (L < 0.01) {
            gx = centre.x;
            gy = centre.y;
          } else {
            gx = threat.x + vx / L * 5.0;
            gy = threat.y + vy / L * 5.0;
          }
          gx = Math.max(0.5, Math.min(map.w - 0.5, gx));
          gy = Math.max(0.5, Math.min(map.h - 0.5, gy));
          let tile = { tx: Math.max(0, Math.min(map.w - 1, Math.floor(gx))), ty: Math.max(0, Math.min(map.h - 1, Math.floor(gy))) };
          if (!this.pass(obs, tile.tx, tile.ty)) {
            tile = frontCentre;
          }
          goalTile = tile;
        } else {
          goalTile = this.ownHalfGoal(obs, tiles, ownTx, hill.y + 3.5);
        }
      } else {
        goalTile = centreTile;
      }
      if (role === "anchor" && threat && anchor && (anchor.x >= hill.x && anchor.x < hill.x + hill.w && anchor.y >= hill.y && anchor.y < hill.y + hill.h) && screen) {
        const pool = tiles.filter(t => Math.abs(t.tx - ownTx) <= 1);
        const poolTiles = pool.length ? pool : tiles;
        goalTile = poolTiles.reduce((a, b) => this.d2(a, threat) < this.d2(b, threat) ? a : b);
      }
      if (!u.air && (u.x >= hill.x && u.x < hill.x + hill.w && u.y >= hill.y && u.y < hill.y + hill.h)) {
        if (u.hp < 0.40 * u.maxHp && capIn >= 2) {
          goalTile = tiles.reduce((a, b) => Math.abs(a.tx - ownTx) < Math.abs(b.tx - ownTx) ? a : b);
        } else if (u.hp < 0.25 * u.maxHp && capIn >= 3 && lead > 150) {
          goalTile = { tx: side === 0 ? 1 : map.w - 2, ty: Math.max(0, Math.min(map.h - 1, Math.floor(u.y))) };
        }
      }
      if (foeCap >= 800 && capIn === 0 && (role === "anchor" || role === "screen" || role === "gunner")) {
        goalTile = centreTile;
      }
      if (u.kind === "mbt" && goalTile) {
        const tgt = threat || focus;
        if (tgt && !tgt.air) {
          const dx = Math.max(hill.x - tgt.x, 0, tgt.x - (hill.x + hill.w));
          const dy = Math.max(hill.y - tgt.y, 0, tgt.y - (hill.y + hill.h));
          const rectDist = Math.hypot(dx, dy);
          if ((inZone(tgt) || rectDist <= 2.0) && this.d2(u, tgt) > 5.6 && this.d2(u, tgt) <= 9.5) {
            const vx = centre.x - tgt.x;
            const vy = centre.y - tgt.y;
            const L = Math.hypot(vx, vy);
            let gx, gy;
            if (L < 0.01) {
              gx = tgt.x;
              gy = tgt.y;
            } else {
              gx = tgt.x + vx / L * 5.2;
              gy = tgt.y + vy / L * 5.2;
            }
            gx = Math.max(0.5, Math.min(map.w - 0.5, gx));
            gy = Math.max(0.5, Math.min(map.h - 0.5, gy));
            const tile = { tx: Math.max(0, Math.min(map.w - 1, Math.floor(gx))), ty: Math.max(0, Math.min(map.h - 1, Math.floor(gy))) };
            if (this.st.passGrid && this.st.passGrid[tile.ty * map.w + tile.tx]) {
              const rdx = Math.max(hill.x - (tile.tx+0.5), 0, (tile.tx+0.5) - (hill.x+hill.w));
              const rdy = Math.max(hill.y - (tile.ty+0.5), 0, (tile.ty+0.5) - (hill.y+hill.h));
              if (Math.hypot(rdx, rdy) <= 3.0) {
                goalTile = tile;
              }
            }
          }
        }
        if (screen && u === screen && tgt && (tgt.kind === "aa" || tgt.kind === "artillery") && this.d2(u, tgt) <= 10.5 && (capIn >= 1 || foeCap < 800) && !inZone(tgt)) {
          const vx = centre.x - tgt.x;
          const vy = centre.y - tgt.y;
          const L = Math.hypot(vx, vy);
          let gx, gy;
          if (L < 0.01) {
            gx = tgt.x;
            gy = tgt.y;
          } else {
            gx = tgt.x + vx / L * 5.2;
            gy = tgt.y + vy / L * 5.2;
          }
          gx = Math.max(0.5, Math.min(map.w - 0.5, gx));
          gy = Math.max(0.5, Math.min(map.h - 0.5, gy));
          const tile = { tx: Math.max(0, Math.min(map.w - 1, Math.floor(gx))), ty: Math.max(0, Math.min(map.h - 1, Math.floor(gy))) };
          if (this.st.passGrid && this.st.passGrid[tile.ty * map.w + tile.tx]) {
            const rdx = Math.max(hill.x - (tile.tx+0.5), 0, (tile.tx+0.5) - (hill.x+hill.w));
            const rdy = Math.max(hill.y - (tile.ty+0.5), 0, (tile.ty+0.5) - (hill.y+hill.h));
            if (Math.hypot(rdx, rdy) <= 3.0) {
              goalTile = tile;
            }
          }
        }
      }
      if (u.kind === "scout" || u.kind === "aa") {
        if (u.hp < 0.55 * u.maxHp && capIn >= 2 && (u.x >= hill.x && u.x < hill.x + hill.w && u.y >= hill.y && u.y < hill.y + hill.h)) {
          goalTile = back;
        }
      }
      if (u.kind === "scout") {
        const retreatTile = { tx: side===0 ? Math.max(0, hill.x-2) : Math.min(map.w-1, hill.x+hill.w+1), ty: Math.max(hill.y, Math.min(hill.y+hill.h-1, Math.floor(scout.y))) };
        if (!this.pass(obs, retreatTile.tx, retreatTile.ty)) {
          goalTile = back;
        } else {
          if (inZone(scout)) {
            if (scout.hp < 0.5*scout.maxHp && capIn >= 3) {
              goalTile = retreatTile;
            } else {
              goalTile = this.ownHalfGoal(obs, tiles, ownTx, hill.y + 1.5);
            }
          } else {
            if (scout.hp < 0.5*scout.maxHp && capIn >= 2) {
              goalTile = retreatTile;
            } else {
              goalTile = centreTile;
            }
          }
        }
      }
      this.moveTo(obs, u, goalTile, orders);
      const shot = this.pickShot(obs, u, focus);
      if (shot) orders.push({ id: u.id, fire: shot.id });
    }
    return orders;
  }
};
