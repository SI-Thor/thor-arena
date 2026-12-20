const controller = {
  hello(h) {
    this.st = { per: {}, passGrid: null, lastSeen: {}, focusId: null, prevFoeCap: 0, denyIdx: 0, ringTile: null };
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
    const st = this.st.per[u.id] || (this.st.per[u.id] = { path: [], wp: 0, goalTile: null, lastPath: -99 });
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
      if (u.hp < min.hp) min = u;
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
    let threat = null;
    for (const e of enemies) {
      if (!e.air && this.d2(e, centre) < 9 && !inZ(e)) {
        if (!threat || e.hp < threat.hp) threat = e;
      }
    }

    let capIn = 0;
    for (const u of me.units) {
      if (!u.air && inZ(u)) capIn++;
    }

    const lead = hill.capture[side] - hill.capture[1 - side];
    const ourCap = hill.capture[side];
    const foeCap = hill.capture[1 - side];

    if (st.ringTile === null) {
      const rx = side === 0 ? centre.x - 8.5 : centre.x + 8.5;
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
      if (!inZ(runner)) {
        const ownEntry = tiles.filter(t => t.tx === ownTx).sort((a, b) => Math.abs(a.y - centre.y) - Math.abs(b.y - centre.y))[0];
        goal = ownEntry || centreTile;
      } else {
        goal = centreTile;
      }
      this.moveTo(obs, runner, goal, orders);
    }

    if (anchor) {
      let goal = frontCentre;
      if (threat && (threat.kind === "artillery" || !anchor || this.d2(threat, anchor) > 6.5) && ourCap < 800) {
        const dx = centre.x - threat.x;
        const dy = centre.y - threat.y;
        const len = Math.hypot(dx, dy);
        if (len > 0) {
          const nx = dx / len;
          const ny = dy / len;
          const tx = Math.floor(threat.x + nx * 5.0);
          const ty = Math.floor(threat.y + ny * 5.0);
          const clampedX = Math.max(hill.x - 3, Math.min(hill.x + hill.w + 3, tx));
          const clampedY = Math.max(hill.y - 2, Math.min(hill.y + hill.h + 2, ty));
          if (this.pass(obs, clampedX, clampedY)) {
            goal = { tx: clampedX, ty: clampedY, x: clampedX + 0.5, y: clampedY + 0.5 };
          }
        }
      }
      this.moveTo(obs, anchor, goal, orders);
    }

    if (screen) {
      let goal = frontCentre;
      if (threat && (threat.kind === "artillery" || !anchor || this.d2(threat, anchor) > 6.5) && ourCap < 800) {
        const dx = centre.x - threat.x;
        const dy = centre.y - threat.y;
        const len = Math.hypot(dx, dy);
        if (len > 0) {
          const nx = dx / len;
          const ny = dy / len;
          const tx = Math.floor(threat.x + nx * 5.0);
          const ty = Math.floor(threat.y + ny * 5.0);
          const clampedX = Math.max(hill.x - 3, Math.min(hill.x + hill.w + 3, tx));
          const clampedY = Math.max(hill.y - 2, Math.min(hill.y + hill.h + 2, ty));
          if (this.pass(obs, clampedX, clampedY)) {
            goal = { tx: clampedX, ty: clampedY, x: clampedX + 0.5, y: clampedY + 0.5 };
          }
        }
      } else {
        const enemyInZone = enemies.find(e => !e.air && inZ(e));
        if (enemyInZone && !inZ(screen) && this.d2(screen, centre) <= 9) {
          const ty = enemyInZone.y;
          const minDist = tiles.reduce((min, t) => {
            const dist = Math.abs(t.x - ownTx);
            return dist < min ? dist : min;
          }, Infinity);
          const column = tiles.filter(t => Math.abs(t.x - ownTx) === minDist);
          if (column.length > 0) {
            const closest = column.reduce((min, t) => {
              const dist = Math.abs(t.y - ty);
              return dist < min.dist ? { dist, tile: t } : min;
            }, { dist: Infinity, tile: null });
            goal = closest.tile;
          }
        } else {
          const ty = threat ? threat.y : centre.y;
          const minDist = tiles.reduce((min, t) => {
            const dist = Math.abs(t.x - ownTx);
            return dist < min ? dist : min;
          }, Infinity);
          const column = tiles.filter(t => Math.abs(t.x - ownTx) === minDist);
          if (column.length > 0) {
            const closest = column.reduce((min, t) => {
              const dist = Math.abs(t.y - ty);
              return dist < min.dist ? { dist, tile: t } : min;
            }, { dist: Infinity, tile: null });
            goal = closest.tile;
          }
        }
      }
      this.moveTo(obs, screen, goal, orders);
    }

    for (const u of me.units) {
      if (u.kind === "mbt") {
        const hp = u.hp;
        const maxHp = rules.kinds[u.kind].hp;
        const inZone = u.x >= hill.x && u.x < hill.x + hill.w && u.y >= hill.y && u.y < hill.y + hill.h;
        if (inZone && hp < maxHp * 0.25 && capIn >= 3 && lead > 150) {
          const retreat = { tx: side === 0 ? 1 : map.w - 2, ty: Math.floor(u.y), x: side === 0 ? 1.5 : map.w - 2.5, y: u.y };
          this.moveTo(obs, u, retreat, orders);
        } else if (inZone && hp < maxHp * 0.4 && capIn >= 2) {
          this.moveTo(obs, u, backCentre, orders);
        } else if (foeCap >= 800 && capIn === 0 && (anchor || screen)) {
          this.moveTo(obs, u, centreTile, orders);
        } else if (ourCap >= 850) {
          if (u === screen) {
            this.moveTo(obs, u, frontCentre, orders);
          }
        } else {
          const tgt = threat || focus;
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

      let retreat = { tx: side === 0 ? 1 : map.w - 2, ty: Math.floor(gun.y), x: side === 0 ? 1.5 : map.w - 2.5, y: gun.y };
      let candidates = enemies.filter(e => !e.air && this.d2(gun, e) < 5);
      if (candidates.length > 0) {
        this.moveTo(obs, gun, retreat, orders);
      } else {
        this.moveTo(obs, gun, st.ringTile, orders);
      }

      if (gun.cooldown <= 0) {
        let target = null;
        let best = Infinity;
        let targetKind = null;
        let predicted = null;

        const addCandidate = (e, priority) => {
          const d = this.d2(gun, e);
          if (d >= 4 && d <= 11) {
            const ls = st.lastSeen[e.id];
            let ox = 0;
            let oy = 0;
            if (ls) {
              ox = ls.vx * d * 1.5;
              oy = ls.vy * d * 1.5;
              const hyp = Math.hypot(ox, oy);
              if (hyp > 2) {
                ox = (ox / hyp) * 2;
                oy = (oy / hyp) * 2;
              }
            }
            const tx = Math.floor(e.x + ox);
            const ty = Math.floor(e.y + oy);
            const clampedX = Math.max(0, Math.min(map.w - 1, tx));
            const clampedY = Math.max(0, Math.min(map.h - 1, ty));
            const dist = this.d2(gun, { x: clampedX + 0.5, y: clampedY + 0.5 });
            if (dist >= 4 && dist <= 11) {
              const safe = !me.units.some(f => f.id !== gun.id && this.d2(f, { x: clampedX + 0.5, y: clampedY + 0.5 }) < 1.8);
              if (safe || (priority === 1 || priority === 2) && e.hp < 30 && me.units.some(f => f.id !== gun.id && f.hp > 60)) {
                if (dist < best) {
                  best = dist;
                  target = { x: clampedX, y: clampedY };
                  targetKind = priority;
                }
              }
            }
          }
        };

        for (const e of enemies) {
          if (!e.air) {
            if (inZ(e)) {
              addCandidate(e, 1);
            } else {
              const d = this.d2(gun, e);
              if (d >= 4 && d <= 11) {
                addCandidate(e, 2);
              }
            }
          }
        }

        if (target === null) {
          for (const e of enemies) {
            if (!e.air) {
              const ls = st.lastSeen[e.id];
              if (ls && ls.tick > obs.tick - 120) {
                const tx = Math.floor(ls.x);
                const ty = Math.floor(ls.y);
                const clampedX = Math.max(0, Math.min(map.w - 1, tx));
                const clampedY = Math.max(0, Math.min(map.h - 1, ty));
                const dist = this.d2(gun, { x: clampedX + 0.5, y: clampedY + 0.5 });
                if (dist >= 4 && dist <= 11) {
                  const safe = !me.units.some(f => f.id !== gun.id && this.d2(f, { x: clampedX + 0.5, y: clampedY + 0.5 }) < 1.8);
                  if (safe || (targetKind === 1 || targetKind === 2) && e.hp < 30 && me.units.some(f => f.id !== gun.id && f.hp > 60)) {
                    if (dist < best) {
                      best = dist;
                      target = { x: clampedX, y: clampedY };
                    }
                  }
                }
              }
            }
          }
        }

        if (target === null && foeCap > st.prevFoeCap && capIn === 0) {
          const denyTiles = tiles.sort((a, b) => Math.abs(b.tx - ownTx) - Math.abs(a.tx - ownTx));
          const deny = denyTiles[st.denyIdx % denyTiles.length];
          st.denyIdx++;
          target = { x: deny.tx, y: deny.ty };
        }

        if (target) {
          const tx = target.x;
          const ty = target.y;
          const d = this.d2(gun, { x: tx + 0.5, y: ty + 0.5 });
          if (d >= 4 && d <= 11) {
            orders.push({ id: gun.id, fireAt: [tx, ty] });
          }
        }
      }
    }

    st.prevFoeCap = foeCap;
    return orders;
  }
};
