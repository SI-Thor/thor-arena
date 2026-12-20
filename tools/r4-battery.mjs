#!/usr/bin/env node
// Round-4 field battery: candidate vs the actual v3 field, with cell-level
// evidence (opponent x family x side), capture-race timing, and loss detail.
//
//   node tools/r3-battery.mjs <candidate.js> --field /tmp/r3-field/controllers \
//     --vs mcode-bastion,coder-lancer,... --seeds 5 --out result.json
//   node tools/r3-battery.mjs <candidate.js> --field DIR --cell brawler:city:0:31
//
// Seed modes:
//   ladder (default): seed = seedBase + n*7919 (n increments per game)
//   local: seed = s*1000 + family.length for s=1..seeds (sdk/local-test.mjs
//          derivation; --cell uses it so named cells reproduce exactly)

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { runMatch, loadController } from "../sim/arena-sim.mjs";
import { MAP_FAMILIES } from "../sim/maps.mjs";
import { KINDS } from "../sim/rules.mjs";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const opt = (name, dflt) => { const i = args.indexOf("--" + name); return i >= 0 ? args[i + 1] : dflt; };
if (!file || !existsSync(file)) { console.error("usage: r3-battery.mjs <candidate.js> --field DIR [--vs a,b] [--seeds 5] [--seed-base 910000] [--seed-mode ladder|local] [--families nature,city,bridge] [--sides 0,1] [--cell opp:family:side:s] [--out f.json] [--trace]"); process.exit(2); }

