// Seeded, mirror-symmetric map generation for Thor Arena.
// Three families: nature (forest/rough/pond), city (building blocks + roads),
// bridge (river with crossings). The left half is generated, then mirrored in x
// so both spawns face identical terrain. The hill zone (class 9) sits centre.

import { MAP_W, MAP_H } from "./rules.mjs";

// mulberry32 — small deterministic PRNG. The whole sim uses this; Math.random
// is never called inside the simulator.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const MAP_FAMILIES = ["nature", "city", "bridge"];

function blank() {
  return Array.from({ length: MAP_H }, () => new Array(MAP_W).fill(0));
}

function set(g, x, y, v) {
  if (x >= 0 && x < MAP_W && y >= 0 && y < MAP_H) g[y][x] = v;
}

function blob(g, rng, cx, cy, r, v) {
  for (let y = cy - r; y <= cy + r; y++)
    for (let x = cx - r; x <= cx + r; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= r && rng() < 0.85) set(g, x, y, v);
    }
}

function nature(rng) {
  const g = blank();
  const half = MAP_W / 2;
  for (let i = 0; i < 7; i++) blob(g, rng, 2 + Math.floor(rng() * (half - 4)), 2 + Math.floor(rng() * (MAP_H - 4)), 1 + Math.floor(rng() * 2), 2); // forest
  for (let i = 0; i < 5; i++) blob(g, rng, 2 + Math.floor(rng() * (half - 4)), 2 + Math.floor(rng() * (MAP_H - 4)), 1 + Math.floor(rng() * 2), 1); // rough
  blob(g, rng, 6 + Math.floor(rng() * 8), 4 + Math.floor(rng() * (MAP_H - 8)), 2, 3); // pond
  return g;
}

function city(rng) {
  const g = blank();
  const half = MAP_W / 2;
  // Roads: two horizontal avenues + vertical streets on the left half.
  const avenues = [5 + Math.floor(rng() * 3), MAP_H - 6 - Math.floor(rng() * 3)];
  for (const y of avenues) for (let x = 0; x < half; x++) set(g, x, y, 4);
  for (let x = 4; x < half; x += 4 + Math.floor(rng() * 3))
    for (let y = 0; y < MAP_H; y++) if (g[y][x] !== 4) set(g, x, y, 4);
  // Building blocks in the cells between roads.
  for (let by = 1; by < MAP_H - 2; by += 3)
    for (let bx = 1; bx < half - 2; bx += 3) {
      if (rng() < 0.25) continue;
      for (let y = by; y < by + 2; y++)
        for (let x = bx; x < bx + 2; x++)
          if (g[y][x] === 0) set(g, x, y, 8);
    }
  return g;
}

function bridge(rng) {
  const g = blank();
  const half = MAP_W / 2;
  // River on the centre columns (mirroring completes it), rough banks.
  for (let y = 0; y < MAP_H; y++) { set(g, half - 1, y, 3); set(g, half - 2, y, 1); }
  // Bridges: centre + two flank crossings (road over water).
  const crossings = [Math.floor(MAP_H / 2) - 1, 4 + Math.floor(rng() * 3), MAP_H - 5 - Math.floor(rng() * 3)];
  for (const y of crossings) for (let x = half - 3; x < half; x++) { set(g, x, y, 4); set(g, x, y + 1, 4); }
  for (let i = 0; i < 4; i++) blob(g, rng, 2 + Math.floor(rng() * (half - 6)), 2 + Math.floor(rng() * (MAP_H - 4)), 1 + Math.floor(rng() * 2), 2);
  return g;
}

export function generateMap(seed, family) {
  const rng = mulberry32(seed ^ 0x9e3779b9);
  let g;
  if (family === "city") g = city(rng);
  else if (family === "bridge") g = bridge(rng);
  else g = nature(rng);
  // Mirror left half onto right half.
  for (let y = 0; y < MAP_H; y++)
    for (let x = 0; x < MAP_W / 2; x++) g[y][MAP_W - 1 - x] = g[y][x];
  // Hill zone: centre 4x4, always class 9, always reachable ground.
  const hx = MAP_W / 2 - 2, hy = MAP_H / 2 - 2;
  for (let y = hy; y < hy + 4; y++) for (let x = hx; x < hx + 4; x++) g[y][x] = 9;
  // Clear spawn aprons so squads never start inside terrain.
  for (let y = 0; y < MAP_H; y++) { g[y][0] = 0; g[y][1] = 0; g[y][MAP_W - 1] = 0; g[y][MAP_W - 2] = 0; }
  return g;
}

export function spawnPoints(side, count) {
  const x = side === 0 ? 1.5 : MAP_W - 1.5;
  const pts = [];
  const mid = MAP_H / 2;
  for (let i = 0; i < count; i++) pts.push({ x, y: mid + (i - (count - 1) / 2) * 2.2 });
  return pts;
}
