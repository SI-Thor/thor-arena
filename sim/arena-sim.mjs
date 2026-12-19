// Thor Arena simulator core — deterministic, seeded, no I/O, no clock.
// runMatch(ctrlA, ctrlB, opts) plays a full match and returns the result plus
// a JSONL replay (header + per-tick orders and state hashes + footer).
// verifyReplay(replayText) re-simulates from the recorded orders and checks
// every per-tick hash — a replay that verifies is the whole game, provably.

import { createHash } from "node:crypto";
import {
  RULES_ID, SIM_VERSION, TICKS_PER_SECOND, MAX_TICKS, MAP_W, MAP_H, TERRAIN, KINDS,
  DRAFT_BUDGET, SQUAD_MIN, SQUAD_MAX, CAPTURE_TARGET, CAPTURE_PER_TICK,
  MINE_DAMAGE, MINE_STUN_TICKS, DEFAULT_DRAFT, damageMultiplier, publicRules,
} from "./rules.mjs";
import { generateMap, spawnPoints, mulberry32 } from "./maps.mjs";

const sha = (s) => createHash("sha256").update(s).digest("hex");
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function tileAt(map, x, y) {
  const tx = clamp(Math.floor(x), 0, MAP_W - 1), ty = clamp(Math.floor(y), 0, MAP_H - 1);
  return map[ty][tx];
}
function passableFor(map, x, y, air) {
  if (x < 0.2 || y < 0.2 || x > MAP_W - 0.2 || y > MAP_H - 0.2) return false;
  if (air) return true;
  return TERRAIN[tileAt(map, x, y)].speed > 0;
}

// Bresenham line of tiles between two points (for sight and direct fire).
function lineTiles(x0, y0, x1, y1) {
  const pts = [];
  let x = Math.floor(x0), y = Math.floor(y0);
  const ex = Math.floor(x1), ey = Math.floor(y1);
  const dx = Math.abs(ex - x), dy = Math.abs(ey - y);
  const sx = x < ex ? 1 : -1, sy = y < ey ? 1 : -1;
  let err = dx - dy;
  for (let guard = 0; guard < 200; guard++) {
    pts.push([x, y]);
    if (x === ex && y === ey) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
  }
  return pts;
}

function sightClear(map, a, b) {
  const pts = lineTiles(a.x, a.y, b.x, b.y);
  for (let i = 1; i < pts.length - 1; i++) if (TERRAIN[map[pts[i][1]][pts[i][0]]].blocksSight) return false;
  return true;
}

// First unit/building a direct shot from `from` toward `target` would strike.
function shotBlocker(map, units, from, target) {
  const pts = lineTiles(from.x, from.y, target.x, target.y);
  for (let i = 1; i < pts.length; i++) {
    const [tx, ty] = pts[i];
    if (TERRAIN[map[ty][tx]].blocksShot) return { building: true };
    for (const u of units) {
      if (!u.alive || u.id === from.id || u.air) continue;
      if (Math.floor(u.x) === tx && Math.floor(u.y) === ty) {
        if (u.id === target.id) return null; // clean hit on intended target
        return { unit: u }; // someone else in the lane — friendly fire
      }
    }
  }
  return null;
}

function validateDraft(draft) {
  if (!Array.isArray(draft)) return { ok: false, reason: "draft is not an array" };
  const kinds = draft.filter((k) => KINDS[k]);
  if (kinds.length !== draft.length) return { ok: false, reason: "unknown vehicle kind in draft" };
  if (kinds.length < SQUAD_MIN || kinds.length > SQUAD_MAX) return { ok: false, reason: `squad must be ${SQUAD_MIN}-${SQUAD_MAX} vehicles` };
  const cost = kinds.reduce((s, k) => s + KINDS[k].cost, 0);
  if (cost > DRAFT_BUDGET) return { ok: false, reason: `draft costs ${cost}, budget is ${DRAFT_BUDGET}` };
  return { ok: true, kinds, cost };
}

function makeUnit(id, side, kind, pos) {
  const k = KINDS[kind];
  return {
    id, side, kind, x: pos.x, y: pos.y, hp: k.hp, maxHp: k.hp, alive: true,
    air: k.air, cooldown: 0, stun: 0, target: null, minesLeft: k.mines ?? 0, mineCd: 0,
  };
}

function unitView(u) {
  return { id: u.id, kind: u.kind, x: +u.x.toFixed(3), y: +u.y.toFixed(3), hp: Math.ceil(u.hp), maxHp: u.maxHp, air: u.air };
}

