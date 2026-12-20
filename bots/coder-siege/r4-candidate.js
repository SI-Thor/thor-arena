const controller = {
  hello(h) {
    this.st = { per: {}, passGrid: null, lastSeen: {}, focusId: null, prevFoeCap: 0, denyIdx: 0, ringTile: null, contestedTicks: 0 };
  },

  draft(h) {
    return ["mbt", "scout", "mbt", "artillery"];
  },

  d2(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  },

  pass(obs, tx, ty) {
    if (this.st.passGrid === null) {
      this.st.passGrid = new Uint8Array(obs.map.w * obs.map.h);
      for (let y = 0; y < obs.map.h; y++) {
        for (let x = 0; x < obs.map.w; x++) {
          this.st.passGrid[y * obs.map.w + x] = obs.rules.terrainSpeed[obs.map.terrain[y][x]] > 0 ? 1 : 0;
        }
      }
    }
    return tx >= 0 && tx < obs.map.w && ty >= 0 && ty < obs.map.h && this.st.passGrid[ty * obs.map.w + tx] > 0;
  },

  zoneTiles(obs) {
    const tiles = [];
    const hill = obs.hill;
    for (let ty = hill.y; ty < hill.y + hill.h; ty++) {
      for (let tx = hill.x; tx < hill.x + hill.w; tx++) {
        if (this.pass(obs, tx, ty)) {
          tiles.push({ tx, ty, x: tx + 0.5, y: ty + 0.5 });
        }
      }
    }
    return tiles.length > 0 ? tiles : [{ tx: hill.x + 1, ty: hill.y + 1, x: hill.x + 1.5, y: hill.y + 1.5 }];
  },

  bfs(obs, sx, sy, gx, gy) {
    const map = obs.map;
    const queue = new Int32Array(map.w * map.h * 2);
    const parent = new Int32Array(map.w * map.h);
    let head = 0;
    let tail = 0;
    const visited = new Uint8Array(map.w * map.h);
    const dx = [0, 1, 0, -1];
    const dy = [1, 0, -1, 0];

    const push = (x, y) => {
      const idx = y * map.w + x;
      if (visited[idx]) return;
      visited[idx] = 1;
      queue[tail++] = x;
      queue[tail++] = y;
    };

    const pop = () => {
      const x = queue[head++];
      const y = queue[head++];
      return { x, y };
    };

    push(sx, sy);
    parent[sy * map.w + sx] = -1;

    while (head < tail) {
      const cur = pop();
      if (cur.x === gx && cur.y === gy) break;
      for (let i = 0; i < 4; i++) {
        const nx = cur.x + dx[i];
        const ny = cur.y + dy[i];
        if (this.pass(obs, nx, ny)) {
          const idx = ny * map.w + nx;
          if (!visited[idx]) {
            visited[idx] = 1;
            parent[ny * map.w + nx] = cur.x + cur.y * map.w;
            queue[tail++] = nx;
            queue[tail++] = ny;
          }
        }
      }
    }

    const path = [];
    const start = sy * map.w + sx;
    let cur = gy * map.w + gx;
    if (cur !== start && parent[cur] === -1) return [];
    while (cur !== start) {
      path.push({ x: (cur % map.w) + 0.5, y: Math.floor(cur / map.w) + 0.5 });
      cur = parent[cur];
      if (cur === -1) break;
    }
    return path.reverse();
  },

  moveTo(obs, u, goalTile, orders) {
    if (!goalTile) {
      orders.push({ id: u.id, hold: true });
      return;
    }
    const st = this.st.per[u.id] || (this.st.per[u.id] = { path: [], wp: 0, goalTile: null, lastPath: -99, stableGoal: null });
    const dist = this.d2(u, { x: goalTile.tx + 0.5, y: goalTile.ty + 0.5 });
    const goalKey = `${goalTile.tx}-${goalTile.ty}`;
    const sameGoal = st.goalTile && st.goalTile.tx === goalTile.tx && st.goalTile.ty === goalTile.ty;
    
    if (!st.path.length || !st.goalTile || 
        (Math.abs(st.goalTile.tx - goalTile.tx) >= 2 || Math.abs(st.goalTile.ty - goalTile.ty) >= 2) || 
        obs.tick - st.lastPath >= 10) {
      st.path = this.bfs(obs, Math.floor(u.x), Math.floor(u.y), goalTile.tx, goalTile.ty);
      st.wp = 0;
      st.goalTile = goalTile;
      st.lastPath = obs.tick;
    } else if (u.kind === "scout" && (obs.tick - st.lastPath >= 8 || !sameGoal)) {
      st.path = this.bfs(obs, Math.floor(u.x), Math.floor(u.y), goalTile.tx, goalTile.ty);
      st.wp = 0;
      st.goalTile = goalTile;
      st.lastPath = obs.tick;
    }

    while (st.wp < st.path.length && this.d2(u, st.path[st.wp]) < 0.35) {
      st.wp++;
    }

    if (st.wp < st.path.length) {
      const target = st.path[st.wp];
      orders.push({ id: u.id, move: [target.x, target.y] });
    } else {
      if (dist > 0.4) {
        orders.push({ id: u.id, move: [goalTile.tx + 0.5, goalTile.ty + 0.5] });
      } else {
        orders.push({ id: u.id, hold: true });
      }
    }
  },

  laneClear(obs, shooter, target) {
    const dx = target.x - shooter.x;
    const dy = target.y - shooter.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return true;
    const nx = dx / len;
    const ny = dy / len;
    const segment = (t) => ({ x: shooter.x + t * dx, y: shooter.y + t * dy });
    const check = (t) => {
      const p = segment(t);
      for (const f of obs.me.units) {
        if (f.id === shooter.id || f.air) continue;
        const d = this.d2(f, p);
        if (d < 0.6) return false;
      }
      return true;
    };

    const step = 0.05;
    for (let t = 0.05; t < 0.95; t += step) {
      if (!check(t)) return false;
    }
    return true;
  },

  shoot(obs, u, target, orders) {
    if (!target) return;
    const range = obs.rules.kinds[u.kind].range;
    if (this.d2(u, target) <= range && this.laneClear(obs, u, target)) {
      orders.push({ id: u.id, fire: target.id });
    }
  },

  splashDamage(obs, unit, tile) {
    const dist = this.d2(unit, tile);
    if (dist <= 0.6) return 22;
    if (dist <= 1.5) return 11;
    return 0;
  },

  pickFocus(obs) {
    const inZone = (u) => u.x >= obs.hill.x && u.x < obs.hill.x + obs.hill.w && u.y >= obs.hill.y && u.y < obs.hill.y + obs.hill.h;
    const ground = (u) => !u.air;
    const center = { x: obs.hill.x + obs.hill.w / 2, y: obs.hill.y + obs.hill.h / 2 };
    const pool1 = [];
    const pool2 = [];
    const pool3 = [];
    const pool4 = [];

    for (const e of obs.enemies) {
      if (ground(e)) {
        if (inZone(e)) {
          pool1.push(e);
        } else if (this.d2(e, center) < 9) {
          pool2.push(e);
        } else {
          pool3.push(e);
        }
      } else {
        pool4.push(e);
      }
    }

    const pool = pool1.length ? pool1 : (pool2.length ? pool2 : (pool3.length ? pool3 : pool4));
    if (pool.length === 0) return null;

    let min = pool[0];
    for (const u of pool) {
      const armour = obs.rules.kinds[u.kind].armour;
      const effectiveHp = u.hp * (armour === "heavy" ? 1.0 : 0.8);
      const minEffectiveHp = min.hp * (obs.rules.kinds[min.kind].armour === "heavy" ? 1.0 : 0.8);
      if (effectiveHp < minEffectiveHp) min = u;
    }
    return min;
  },

  stickyFocus(obs) {
    const focusId = this.st.focusId;
    if (!focusId) return this.pickFocus(obs);
    const focus = obs.enemies.find(e => e.id === focusId);
    if (focus && !focus.air) return focus;
    const newFocus = this.pickFocus(obs);
    this.st.focusId = newFocus ? newFocus.id : null;
    return newFocus;
  },

  tick(obs) {
    if (!this.st) this.hello({});
    const orders = [];
    const st = this.st;
    const side = obs.side;
    const me = obs.me;
    const enemies = obs.enemies;
    const map = obs.map;
    const rules = obs.rules;
    const hill = obs.hill;

    if (st.passGrid === null) {
      st.passGrid = new Uint8Array(map.w * map.h);
      for (let y = 0; y < map.h; y++) {
        for (let x = 0; x < map.w; x++) {
          st.passGrid[y * map.w + x] = rules.terrainSpeed[map.terrain[y][x]] > 0 ? 1 : 0;
        }
      }
    }

    const centre = { x: hill.x + hill.w / 2, y: hill.y + hill.h / 2 };
    const tiles = this.zoneTiles(obs);
    if (!tiles.length) tiles.push({tx: hill.x+1, ty: hill.y+1, x: hill.x+1.5, y: hill.y+1.5});
    const ownTx = side === 0 ? hill.x : hill.x + hill.w - 1;
    let maxFrontDist = 0;
    for (const t of tiles) {
      const dist = Math.abs(t.tx - ownTx);
      if (dist > maxFrontDist) maxFrontDist = dist;
    }
    let centreTile = tiles[0];
    let minDist = this.d2(tiles[0], centre);
    for (const t of tiles) {
      const d = this.d2(t, centre);
      if (d < minDist) {
        minDist = d;
        centreTile = t;
      }
    }

    let frontCentre = centreTile;
    let backCentre = centreTile;
    for (const t of tiles) {
      const dist = Math.abs(t.tx - ownTx);
      if (dist === maxFrontDist) {
        const dy = Math.abs(t.y - (hill.y + 1.5));
        if (frontCentre === centreTile || dy < Math.abs(frontCentre.y - (hill.y + 1.5))) {
          frontCentre = t;
        }
      }
      if (t.tx === ownTx) {
        const dy = Math.abs(t.y - (hill.y + 1.5));
        if (backCentre === centreTile || dy < Math.abs(backCentre.y - (hill.y + 1.5))) {
          backCentre = t;
        }
      }
    }

    for (const e of enemies) {
      const prev = st.lastSeen[e.id];
      st.lastSeen[e.id] = { x: e.x, y: e.y, vx: prev ? e.x - prev.x : 0, vy: prev ? e.y - prev.y : 0, tick: obs.tick };
    }

    const mbts = me.units.filter(u => u.kind === "mbt");
    const gun = me.units.find(u => u.kind === "artillery");
    const runner = me.units.find(u => u.kind === "scout");
    const anchor = mbts[0];
    const screen = mbts[1];

    const focus = this.stickyFocus(obs);
    const inZ = (u) => u.x >= hill.x && u.x < hill.x + hill.w && u.y >= hill.y && u.y < hill.y + hill.h;

    let capIn = 0;
    for (const u of me.units) {
      if (!u.air && inZ(u)) capIn++;
    }

    const lead = hill.capture[side] - hill.capture[1 - side];
    const ourCap = hill.capture[side];
    const foeCap = hill.capture[1 - side];

    if (st.ringTile === null) {
      const rx = side === 0 ? centre.x - 6.0 : centre.x + 6.0;
      const ry = centre.y;
      let tx = Math.floor(rx);
      let ty = Math.floor(ry);
      tx = Math.max(0, Math.min(map.w - 1, tx));
      ty = Math.max(0, Math.min(map.h - 1, ty));
      if (!this.pass(obs, tx, ty)) {
        let found = false;
        for (let r = 1; r <= 3 && !found; r++) {
          for (let dx = -r; dx <= r && !found; dx++) {
            for (let dy = -r; dy <= r && !found; dy++) {
              if (Math.abs(dx) === r || Math.abs(dy) === r) {
                const nx = tx + dx;
                const ny = ty + dy;
                if (this.pass(obs, nx, ny)) {
                  tx = nx;
                  ty = ny;
                  found = true;
                  break;
                }
              }
            }
          }
        }
      }
      st.ringTile = { tx, ty, x: tx + 0.5, y: ty + 0.5 };
    }

    if (runner) {
      let goal = null;
      if (!inZ(runner) && obs.tick < 130) {
        const ownEntry = tiles.filter(t => t.tx === ownTx).sort((a, b) => Math.abs(a.y - centre.y) - Math.abs(b.y - centre.y))[0];
        goal = ownEntry || centreTile;
      } else {
        let maxDist = -1;
        let bestTile = null;
        for (const t of tiles) {
          let minDist = Infinity;
          for (const e of enemies) {
            if (!e.air) {
              const d = this.d2(t, e);
              if (d < minDist) minDist = d;
            }
          }
          if (minDist > maxDist) {
            maxDist = minDist;
            bestTile = t;
          }
        }
        if (bestTile) {
          goal = bestTile;
        } else {
          goal = centreTile;
        }
      }
      this.moveTo(obs, runner, goal, orders);
    }

    if (anchor) {
      let goal = null;
      let foeIn = 0;
      for (const e of enemies) {
        if (!e.air && inZ(e)) foeIn++;
      }
      if (capIn > 0) {
        if (foeIn <= 2) {
          let minDist = Infinity;
          let bestTile = null;
          for (const t of tiles) {
            if (Math.abs(t.tx - ownTx) >= 2) {
              const dist = Math.abs(t.y - (hill.y + 1.5));
              if (dist < minDist) {
                minDist = dist;
                bestTile = t;
              }
            }
          }
          goal = bestTile || centreTile;
        } else {
          let minDist = Infinity;
          let bestTile = null;
          for (const t of tiles) {
            if (t.tx === ownTx) {
              const dist = Math.abs(t.y - (hill.y + 1.5));
              if (dist < minDist) {
                minDist = dist;
                bestTile = t;
              }
            }
          }
          goal = bestTile || centreTile;
        }
      } else {
        goal = centreTile;
      }
      this.moveTo(obs, anchor, goal, orders);
    }

    if (screen) {
      let goal = null;
      let foeIn = 0;
      for (const e of enemies) {
        if (!e.air && inZ(e)) foeIn++;
      }
      if (capIn > 0) {
        if (foeIn <= 2) {
          let maxDist = -1;
          let bestTile = null;
          for (const t of tiles) {
            if (Math.abs(t.tx - ownTx) >= 2) {
              const dist = Math.abs(t.y - (hill.y + 1.5));
              if (dist > maxDist) {
                maxDist = dist;
                bestTile = t;
              }
            }
          }
          goal = bestTile || centreTile;
        } else {
          let maxDist = -1;
          let bestTile = null;
          for (const t of tiles) {
            if (t.tx === ownTx) {
              const dist = Math.abs(t.y - (hill.y + 1.5));
              if (dist > maxDist) {
                maxDist = dist;
                bestTile = t;
              }
            }
          }
          goal = bestTile || centreTile;
        }
      } else {
        goal = centreTile;
      }
      this.moveTo(obs, screen, goal, orders);
    }

    for (const u of me.units) {
      if (u.kind === "mbt") {
        const hp = u.hp;
        const maxHp = rules.kinds[u.kind].hp;
        const inZone = u.x >= hill.x && u.x < hill.x + hill.w && u.y >= hill.y && u.y < hill.y + hill.h;
        if (inZone && hp < maxHp * 0.25 && capIn >= 3 && lead > 150 && obs.tick < 4000) {
        } else if (inZone && hp < maxHp * 0.4 && capIn >= 2) {
          this.moveTo(obs, u, backCentre, orders);
        } else if (foeCap >= 800 && capIn === 0 && (anchor || screen)) {
          this.moveTo(obs, u, centreTile, orders);
        } else if (ourCap >= 850) {
          if (u === screen) {
            this.moveTo(obs, u, frontCentre, orders);
          }
        } else {
          const tgt = focus;
          if (tgt && !tgt.air) {
            const dd = this.d2(u, tgt);
            if (dd > 2.3 && dd <= 3.07) {
              const dx = centre.x - tgt.x;
              const dy = centre.y - tgt.y;
              const len = Math.hypot(dx, dy);
              if (len > 0) {
                const nx = dx / len;
                const ny = dy / len;
                const tx = Math.floor(tgt.x + nx * 5.2);
                const ty = Math.floor(tgt.y + ny * 5.2);
                const clampedX = Math.max(hill.x - 3, Math.min(hill.x + hill.w + 3, tx));
                const clampedY = Math.max(hill.y - 2, Math.min(hill.y + hill.h + 2, ty));
                if (this.pass(obs, clampedX, clampedY)) {
                  const goal = { tx: clampedX, ty: clampedY, x: clampedX + 0.5, y: clampedY + 0.5 };
                  this.moveTo(obs, u, goal, orders);
                }
              }
            }
          }
        }
        if (focus) {
          this.shoot(obs, u, focus, orders);
        }
      }
    }

    if (gun) {
      const goal = (e) => {
        const dx = centre.x - e.x;
        const dy = centre.y - e.y;
        const len = Math.hypot(dx, dy);
        if (len > 0) {
          const nx = dx / len;
          const ny = dy / len;
          const tx = Math.floor(e.x + nx * 5.0);
          const ty = Math.floor(e.y + ny * 5.0);
          const clampedX = Math.max(hill.x - 3, Math.min(hill.x + hill.w + 3, tx));
          const clampedY = Math.max(hill.y - 2, Math.min(hill.y + hill.h + 2, ty));
          if (this.pass(obs, clampedX, clampedY)) {
            return { tx: clampedX, ty: clampedY, x: clampedX + 0.5, y: clampedY + 0.5 };
          }
        }
        return st.ringTile;
      };

      if (gun.cooldown <= 0) {
        let bestScore = -Infinity;
        let bestTile = null;
        const visibleEnemies = enemies.filter(e => !e.air);
        if (visibleEnemies.length > 0) {
          for (const e of visibleEnemies) {
            const ls = st.lastSeen[e.id];
            if (!ls) continue;
            let ox = 0;
            let oy = 0;
            if (ls) {
              ox = ls.vx * Math.round(this.d2(gun, e));
              oy = ls.vy * Math.round(this.d2(gun, e));
              const hyp = Math.hypot(ox, oy);
              if (hyp > 1.5) {
                ox = (ox / hyp) * 1.5;
                oy = (oy / hyp) * 1.5;
              }
            }
            const predicted = { x: e.x + ox, y: e.y + oy };
            const neighbours = [
              { x: predicted.x, y: predicted.y - 1 },
              { x: predicted.x, y: predicted.y + 1 },
              { x: predicted.x - 1, y: predicted.y },
              { x: predicted.x + 1, y: predicted.y }
            ];
            for (const n of neighbours) {
              const tile = { x: Math.floor(n.x), y: Math.floor(n.y) };
              const dist = this.d2(gun, { x: tile.x + 0.5, y: tile.y + 0.5 });
              if (dist >= 4 && dist <= 11) {
                let score = 0;
                for (const e2 of visibleEnemies) {
                  const ls2 = st.lastSeen[e2.id];
                  if (!ls2) continue;
                  let ox2 = 0;
                  let oy2 = 0;
                  if (ls2) {
                    ox2 = ls2.vx * Math.round(this.d2(gun, e2));
                    oy2 = ls2.vy * Math.round(this.d2(gun, e2));
                    const hyp2 = Math.hypot(ox2, oy2);
                    if (hyp2 > 1.5) {
                      ox2 = (ox2 / hyp2) * 1.5;
                      oy2 = (oy2 / hyp2) * 1.5;
                    }
                  }
                  const predicted2 = { x: e2.x + ox2, y: e2.y + oy2 };
                  score += this.splashDamage(obs, predicted2, { x: tile.x + 0.5, y: tile.y + 0.5 });
                }
                for (const f of me.units) {
                  if (f.id === gun.id || f.air) continue;
                  score -= 1.3 * this.splashDamage(obs, f, { x: tile.x + 0.5, y: tile.y + 0.5 });
                }
                if (score > bestScore) {
                  bestScore = score;
                  bestTile = tile;
                }
              }
            }
          }
        }
        if (bestTile && bestScore > 0) {
          orders.push({ id: gun.id, fireAt: [bestTile.x, bestTile.y] });
        } else {
          let retreat = { tx: side === 0 ? 1 : map.w - 2, ty: Math.floor(gun.y), x: side === 0 ? 1.5 : map.w - 2.5, y: gun.y };
          let candidates = enemies.filter(e => !e.air && this.d2(gun, e) < 5);
          if (candidates.length > 0) {
            this.moveTo(obs, gun, retreat, orders);
          } else {
            this.moveTo(obs, gun, st.ringTile, orders);
          }
        }
      } else {
        let retreat = { tx: side === 0 ? 1 : map.w - 2, ty: Math.floor(gun.y), x: side === 0 ? 1.5 : map.w - 2.5, y: gun.y };
        let candidates = enemies.filter(e => !e.air && this.d2(gun, e) < 5);
        if (candidates.length > 0) {
          this.moveTo(obs, gun, retreat, orders);
        } else {
          this.moveTo(obs, gun, st.ringTile, orders);
        }
      }
    }

    const contested = (capIn > 0 && enemies.some(e => !e.air && inZ(e)));
    st.contestedTicks = contested ? st.contestedTicks + 1 : 0;

    if (obs.tick >= 4000) {
      if (lead < 0) {
        for (const u of me.units) {
          if (u.kind === "mbt" || u.kind === "scout") {
            this.moveTo(obs, u, centreTile, orders);
          }
        }
      } else {
        for (const u of me.units) {
          if (u.kind === "mbt" || u.kind === "scout") {
            if (u.hp < 0.15 * rules.kinds[u.kind].hp) {
              this.moveTo(obs, u, centreTile, orders);
            }
          }
        }
      }
    }

    if (obs.tick < 400 && foeCap > st.prevFoeCap && capIn === 0 && gun && !gun.cooldown && !focus) {
      const denyTiles = tiles.sort((a, b) => Math.abs(b.tx - ownTx) - Math.abs(a.tx - ownTx));
      const deny = denyTiles[st.denyIdx % denyTiles.length];
      st.denyIdx++;
      orders.push({ id: gun.id, fireAt: [deny.tx, deny.ty] });
    }

    if (obs.tick < 400 && foeCap >= 60 && capIn === 0 && gun && !gun.cooldown && !focus) {
      const denyTiles = tiles.sort((a, b) => Math.abs(b.tx - ownTx) - Math.abs(a.tx - ownTx));
      const deny = denyTiles[st.denyIdx % denyTiles.length];
      st.denyIdx++;
      orders.push({ id: gun.id, fireAt: [deny.tx, deny.ty] });
    }

    if (gun && gun.cooldown <= 0 && st.contestedTicks >= 80 && capIn > 0) {
      let maxDist = -1;
      let maxTile = null;
      for (const t of tiles) {
        let minDist = Infinity;
        for (const f of me.units) {
          if (f.id === gun.id || f.air) continue;
          const d = this.d2(t, f);
          if (d < minDist) minDist = d;
        }
        if (minDist >= 1.6 && minDist > maxDist) {
          maxDist = minDist;
          maxTile = t;
        }
      }
      if (maxTile) {
        const denyTiles = tiles.filter(t => this.d2(t, maxTile) <= 0.5);
        const deny = denyTiles[st.denyIdx % denyTiles.length];
        st.denyIdx++;
        orders.push({ id: gun.id, fireAt: [deny.tx, deny.ty] });
      }
    }

    if (focus && focus.hp <= 30) {
      for (const u of me.units) {
        if (u.kind !== "artillery" && u.kind !== "scout" && u.kind !== "mbt") continue;
        const range = rules.kinds[u.kind].range;
        if (this.d2(u, focus) <= range) {
          this.shoot(obs, u, focus, orders);
        }
      }
    }

    st.prevFoeCap = foeCap;
    return orders;
  }
};