const fieldDir = opt("field", "");
const seeds = parseInt(opt("seeds", "5"), 10);
const seedBase = parseInt(opt("seed-base", "910000"), 10);
const seedMode = opt("seed-mode", "ladder");
const families = opt("families", MAP_FAMILIES.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
const sides = opt("sides", "0,1").split(",").map((s) => parseInt(s, 10));
const outPath = opt("out", "");
const trace = args.includes("--trace");
const cellArg = opt("cell", "");
const seedList = opt("seed-list", "").split(",").map((s) => parseInt(s, 10)).filter((n) => Number.isFinite(n));

const ALL = ["mcode-bastion", "gemma-raider", "qwen-flanker", "brawler", "nemotron-phalanx", "coder-siege", "hunter-apex", "coder-lancer", "house-starter", "holder", "random", "hunter"];
const vsList = cellArg ? [cellArg.split(":")[0]] : opt("vs", ALL.join(",")).split(",").map((s) => s.trim()).filter(Boolean);

function fieldSource(name) {
  const candidates = [
    join(fieldDir, name + ".js"),
    join(fieldDir, name, "r3.js"),
    join(fieldDir, name, "r2.js"),
    join("bots", name, "r2-candidate.js"),
    join("sdk", "house", name + ".js"),
  ];
  for (const p of candidates) if (p && existsSync(p)) return { path: p, source: readFileSync(p, "utf8") };
  console.error(`no field source for ${name} (looked in ${candidates.join(", ")})`); process.exit(2);
}

const candSource = readFileSync(file, "utf8");
const HILL = { x: 18, y: 12, w: 4, h: 4 };
const inHill = (u) => u.hp > 0 && u.x >= HILL.x && u.x < HILL.x + HILL.w && u.y >= HILL.y && u.y < HILL.y + HILL.h && KINDS[u.kind].canCapture;

function traceMetrics(r, side) {
  if (!r.states) return {};
  let firstCap = [null, null], firstZone = [null, null], zoneTicks = [0, 0], contestedTicks = 0;
  let maxLead = 0, leadAtDeath = null, firstDeath = null, deaths = [0, 0];
  let prevAlive = null;
  for (const st of r.states) {
    for (let s = 0; s < 2; s++) {
      if (firstCap[s] === null && st.capture[s] > 0) firstCap[s] = st.tick;
      const z = st.units.filter((u) => u.side === s && inHill(u)).length;
      if (z > 0) { zoneTicks[s]++; if (firstZone[s] === null) firstZone[s] = st.tick; }
    }
    const z0 = st.units.some((u) => u.side === 0 && inHill(u)), z1 = st.units.some((u) => u.side === 1 && inHill(u));
    if (z0 && z1) contestedTicks++;
    const lead = st.capture[side] - st.capture[1 - side];
    if (lead > maxLead) maxLead = lead;
    const alive = [0, 1].map((s) => st.units.filter((u) => u.side === s && u.hp > 0).length);
    if (prevAlive) {
      for (let s = 0; s < 2; s++) if (alive[s] < prevAlive[s]) { deaths[s] += prevAlive[s] - alive[s]; if (firstDeath === null) { firstDeath = st.tick; leadAtDeath = lead; } }
    }
    prevAlive = alive;
  }
  return {
    firstCaptureTick: firstCap[side], oppFirstCaptureTick: firstCap[1 - side],
    firstZoneTick: firstZone[side], oppFirstZoneTick: firstZone[1 - side],
    zoneTicks: zoneTicks[side], oppZoneTicks: zoneTicks[1 - side], contestedTicks,
    maxCaptureLead: maxLead, firstDeathTick: firstDeath, captureLeadAtFirstDeath: leadAtDeath,
    deaths: deaths[side], oppDeaths: deaths[1 - side],
  };
}

function playOne(oppName, oppSource, family, side, seed) {
  const cand = loadController(candSource, { seed, side });
  const foe = loadController(oppSource, { seed, side: 1 - side });
  const r = side === 0 ? runMatch(cand, foe, { seed, family, recordStates: trace }) : runMatch(foe, cand, { seed, family, recordStates: trace });
  const d = r.diagnostics[side], od = r.diagnostics[1 - side];
  const result = r.winner === side ? "W" : r.winner === -1 ? "D" : "L";
  return {
    opp: oppName, family, side, seed, result, reason: r.reason, ticks: r.ticks,
    capture: r.capture[side], oppCapture: r.capture[1 - side],
    damage: d.damage, oppDamage: od.damage, shots: d.shots, hits: d.hits, mines: d.minesLaid,
    blocked: d.blocked_share, timeouts: d.timeouts, exceptions: d.exceptions,
    drafts: r.drafts[side], oppDrafts: r.drafts[1 - side],
    ...traceMetrics(r, side),
  };
}

const games = [];
if (cellArg) {
  const [opp, family, sideS, sS] = cellArg.split(":");
  const side = parseInt(sideS, 10), s = parseInt(sS, 10);
  const seed = s * 1000 + family.length;
  games.push(playOne(opp, fieldSource(opp).source, family, side, seed));
} else {
  let n = 0;
  for (const opp of vsList) {
    const { source } = fieldSource(opp);
    const seedVals = seedList.length ? seedList : Array.from({ length: seeds }, (_, i) => i + 1);
    for (const s of seedVals) for (const family of families) for (const side of sides) {
      const seed = seedList.length ? s : seedMode === "local" ? s * 1000 + family.length : seedBase + (n++) * 7919;
      games.push(playOne(opp, source, family, side, seed));
    }
  }
}

function agg(gs) {
  if (!gs.length) return null;
  const W = gs.filter((g) => g.result === "W").length, L = gs.filter((g) => g.result === "L").length, D = gs.filter((g) => g.result === "D").length;
  const avg = (f) => Math.round(gs.reduce((a, g) => a + f(g), 0) / gs.length * 10) / 10;
  const reasons = {}; for (const g of gs) reasons[g.reason] = (reasons[g.reason] || 0) + 1;
  const out = {
    games: gs.length, W, L, D, winPct: Math.round(W / gs.length * 1000) / 10,
    avgCapture: avg((g) => g.capture), avgOppCapture: avg((g) => g.oppCapture),
    avgDamage: avg((g) => g.damage), avgOppDamage: avg((g) => g.oppDamage),
    avgTicks: avg((g) => g.ticks), reasons,
    timeouts: gs.reduce((a, g) => a + g.timeouts, 0), exceptions: gs.reduce((a, g) => a + g.exceptions, 0),
  };
  if (trace) {
    const med = (f) => { const v = gs.map(f).filter((x) => x !== null && x !== undefined).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
    out.medianFirstZoneTick = med((g) => g.firstZoneTick); out.medianOppFirstZoneTick = med((g) => g.oppFirstZoneTick);
    out.avgZoneTicks = avg((g) => g.zoneTicks || 0); out.avgOppZoneTicks = avg((g) => g.oppZoneTicks || 0);
    out.avgMaxCaptureLead = avg((g) => g.maxCaptureLead || 0);
  }
  return out;
}

const byOpp = {}, cells = {}, famSide = {};
for (const opp of vsList) byOpp[opp] = agg(games.filter((g) => g.opp === opp));
for (const fam of families) for (const side of sides) {
  const gs = games.filter((g) => g.family === fam && g.side === side);
  if (gs.length) famSide[`${fam}/s${side}`] = agg(gs);
}
for (const g of games) {
  const k = `${g.opp}|${g.family}|s${g.side}`;
  (cells[k] ??= []).push(g);
}
const cellAgg = Object.fromEntries(Object.entries(cells).map(([k, gs]) => [k, agg(gs)]));
const losses = games.filter((g) => g.result === "L");
const summary = { candidate: file, fieldDir, seedMode, seedBase, seeds, families, sides, overall: agg(games), byOpp, famSide, cells: cellAgg, losses, games };

console.log(`candidate ${file} — ${games.length} games vs ${vsList.join(",")}`);
const o = summary.overall;
console.log(`overall ${o.winPct}% W${o.W} L${o.L} D${o.D} cap ${o.avgCapture}v${o.avgOppCapture} dmg ${o.avgDamage}v${o.avgOppDamage} to ${o.timeouts} ex ${o.exceptions}`);
for (const [opp, a] of Object.entries(byOpp)) if (a) console.log(`vs ${opp.padEnd(18)} ${String(a.winPct).padStart(5)}% W${a.W} L${a.L} D${a.D} cap ${a.avgCapture}v${a.avgOppCapture} dmg ${a.avgDamage}v${a.avgOppDamage}${trace ? ` zoneT ${a.medianFirstZoneTick}v${a.medianOppFirstZoneTick}` : ""}`);
for (const [k, a] of Object.entries(famSide)) console.log(`cell ${k.padEnd(12)} ${String(a.winPct).padStart(5)}% W${a.W} L${a.L} D${a.D} cap ${a.avgCapture}v${a.avgOppCapture}`);
const weak = Object.entries(cellAgg).filter(([, a]) => a && a.games >= 2).sort((x, y) => x[1].winPct - y[1].winPct || (x[1].avgCapture - x[1].avgOppCapture) - (y[1].avgCapture - y[1].avgOppCapture)).slice(0, 12);
console.log("weakest cells:");
for (const [k, a] of weak) console.log(`  ${k} ${a.winPct}% W${a.W} L${a.L} D${a.D} cap ${a.avgCapture}v${a.avgOppCapture} dmg ${a.avgDamage}v${a.avgOppDamage}`);
if (outPath) { writeFileSync(outPath, JSON.stringify(summary, null, 1)); console.log(`wrote ${outPath}`); }
