const controller = {
  hello(h) {
    this.st = { per: {}, slots: null, passGrid: null, dangerUntil: null, arty: null, focusId: null, lastMine: -99, mineIdx: 0 };
  },
  draft(h) {
    return ["mbt", "mbt", "aa", "engineer"];
  },
  d2(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  },
  pass(obs, tx, ty) {
    const { map, rules } = obs;
    if (this.st.dangerUntil && this.st.dangerUntil[ty * map.w + tx] > obs.tick) return false;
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
    if (tiles.length < 6) {
      return [{ tx: hill.x + 1, ty: hill.y + 1, x: hill.x + 1.5, y: hill.y + 1.5 }];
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
    const passGrid = this.st.passGrid;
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
    while (head < tail) {
      const idx = queue[head++];
      const x = idx % map.w;
      const y = Math.floor(idx / map.w);
      if (idx === goalIdx) break;
      for (const [dx, dy] of directions) {
        const nx = x + dx;
        const ny = y + dy;
        const nIdx = ny * map.w + nx;
        if (nx >= 0 && nx < map.w && ny >= 0 && ny < map.h && !visited[nIdx] && passGrid[nIdx] && (!this.st.dangerUntil || this.st.dangerUntil[nIdx] <= obs.tick)) {
          visited[nIdx] = 1;
          parent[nIdx] = idx;
          queue[tail++] = nIdx;
        }
      }
    }
    const path = [];
    let current = goalIdx;
    let steps = 0;
    while (current >= 0 && parent[current] !== -1 && parent[current] !== undefined && steps < map.w * map.h) {
      const x = current % map.w;
      const y = Math.floor(current / map.w);
      path.push({ x: x + 0.5, y: y + 0.5 });
      current = parent[current];
      steps++;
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
    const goalChanged = key !== st.goalKey;
    const goalDist = goalChanged ? Math.max(Math.abs(goalTile.tx - (st.goalKey ? parseInt(st.goalKey.split(',')[0]) : 0)), Math.abs(goalTile.ty - (st.goalKey ? parseInt(st.goalKey.split(',')[1]) : 0))) : 0;
    const shouldRepath = !st.path.length || goalChanged || (goalDist >= 2) || (obs.tick - st.lastPath >= 6 && ((obs.tick + u.id * 3) % 5 === 0 || st.wp >= st.path.length));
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
    const dx = target.x - shooter.x;
    const dy = target.y - shooter.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return true;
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
    let lowest = null;
    for (const e of inZ) {
      if (e.kind === "mbt") {
        if (!lowest || e.hp < lowest.hp) lowest = e;
      }
    }
    if (lowest) return lowest;
    lowest = null;
    for (const e of inZ) {
      if (!lowest || e.hp < lowest.hp) lowest = e;
    }
    if (lowest) return lowest;
    lowest = null;
    for (const e of ground.filter(e => this.d2(e, centre) < 9)) {
      if (!lowest || e.hp < lowest.hp) lowest = e;
    }
    if (lowest) return lowest;
    for (const e of enemies) {
      if (e.kind === "artillery") {
        return e;
      }
    }
    lowest = null;
    for (const e of ground) {
      if (!lowest || e.hp < lowest.hp) lowest = e;
    }
    if (lowest) return lowest;
    for (const e of enemies) {
      if (!lowest || e.hp < lowest.hp) lowest = e;
    }
    if (lowest) return lowest;
    return null;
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
    const centreTile = tiles.reduce((a, b) => this.d2(a, centre) < this.d2(b, centre) ? a : b);
    const frontCentre = tiles.filter(t => Math.abs(t.tx - ownTx) === maxFrontDist).reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b);
    const ownColT = tiles.filter(t => t.tx === ownTx);
    const ownEntry = ownColT.length ? ownColT.reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b) : frontCentre;
    const mbts = me.units.filter(u => u.kind === "mbt");
    const scout = me.units.find(u => u.kind === "scout") || null;
    const aa = me.units.find(u => u.kind === "aa") || null;
    const engineer = me.units.find(u => u.kind === "engineer") || null;
    const anchor = mbts[0] || null;
    const screen = mbts[1] || null;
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
    
    for (const e of obs.events) {
      if (e.type === "splash") {
        if (!this.st.dangerUntil) {
          this.st.dangerUntil = new Int32Array(map.w * map.h);
          this.st.dangerUntil.fill(0);
        }
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const tx = Math.floor(e.x) + dx;
            const ty = Math.floor(e.y) + dy;
            if (tx >= 0 && tx < map.w && ty >= 0 && ty < map.h) {
              const idx = ty * map.w + tx;
              this.st.dangerUntil[idx] = obs.tick + 40;
            }
          }
        }
      }
    }

    for (const e of enemies) {
      if (e.kind === "artillery") {
        this.st.arty = { x: e.x, y: e.y, tick: obs.tick, id: e.id };
      }
    }

    const goalTiles = {};
    const roleAssignments = [];
    
    if (anchor) roleAssignments.push({ unit: anchor, role: "anchor" });
    if (screen) roleAssignments.push({ unit: screen, role: "screen" });
    if (aa) roleAssignments.push({ unit: aa, role: "gunner" });
    if (engineer) roleAssignments.push({ unit: engineer, role: "miner" });
    if (scout) roleAssignments.push({ unit: scout, role: "runner" });

    let ourZoneHp = 0;
    let foeZoneHp = 0;
    let foeMbtInZone = 0;
    for (const u of me.units) {
      if (!u.air && u.x >= hill.x && u.x < hill.x + hill.w && u.y >= hill.y && u.y < hill.y + hill.h) {
        ourZoneHp += u.hp;
      }
    }
    for (const e of enemies) {
      if (!e.air && e.x >= hill.x && e.x < hill.x + hill.w && e.y >= hill.y && e.y < hill.y + hill.h) {
        foeZoneHp += e.hp;
        if (e.kind === "mbt") foeMbtInZone++;
      }
    }

    const outgunned = (foeMbtInZone >= 2 && foeZoneHp > ourZoneHp * 1.0 && foeCap < 600);
    const critical = (foeMbtInZone >= 2 && foeZoneHp > ourZoneHp * 1.25 && foeCap < 600);
    let friendlyNear = 0;
    let enemyMbtNear = 0;
    for (const u of me.units) {
      if (!u.air && this.d2(u, centre) < 7) friendlyNear++;
    }
    for (const e of enemies) {
      if (!e.air && this.d2(e, centre) < 10) enemyMbtNear++;
    }
    const rally = (tick < 150 && friendlyNear < 3 && enemyMbtNear >= 2);

    for (const assignment of roleAssignments) {
      const u = assignment.unit;
      let goalTile;
      if (assignment.role === "runner") {
        goalTile = centreTile;
      } else if (assignment.role === "anchor") {
        goalTile = rally ? frontCentre : frontCentre;
      } else if (assignment.role === "screen") {
        if (this.st.arty && obs.tick - this.st.arty.tick < 80 && inZoneEnemy.length === 0 && screen.hp > 0.55 * screen.maxHp && ourCap < 700) {
          const dx = centre.x - this.st.arty.x;
          const dy = centre.y - this.st.arty.y;
          const len = Math.hypot(dx, dy);
          let gx, gy;
          if (len < 0.01) {
            gx = this.st.arty.x;
            gy = this.st.arty.y;
          } else {
            const dist = 3.2;
            gx = this.st.arty.x + (dx / len) * dist;
            gy = this.st.arty.y + (dy / len) * dist;
          }
          gx = Math.max(hill.x, Math.min(hill.x + hill.w - 1, gx));
          gy = Math.max(hill.y, Math.min(hill.y + hill.h - 1, gy));
          let tile = { tx: Math.floor(gx), ty: Math.floor(gy) };
          if (this.pass(obs, tile.tx, tile.ty)) {
            goalTile = tile;
          } else {
            goalTile = frontCentre;
          }
        } else {
          const frontColumn = tiles.filter(t => Math.abs(t.tx - ownTx) === maxFrontDist);
          if (frontColumn.length) {
            goalTile = frontColumn.reduce((a, b) => this.d2(a, threat || centre) < this.d2(b, threat || centre) ? a : b);
          } else {
            goalTile = frontCentre;
          }
        }
      } else if (assignment.role === "gunner") {
        const ownCol = tiles.filter(t => t.tx === ownTx);
        const ownEntry = ownCol.length ? ownCol.reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b) : frontCentre;
        const foeCol = tiles.filter(t => t.tx === (side === 0 ? hill.x + hill.w - 1 : hill.x));
        const foeEntry = foeCol.length ? foeCol.reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b) : frontCentre;
        const secondCol = tiles.filter(t => Math.abs(t.tx - ownTx) === 1);
        goalTile = secondCol.length ? secondCol.reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b) : ownEntry;
      } else if (assignment.role === "miner") {
        const foeTx = side === 0 ? hill.x + hill.w - 1 : hill.x;
        const foeCol = tiles.filter(t => t.tx === foeTx);
        const foeEntry = foeCol.length ? foeCol.reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b) : frontCentre;
        const foeApproach = { tx: foeTx + (side === 0 ? 1 : -1), ty: foeEntry.ty };
        const foeApproachPlus = { tx: foeApproach.tx, ty: foeApproach.ty + 1 };
        const targets = [ownEntry, centreTile, foeEntry, foeApproach, frontCentre, foeApproachPlus].filter(t => t && this.pass(obs, t.tx, t.ty));
        const guard = enemies.some(e => e.kind === "mbt" && this.d2(e, u) < 5.0);
        if (guard) {
          const safe = [ownEntry, centreTile].filter(t => !obs.myMines.some(m => m.x === t.tx && m.y === t.ty));
          goalTile = safe.length ? safe[0] : ownEntry;
        } else {
          if (this.st.mineIdx < targets.length && engineer.minesLeft > 0) {
            goalTile = targets[this.st.mineIdx];
          } else {
            goalTile = ownEntry;
          }
        }
      }
      goalTiles[u.id] = goalTile;
    }

    for (const u of me.units) {
      const assignment = roleAssignments.find(a => a.unit === u);
      if (!assignment) continue;
      let goalTile = goalTiles[u.id];
      if (!goalTile) continue;
      if (u.kind === "scout") {
        goalTile = centreTile;
      }
      if (u.kind === "mbt" && goalTile) {
        const tgt = threat || focus;
        if (tgt && !tgt.air) {
          const inZone = (e) => e.x >= hill.x && e.x < hill.x + hill.w && e.y >= hill.y && e.y < hill.y + hill.h;
          const dx = Math.max(hill.x - tgt.x, 0, tgt.x - (hill.x + hill.w));
          const dy = Math.max(hill.y - tgt.y, 0, tgt.y - (hill.y + hill.h));
          const rectDist = Math.hypot(dx, dy);
          if ((inZone(tgt) || rectDist <= 2.0) && this.d2(u, tgt) > 5.6 && this.d2(u, tgt) <= 9.5 && u.hp >= 0.45 * u.maxHp) {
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
            if (this.st.passGrid && this.st.passGrid[tile.ty * map.w + tile.tx]) {
              goalTile = tile;
            }
          }
        }
      }
      if (!u.air && (u.x >= hill.x && u.x < hill.x + hill.w && u.y >= hill.y && u.y < hill.y + hill.h)) {
        if (u.hp < 0.45 * u.maxHp && capIn >= 2) {
          const ownCol = tiles.filter(t => t.tx === ownTx);
          goalTile = ownCol.length ? ownCol.reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b) : frontCentre;
        } else if (u.hp < 0.25 * u.maxHp && capIn >= 3 && lead > 150) {
          goalTile = { tx: side === 0 ? 1 : map.w - 2, ty: Math.max(0, Math.min(map.h - 1, Math.floor(u.y))) };
        }
      }
      if (foeCap >= 750 && capIn === 0) {
        if (assignment.role === "anchor" || assignment.role === "screen") {
          goalTile = centreTile;
        }
      }
      if (ourCap >= 850 && lead > 200) {
        if (assignment.role === "anchor" || assignment.role === "screen" || assignment.role === "gunner") {
          goalTile = null;
        }
      }

      if (outgunned || critical) {
        const holders = me.units.filter(u => !u.air && (u.x >= hill.x && u.x < hill.x + hill.w && u.y >= hill.y && u.y < hill.y + hill.h)).sort((a, b) => b.hp - a.hp);
        if (holders.length >= 2) {
          if (critical) {
            holders.length = 1;
          } else {
            holders.length = 2;
          }
        }
        if (holders.includes(u)) {
          if (holders[0] === u) {
            goalTile = frontCentre;
          } else if (holders[1] === u) {
            const secondCol = tiles.filter(t => Math.abs(t.tx - ownTx) === 1);
            goalTile = secondCol.length ? secondCol.reduce((a, b) => Math.abs(a.ty - (hill.y + 1.5)) < Math.abs(b.ty - (hill.y + 1.5)) ? a : b) : frontCentre;
          }
        } else {
          if (assignment.role === "miner" && this.st.mineIdx < tiles.length && engineer.minesLeft > 0) {
            goalTile = goalTile;
          } else {
            const tx = critical ? (side === 0 ? hill.x - 3 : hill.x + hill.w + 2) : (side === 0 ? hill.x - 2 : hill.x + hill.w + 1);
            const ty = hill.y + 1 + (me.units.indexOf(u) % 2);
            goalTile = { tx, ty };
            if (critical && u.hp < 0.5 * u.maxHp) {
              goalTile.tx = side === 0 ? hill.x - 4 : hill.x + hill.w + 3;
            }
            if (!this.pass(obs, goalTile.tx, goalTile.ty)) {
              goalTile = ownEntry;
            }
          }
        }
      }

      if (critical && foeCap < 300 && !u.air) {
        let nm = null;
        for (const e of enemies) { if (e.kind === "mbt" && !e.air && (!nm || this.d2(u, e) < this.d2(u, nm))) nm = e; }
        if (nm && this.d2(u, nm) < 6.8) {
          const vx = u.x - nm.x; const vy = u.y - nm.y; const L = Math.hypot(vx, vy) || 1;
          const kt = { tx: Math.max(0, Math.min(map.w - 1, Math.floor(nm.x + vx / L * 6.8))), ty: Math.max(0, Math.min(map.h - 1, Math.floor(nm.y + vy / L * 6.8))) };
          if (this.pass(obs, kt.tx, kt.ty)) goalTile = kt;
        }
      }
      this.moveTo(obs, u, goalTile, orders);
      if (u.kind === "mbt") {
        if (focus && this.d2(u, focus) <= rules.kinds[u.kind].range) {
          this.shoot(obs, u, focus, orders);
        }
        if (this.st.arty && screen && screen === u && this.d2(u, this.st.arty) <= rules.kinds[u.kind].range) {
          const visibleArty = enemies.find(e => e.kind === "artillery");
          if (visibleArty && this.d2(u, visibleArty) <= rules.kinds[u.kind].range) {
            this.shoot(obs, u, visibleArty, orders);
          }
        }
      } else if (u.kind === "aa") {
        if (focus && this.d2(u, focus) <= rules.kinds[u.kind].range) {
          this.shoot(obs, u, focus, orders);
        }
        const visibleArty = enemies.find(e => e.kind === "artillery");
        if (visibleArty && this.d2(u, visibleArty) <= 7) {
          this.shoot(obs, u, visibleArty, orders);
        }
      } else if (u.kind === "engineer") {
        if (focus && this.d2(u, focus) <= rules.kinds[u.kind].range) {
          this.shoot(obs, u, focus, orders);
        }
        const lt = this.pickLight(obs, u);
        if (lt && (lt.hp <= 25 || !focus || focus.air)) {
          this.shoot(obs, u, lt, orders);
        }
      } else {
        const lt = this.pickLight(obs, u);
        if (lt && (lt.hp <= 25 || !focus || focus.air)) {
          this.shoot(obs, u, lt, orders);
        } else {
          this.shoot(obs, u, focus, orders);
        }
      }

      if (u.kind === "engineer") {
        const mg = goalTile;
        if (mg && u.minesLeft > 0 && obs.tick - this.st.lastMine >= 25 && this.d2(u, {x: mg.tx+0.5, y: mg.ty+0.5}) < 0.7 && !obs.myMines.some(m => m.x === mg.tx && m.y === mg.ty)) {
          orders.push({ id: u.id, mine: true });
          this.st.lastMine = obs.tick;
          this.st.mineIdx++;
        }
        if (u.minesLeft > 0 && u.hp < 0.4 * u.maxHp && obs.tick - this.st.lastMine >= 25 && !obs.myMines.some(m => m.x === Math.floor(u.x) && m.y === Math.floor(u.y))) {
          orders.push({ id: u.id, mine: true });
          this.st.lastMine = obs.tick;
        }
      }

      if (ourCap >= 500 && foeCap < 400 && !inZoneEnemy.length && u.kind === "engineer") {
        if (this.st.mineIdx >= 2) {
          goalTile = centreTile;
        }
      }
    }
    return orders;
  }
};