export function createMatch({ seed = 1, family = "nature", drafts }) {
  const map = generateMap(seed, family);
  const rng = mulberry32(seed ^ 0x51ab3);
  const units = [];
  let nextId = 1;
  const diag = [0, 1].map(() => ({ moveTicks: 0, blockedTicks: 0, shots: 0, hits: 0, damage: 0, timeouts: 0, exceptions: 0, minesLaid: 0 }));
  for (let side = 0; side < 2; side++) {
    const pts = spawnPoints(side, drafts[side].length);
    drafts[side].forEach((kind, i) => units.push(makeUnit(nextId++, side, kind, pts[i])));
  }
  return {
    seed, family, map, rng, units, tick: 0, capture: [0, 0], mines: [], shells: [],
    events: [], diag, over: false, winner: null, reason: null,
    hillZone: { x: MAP_W / 2 - 2, y: MAP_H / 2 - 2, w: 4, h: 4 },
  };
}

function visibleEnemies(state, side) {
  const mine = state.units.filter((u) => u.alive && u.side === side);
  const out = [];
  for (const e of state.units) {
    if (!e.alive || e.side === side) continue;
    for (const u of mine) {
      if (dist(u, e) <= KINDS[u.kind].sight && sightClear(state.map, u, e)) { out.push(e); break; }
    }
  }
  return out;
}

export function observation(state, side) {
  const sideRng = mulberry32((state.seed ^ (side === 0 ? 0x1234 : 0x9876) ^ Math.imul(state.tick + 1, 2654435761)) >>> 0);
  return {
    tick: state.tick,
    side,
    rules: publicRules(),
    map: { w: MAP_W, h: MAP_H, terrain: state.map },
    hill: { ...state.hillZone, capture: [...state.capture], target: CAPTURE_TARGET },
    me: { units: state.units.filter((u) => u.alive && u.side === side).map((u) => ({ ...unitView(u), cooldown: u.cooldown, stun: u.stun, minesLeft: u.minesLeft })) },
    enemies: visibleEnemies(state, side).map(unitView),
    myMines: state.mines.filter((m) => m.side === side).map((m) => ({ x: m.x, y: m.y })),
    events: state.events.filter((e) => e.visibleTo === side || e.visibleTo === -1),
    rng: () => sideRng(),
  };
}

function applyOrders(state, side, orders) {
  if (!Array.isArray(orders)) return;
  const byId = new Map(state.units.map((u) => [u.id, u]));
  for (const o of orders.slice(0, 64)) {
    if (!o || typeof o !== "object") continue;
    const u = byId.get(o.id);
    if (!u || !u.alive || u.side !== side) continue;
    if (Array.isArray(o.move) && o.move.length === 2) {
      u.target = { x: clamp(+o.move[0] || 0, 0.5, MAP_W - 0.5), y: clamp(+o.move[1] || 0, 0.5, MAP_H - 0.5) };
    } else if (o.hold) u.target = null;
    if (o.mine && u.kind === "engineer" && u.minesLeft > 0 && u.mineCd <= 0 && u.stun <= 0) {
      state.mines.push({ x: Math.floor(u.x), y: Math.floor(u.y), side });
      u.minesLeft--; u.mineCd = KINDS.engineer.mineCooldown; state.diag[side].minesLaid++;
    }
    if (o.fire !== undefined || Array.isArray(o.fireAt)) tryFire(state, u, o);
  }
}

