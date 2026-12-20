const controller = {
  hello(h) {
    this.st = { per: {}, lastMine: -99, mineIdx: 0, slots: null, passGrid: null, dangerGrid: null, dangerDirty: false, focusId: null, danger: {} };
  },
  draft(h) {
    return ["mbt", "scout", "scout", "engineer", "aa"];
  },
  d2(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  },
  pass(obs, tx, ty) {
    const { map, rules } = obs;
    if (this.st.danger[tx + "," + ty] && this.st.danger[tx + "," + ty] > obs.tick) return false;
    return tx >= 0 && ty >= 0 && tx < map.w && ty < map.h && rules.terrainSpeed[map.terrain[ty][tx]] > 0;
  },
  zoneTiles(obs) {
    const { hill, map } = obs;
    const tiles = [];
    for (let y = hill.y; y < hill.y + hill.h; y++) {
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
      this.st.dangerGrid = new Uint8Array(map.w * map.h);
      for (let y = 0; y < map.h; y++) {
        for (let x = 0; x < map.w; x++) {
          this.st.passGrid[y * map.w + x] = rules.terrainSpeed[map.terrain[y][x]] > 0 ? 1 : 0;
        }
      }
    }
    const passGrid = this.st.passGrid;
    const dangerGrid = this.st.dangerGrid;
    const parent = new Int32Array(map.w * map.h);
    parent.fill(-1);
    const queue = new Int32Array(map.w * map.h);
    let head = 0;
    let tail = 0;
    const directions = [[0, 1], [1, 0], [0, -1], [-1, 0]];
    const visited = new Uint8Array(map.w * map.h);
    const startIdx = sy * map.w + sx;
    visited[startIdx] = 1;
    queue[tail++] = startIdx;
    let found = false;
    let goalIdx = gy * map.w + gx;
    if (!passGrid[goalIdx]) {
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
        if (!visited[nIdx] && passGrid[nIdx] && !dangerGrid[nIdx]) {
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
    const goalDist = goalChanged ? Math.max(Math.abs(goalTile.tx - (st.goalKey ? parseInt(st.goalKey.split(',')[0]) : 0)), Math.abs(goalTile.ty - (st.goalKey ? parseInt(st.goalKey.split(',')[1]) : 0))) : 0;
    const shouldRepath = !st.path.length || goalChanged || (goalDist >= 2) || (obs.tick - st.lastPath >= 10 && ((obs.tick + u.id * 3) % 5 === 0 || st.wp >= st.path.length));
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
    for (let i = 1; i < pool.length; i++) {
      if (pool[i].hp < lowest.hp) lowest = pool[i];
    }
    return lowest;
  },
  pickLight(obs, u) {
    const { rules, enemies } = obs;
    const range = rules.kinds[u.kind].range;
    const light = enemies.filter(e => !e.air && e.kind !== "mbt" && this.d2(u, e) <= range);
    if (!light.length) return null;
    let lowest = light[0];
    for (let i = 1; i < light.length; i++) {
      if (light[i].hp < lowest.hp) lowest = light[i];
    }
    return lowest;
  },
  tick(obs) {
    if (!this.st) this.hello({});
    const { me, enemies, hill, map, rules, tick, side } = obs;
    const centre = { x: hill.x + hill.w / 2, y: hill.y + hill.h / 2 };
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
    const frontCentre = tiles.filter(t => Math.abs(t.tx - ownTx) === maxFrontDist).reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b, null);
    const mbts = me.units.filter(u => u.kind === "mbt");
    const scouts = me.units.filter(u => u.kind === "scout");
    const eng = me.units.find(u => u.kind === "engineer") || null;
    const aa = me.units.find(u => u.kind === "aa") || null;
    const anchor = mbts[0] || null;
    const screen = aa || null;
    const runner = scouts[0] || null;
    const runner2 = scouts[1] || null;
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
    const inZoneEnemy = enemies.filter(e => !e.air && e.x >= hill.x && e.x < hill.x + hill.w && e.y >= hill.y && e.y < hill.y + hill.h);
    const airEnemies = enemies.filter(e => e.air);
    const airInZone = airEnemies.filter(e => e.x >= hill.x && e.x < hill.x + hill.w && e.y >= hill.y && e.y < hill.y + hill.h);
    const airNear = airEnemies.filter(e => this.d2(e, centre) < 9);
    for (const u of me.units) {
      let role;
      if (u === runner) role = "runner";
      else if (u === runner2) role = "runner2";
      else if (u === anchor) role = "anchor";
      else if (u === screen) role = "screen";
      else if (u === eng) role = "miner";
      else role = "capturer";
      let goalTile;
      if (role === "runner") goalTile = centreTile;
      else if (role === "runner2") {
        const frontColumn = tiles.filter(t => Math.abs(t.tx - ownTx) === maxFrontDist);
        if (frontColumn.length) {
          const topTile = frontColumn.reduce((a, b) => a.ty < b.ty ? a : b);
          goalTile = topTile;
        } else {
          goalTile = frontCentre;
        }
      }
      else if (role === "anchor") goalTile = frontCentre;
      else if (role === "screen") {
        if (airNear.length && airInZone.length) {
          const nearestAir = airNear.reduce((a, b) => this.d2(a, centre) < this.d2(b, centre) ? a : b);
          const vx = centre.x - nearestAir.x;
          const vy = centre.y - nearestAir.y;
          const L = Math.hypot(vx, vy);
          let gx, gy;
          if (L < 0.01) {
            gx = nearestAir.x;
            gy = nearestAir.y;
          } else {
            gx = nearestAir.x + vx / L * 5.0;
            gy = nearestAir.y + vy / L * 5.0;
          }
          gx = Math.max(hill.x - 3, Math.min(hill.x + hill.w + 3, gx));
          gy = Math.max(hill.y - 2, Math.min(hill.y + hill.h + 2, gy));
          let tile = { tx: Math.max(0, Math.min(map.w - 1, Math.floor(gx))), ty: Math.max(0, Math.min(map.h - 1, Math.floor(gy))) };
          if (!this.pass(obs, tile.tx, tile.ty)) {
            tile = frontCentre;
          }
          goalTile = tile;
        } else {
          const frontColumn = tiles.filter(t => Math.abs(t.tx - ownTx) === maxFrontDist);
          if (frontColumn.length) {
            const bottomTile = frontColumn.reduce((a, b) => a.ty > b.ty ? a : b);
            goalTile = bottomTile;
          } else {
            goalTile = frontCentre;
          }
        }
      } else if (role === "miner") goalTile = null;
      else goalTile = centreTile;
      if (role === "anchor" && threat && anchor && (anchor.x >= hill.x && anchor.x < hill.x + hill.w && anchor.y >= hill.y && anchor.y < hill.y + hill.h) && screen) {
        const frontColumn = tiles.filter(t => Math.abs(t.tx - ownTx) === maxFrontDist);
        goalTile = frontColumn.reduce((a, b) => this.d2(a, threat) < this.d2(b, threat) ? a : b);
      }
      if (!u.air && (u.x >= hill.x && u.x < hill.x + hill.w && u.y >= hill.y && u.y < hill.y + hill.h)) {
        if (u.hp < 0.40 * u.maxHp && capIn >= 3) {
          goalTile = tiles.reduce((a, b) => Math.abs(a.tx - ownTx) < Math.abs(b.tx - ownTx) ? a : b);
        } else if (u.hp < 0.25 * u.maxHp && capIn >= 4 && lead > 150) {
          goalTile = { tx: side === 0 ? 1 : map.w - 2, ty: Math.max(0, Math.min(map.h - 1, Math.floor(u.y))) };
        }
      }
      if (foeCap >= 800 && capIn === 0 && (role === "anchor" || role === "screen")) {
        goalTile = centreTile;
      }
      if (role === "miner") {
        const ownCol = tiles.filter(t => t.tx === ownTx);
        const ownEntry = ownCol.length ? ownCol.reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b) : centreTile;
        const foeCol = tiles.filter(t => t.tx === (side === 0 ? hill.x + hill.w - 1 : hill.x));
        const foeEntry = foeCol.length ? foeCol.reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b) : frontCentre;
        const mineTiles = [ownEntry, centreTile, foeEntry, frontCentre];
        if (eng) {
          let mg = mineTiles[Math.min(this.st.mineIdx, mineTiles.length - 1)];
          goalTile = mg;
          if (this.d2(eng, { x: mg.tx + 0.5, y: mg.ty + 0.5 }) < 0.7 && !obs.myMines.some(m => m.x === mg.tx && m.y === mg.ty) && (mg !== foeEntry || !enemies.some(e => this.d2(e, eng) < 4.5))) {
            if (tick - this.st.lastMine >= 25 && eng.minesLeft > 0) {
              orders.push({ id: eng.id, mine: true });
              this.st.lastMine = tick;
              this.st.mineIdx++;
            }
          }
          if (this.st.mineIdx >= mineTiles.length || eng.minesLeft === 0) {
            goalTile = tiles.reduce((a, b) => this.d2(a, centreTile) > this.d2(b, centreTile) ? a : b);
          }
          if (eng.hp < 0.4 * eng.maxHp && eng.minesLeft > 0 && tick - this.st.lastMine >= 25 && !obs.myMines.some(m => m.x === Math.floor(eng.x) && m.y === Math.floor(eng.y))) {
            orders.push({ id: eng.id, mine: true });
            this.st.lastMine = tick;
          }
        }
      }
      if (u.kind === "mbt" && goalTile) {
        const tgt = threat || focus;
        if (tgt && !tgt.air) {
          const inZone = (e) => e.x >= hill.x && e.x < hill.x + hill.w && e.y >= hill.y && e.y < hill.y + hill.h;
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
            gx = Math.max(hill.x - 3, Math.min(hill.x + hill.w + 3, gx));
            gy = Math.max(hill.y - 2, Math.min(hill.y + hill.h + 2, gy));
            const tile = { tx: Math.max(0, Math.min(map.w - 1, Math.floor(gx))), ty: Math.max(0, Math.min(map.h - 1, Math.floor(gy))) };
            if (this.st.passGrid && this.st.passGrid[tile.ty * map.w + tile.tx] && tile.tx >= hill.x && tile.tx < hill.x + hill.w && tile.ty >= hill.y && tile.ty < hill.y + hill.h) {
              goalTile = tile;
            }
          }
        }
      }
      if (u.kind === "aa" && goalTile) {
        const tgt = threat || focus;
        if (tgt && tgt.air) {
          const inZone = (e) => e.x >= hill.x && e.x < hill.x + hill.w && e.y >= hill.y && e.y < hill.y + hill.h;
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
            gx = Math.max(hill.x - 3, Math.min(hill.x + hill.w + 3, gx));
            gy = Math.max(hill.y - 2, Math.min(hill.y + hill.h + 2, gy));
            const tile = { tx: Math.max(0, Math.min(map.w - 1, Math.floor(gx))), ty: Math.max(0, Math.min(map.h - 1, Math.floor(gy))) };
            if (this.st.passGrid && this.st.passGrid[tile.ty * map.w + tile.tx] && tile.tx >= hill.x && tile.tx < hill.x + hill.w && tile.ty >= hill.y && tile.ty < hill.y + hill.h) {
              goalTile = tile;
            }
          }
        }
      }
      this.moveTo(obs, u, goalTile, orders);
      if (u.kind === "mbt") {
        this.shoot(obs, u, focus, orders);
      } else if (u.kind === "aa") {
        const airTarget = airEnemies.filter(e => this.d2(u, e) <= 7).reduce((a, b) => a.hp < b.hp ? a : b, null);
        if (airTarget) {
          this.shoot(obs, u, airTarget, orders);
        } else {
          this.shoot(obs, u, focus, orders);
        }
      } else {
        const lt = this.pickLight(obs, u);
        const hasGroundInZone = enemies.some(e => !e.air && e.x >= hill.x && e.x < hill.x + hill.w && e.y >= hill.y && e.y < hill.y + hill.h);
        if (lt && (lt.hp <= 25 || !hasGroundInZone)) {
          this.shoot(obs, u, lt, orders);
        } else {
          this.shoot(obs, u, focus, orders);
        }
      }
    }
    return orders;
  }
};