function tryFire(state, u, o) {
  const k = KINDS[u.kind];
  if (u.cooldown > 0 || u.stun > 0) return;
  const d = state.diag[u.side];
  if (k.indirect) {
    if (!Array.isArray(o.fireAt)) return;
    const tx = clamp(+o.fireAt[0] || 0, 0, MAP_W - 1), ty = clamp(+o.fireAt[1] || 0, 0, MAP_H - 1);
    const dd = Math.hypot(tx + 0.5 - u.x, ty + 0.5 - u.y);
    if (dd > k.range || dd < k.minRange) return;
    u.cooldown = k.cooldown; d.shots++;
    state.shells.push({ x: tx + 0.5, y: ty + 0.5, landTick: state.tick + Math.max(1, Math.round(dd)), side: u.side, kind: u.kind });
    state.events.push({ tick: state.tick, type: "shot", from: u.id, x: u.x, y: u.y, visibleTo: -1 });
    return;
  }
  const target = state.units.find((v) => v.id === o.fire && v.alive);
  if (!target) return;
  const dd = dist(u, target);
  if (dd > k.range || dd < k.minRange) return;
  const mult = damageMultiplier(u.kind, KINDS[target.kind].armour);
  if (mult <= 0) return;
  u.cooldown = k.cooldown; d.shots++;
  let victim = target;
  if (!target.air) {
    const blocker = shotBlocker(state.map, state.units, u, target);
    if (blocker?.building) { state.events.push({ tick: state.tick, type: "blockedShot", from: u.id, visibleTo: u.side }); return; }
    if (blocker?.unit) victim = blocker.unit;
  }
  const dmg = k.damage * damageMultiplier(u.kind, KINDS[victim.kind].armour);
  victim.hp -= dmg; d.hits++; if (victim.side !== u.side) d.damage += dmg;
  state.events.push({ tick: state.tick, type: "hit", from: u.id, to: victim.id, dmg: Math.round(dmg), x: victim.x, y: victim.y, visibleTo: -1 });
  if (victim.hp <= 0 && victim.alive) { victim.alive = false; state.events.push({ tick: state.tick, type: "death", id: victim.id, x: victim.x, y: victim.y, visibleTo: -1 }); }
}

function stepMovement(state, u) {
  if (!u.alive || !u.target || u.stun > 0) return;
  const k = KINDS[u.kind];
  const dx = u.target.x - u.x, dy = u.target.y - u.y;
  const dd = Math.hypot(dx, dy);
  if (dd < 0.15) { u.target = null; return; }
  const d = state.diag[u.side]; d.moveTicks++;
  const terrainSpeed = u.air ? 1 : TERRAIN[tileAt(state.map, u.x, u.y)].speed;
  const stepLen = (k.speed / TICKS_PER_SECOND) * Math.max(terrainSpeed, 0.15);
  const base = Math.atan2(dy, dx);
  const offsets = [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5, Math.PI];
  let moved = false;
  for (const off of offsets) {
    const nx = u.x + Math.cos(base + off) * Math.min(stepLen, dd);
    const ny = u.y + Math.sin(base + off) * Math.min(stepLen, dd);
    if (!passableFor(state.map, nx, ny, u.air)) continue;
    // congestion: do not stack onto a friendly ground unit
    if (!u.air && state.units.some((v) => v.alive && v.id !== u.id && !v.air && Math.hypot(v.x - nx, v.y - ny) < 0.55)) continue;
    u.x = nx; u.y = ny; moved = true; break;
  }
  if (!moved) d.blockedTicks++;
  // mines
  if (!u.air) {
    const ti = state.mines.findIndex((m) => m.side !== u.side && m.x === Math.floor(u.x) && m.y === Math.floor(u.y));
    if (ti >= 0) {
      state.mines.splice(ti, 1);
      u.hp -= MINE_DAMAGE; u.stun = MINE_STUN_TICKS;
      state.diag[1 - u.side].damage += MINE_DAMAGE;
      state.events.push({ tick: state.tick, type: "mine", id: u.id, x: u.x, y: u.y, visibleTo: -1 });
      if (u.hp <= 0 && u.alive) { u.alive = false; state.events.push({ tick: state.tick, type: "death", id: u.id, x: u.x, y: u.y, visibleTo: -1 }); }
    }
  }
}

function stepShells(state) {
  const k = KINDS.artillery;
  for (let i = state.shells.length - 1; i >= 0; i--) {
    const s = state.shells[i];
    if (s.landTick > state.tick) continue;
    state.shells.splice(i, 1);
    for (const u of state.units) {
      if (!u.alive || u.air) continue;
      const dd = Math.hypot(u.x - s.x, u.y - s.y);
      if (dd <= k.splash + 0.5) {
        const dmg = k.damage * damageMultiplier("artillery", KINDS[u.kind].armour) * (dd <= 0.6 ? 1 : 0.5);
        u.hp -= dmg; if (u.side !== s.side) state.diag[s.side].damage += dmg;
        state.events.push({ tick: state.tick, type: "hit", from: -1, to: u.id, dmg: Math.round(dmg), x: u.x, y: u.y, visibleTo: -1 });
        if (u.hp <= 0 && u.alive) { u.alive = false; state.events.push({ tick: state.tick, type: "death", id: u.id, x: u.x, y: u.y, visibleTo: -1 }); }
      }
    }
    state.events.push({ tick: state.tick, type: "splash", x: s.x, y: s.y, visibleTo: -1 });
  }
}

function stepSupport(state) {
  for (const u of state.units) {
    if (!u.alive || u.kind !== "support" || u.cooldown > 0 || u.stun > 0) continue;
    const ally = state.units.filter((v) => v.alive && v.side === u.side && v.id !== u.id && v.hp < v.maxHp && dist(u, v) <= KINDS.support.healRange)
      .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
    if (ally) { ally.hp = Math.min(ally.maxHp, ally.hp + KINDS.support.heal); u.cooldown = KINDS.support.cooldown; }
  }
}

export function stateHash(state) {
  const canon = state.units.map((u) => `${u.id}:${u.x.toFixed(3)},${u.y.toFixed(3)},${u.hp.toFixed(1)},${u.alive ? 1 : 0}`).join("|")
    + `#${state.capture[0]},${state.capture[1]}#${state.mines.length}#${state.tick}`;
  return sha(canon);
}

export function stepTick(state, ordersBySide) {
  state.events = [];
  applyOrders(state, 0, ordersBySide[0]);
  applyOrders(state, 1, ordersBySide[1]);
  for (const u of state.units) stepMovement(state, u);
  stepShells(state);
  stepSupport(state);
  for (const u of state.units) { if (u.cooldown > 0) u.cooldown--; if (u.stun > 0) u.stun--; if (u.mineCd > 0) u.mineCd--; }
  // capture: ground units in the zone score, but only while uncontested
  const hz = state.hillZone;
  const inZone = [0, 0];
  for (const u of state.units) {
    if (!u.alive || !KINDS[u.kind].canCapture) continue;
    if (u.x >= hz.x && u.x < hz.x + hz.w && u.y >= hz.y && u.y < hz.y + hz.h) inZone[u.side]++;
  }
  for (let s = 0; s < 2; s++) if (inZone[s] > 0 && inZone[1 - s] === 0) state.capture[s] += CAPTURE_PER_TICK * inZone[s];
  state.tick++;
  const alive = [0, 1].map((s) => state.units.some((u) => u.alive && u.side === s));
  if (!alive[0] || !alive[1]) { state.over = true; state.winner = alive[0] ? 0 : alive[1] ? 1 : -1; state.reason = "elimination"; }
  else if (state.capture[0] >= CAPTURE_TARGET || state.capture[1] >= CAPTURE_TARGET) {
    state.over = true; state.winner = state.capture[0] >= CAPTURE_TARGET ? 0 : 1; state.reason = "hill_locked";
  } else if (state.tick >= MAX_TICKS) {
    state.over = true; state.reason = "timeout";
    const score = [0, 1].map((s) => state.capture[s] + state.diag[s].damage / 10);
    state.winner = score[0] === score[1] ? -1 : score[0] > score[1] ? 0 : 1;
  }
  return stateHash(state);
}

function callController(ctrl, fn, arg, diag) {
  const t0 = performance.now();
  try {
    const out = ctrl[fn](arg);
    if (performance.now() - t0 > 50) diag.timeouts++;
    return out;
  } catch {
    diag.exceptions++;
    return undefined;
  }
}

// Run a full match. Controllers: { hello?, draft?, tick } objects.
export function runMatch(ctrlA, ctrlB, { seed = 1, family = "nature", recordStates = false } = {}) {
  const ctrls = [ctrlA, ctrlB];
  const drafts = [];
  const draftInfo = [];
  for (let side = 0; side < 2; side++) {
    let draft = DEFAULT_DRAFT, note = "default";
    if (typeof ctrls[side].draft === "function") {
      try {
        const h = { rules: publicRules(), side, seed, family };
        const got = ctrls[side].draft(h);
        const v = validateDraft(got);
        if (v.ok) { draft = v.kinds; note = "controller"; } else note = `invalid draft (${v.reason}); default used`;
      } catch { note = "draft threw; default used"; }
    }
    drafts.push(draft); draftInfo.push(note);
  }
  const state = createMatch({ seed, family, drafts });
  for (let side = 0; side < 2; side++) if (typeof ctrls[side].hello === "function") callController(ctrls[side], "hello", { side, seed, family, rules: publicRules() }, state.diag[side]);
  const lines = [JSON.stringify({ t: "header", rules: RULES_ID, sim: SIM_VERSION, seed, family, drafts, draftInfo, map: state.map })];
  const states = recordStates ? [] : null;
  while (!state.over) {
    const orders = [0, 1].map((side) => {
      const obs = observation(state, side);
      const out = callController(ctrls[side], "tick", obs, state.diag[side]);
      return Array.isArray(out) ? out.slice(0, 64) : [];
    });
    const hash = stepTick(state, orders);
    lines.push(JSON.stringify({ t: "tick", n: state.tick, orders, hash }));
    if (states) states.push({ tick: state.tick, units: state.units.map((u) => ({ ...unitView(u), side: u.side })), capture: [...state.capture], events: state.events });
    // A controller that keeps faulting (throwing or timing out) forfeits.
    for (let side = 0; side < 2; side++) {
      if (!state.over && state.diag[side].exceptions >= MAX_FAULTS) {
        state.over = true; state.winner = 1 - side; state.reason = "forfeit";
      }
    }
  }
  const result = {
    winner: state.winner, reason: state.reason, ticks: state.tick,
    capture: [...state.capture],
    score: [0, 1].map((s) => Math.round(state.capture[s] + state.diag[s].damage / 10)),
    diagnostics: state.diag.map((d) => ({ ...d, blocked_share: d.moveTicks ? Math.round((d.blockedTicks / d.moveTicks) * 100) : 0 })),
    drafts, seed, family,
  };
  lines.push(JSON.stringify({ t: "end", result, hash: stateHash(state) }));
  return { ...result, replay: lines.join("\n") + "\n", states };
}

// Re-simulate a replay from its recorded orders; verify every tick hash.
export function verifyReplay(replayText) {
  const lines = replayText.trim().split("\n").map((l) => JSON.parse(l));
  const header = lines[0];
  if (header.t !== "header") return { ok: false, error: "missing header" };
  const state = createMatch({ seed: header.seed, family: header.family, drafts: header.drafts });
  let checked = 0;
  for (const line of lines.slice(1)) {
    if (line.t === "tick") {
      const hash = stepTick(state, line.orders);
      if (hash !== line.hash) return { ok: false, error: `hash mismatch at tick ${line.n}`, checked };
      checked++;
    } else if (line.t === "end") {
      if (stateHash(state) !== line.hash) return { ok: false, error: "final hash mismatch", checked };
      return { ok: true, checked, winner: state.winner, reason: state.reason, ticks: state.tick };
    }
  }
  return { ok: false, error: "missing end line", checked };
}

// Load a controller from source text in a restricted VM context.
// No network, no clock, no ambient randomness: Math.random is seeded per match.
// Every controller call (hello/draft/tick) runs under a hard VM timeout, so a
// looping controller faults instead of hanging the match: the call throws,
// the sim counts an exception, and 50 faults forfeit the match.
import vm from "node:vm";
const TICK_TIMEOUT_MS = 60;
const DRAFT_TIMEOUT_MS = 250;
export const MAX_FAULTS = 50;
export function loadController(source, { seed = 1, side = 0 } = {}) {
  if (Buffer.byteLength(source) > 65536) throw new Error("controller source exceeds 64 KB");
  const rng = mulberry32((seed ^ (side === 0 ? 0xabcdef : 0x102938)) >>> 0);
  const sandbox = {
    Math: Object.assign(Object.create(Math), { random: () => rng() }),
    JSON, Array, Object, Number, String, Boolean, Map, Set, console: { log() {} },
  };
  sandbox.globalThis = sandbox;
  sandbox.module = { exports: null };
  const ctx = vm.createContext(sandbox);
  const wrapped = `(() => { ${source}\n; return (typeof controller !== "undefined") ? controller : (typeof module !== "undefined" && module.exports) ? module.exports : null; })()`;
  const ctrl = new vm.Script(wrapped).runInContext(ctx, { timeout: 1000 });
  if (!ctrl || typeof ctrl.tick !== "function") throw new Error("controller must define tick(obs) (as `const controller = {...}` or module.exports)");
  sandbox.__ctrl = ctrl;
  const call = (fn, arg, timeout) => {
    sandbox.__arg = arg;
    return new vm.Script(`__ctrl.${fn}(__arg)`).runInContext(ctx, { timeout });
  };
  return {
    hello: typeof ctrl.hello === "function" ? (h) => call("hello", h, DRAFT_TIMEOUT_MS) : undefined,
    draft: typeof ctrl.draft === "function" ? (h) => call("draft", h, DRAFT_TIMEOUT_MS) : undefined,
    tick: (obs) => call("tick", obs, TICK_TIMEOUT_MS),
  };
}
