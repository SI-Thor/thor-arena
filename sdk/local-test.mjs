#!/usr/bin/env node
// Thor Arena local test harness.
//   node sdk/local-test.mjs <controller.js> --seeds 20 --vs brawler,holder,random,hunter
// Plays your controller against house bots across all three map families,
// both spawns, and prints win rates + diagnostics. Exit code 0 always;
// the numbers are the verdict.

import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runMatch, loadController } from "../sim/arena-sim.mjs";
import { MAP_FAMILIES } from "../sim/maps.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const opt = (name, dflt) => { const i = args.indexOf("--" + name); return i >= 0 ? args[i + 1] : dflt; };
if (!file || !existsSync(file)) { console.error("usage: node sdk/local-test.mjs <controller.js> --seeds 20 --vs brawler,holder,random,hunter"); process.exit(2); }

const seeds = parseInt(opt("seeds", "10"), 10);
const vsList = opt("vs", "brawler,holder,random,hunter").split(",").map((s) => s.trim()).filter(Boolean);
const source = readFileSync(file, "utf8");

function house(name) {
  const p = join(here, "house", name + ".js");
  if (!existsSync(p)) { console.error(`no house bot named ${name}`); process.exit(2); }
  return readFileSync(p, "utf8");
}

console.log(`Testing ${file} — ${seeds} seeds × ${MAP_FAMILIES.length} families × 2 spawns per opponent\n`);
let grandW = 0, grandG = 0;
for (const name of vsList) {
  const foeSrc = house(name);
  let w = 0, l = 0, d = 0, blocked = 0, timeouts = 0, exceptions = 0, games = 0;
  for (let s = 1; s <= seeds; s++) {
    for (const family of MAP_FAMILIES) {
      for (const side of [0, 1]) {
        const seed = s * 1000 + family.length;
        const mine = loadController(source, { seed, side });
        const foe = loadController(foeSrc, { seed, side: 1 - side });
        const r = side === 0 ? runMatch(mine, foe, { seed, family }) : runMatch(foe, mine, { seed, family });
        games++;
        if (r.winner === side) w++; else if (r.winner === -1) d++; else l++;
        const diag = r.diagnostics[side];
        blocked += diag.blocked_share; timeouts += diag.timeouts; exceptions += diag.exceptions;
      }
    }
  }
  grandW += w; grandG += games;
  const pct = ((w / games) * 100).toFixed(0);
  console.log(`vs ${name.padEnd(14)} ${String(pct).padStart(3)}%  W${w} L${l} D${d}  avg blocked_share ${(blocked / games).toFixed(0)}%  timeouts ${timeouts}  exceptions ${exceptions}`);
}
console.log(`\noverall win rate: ${((grandW / grandG) * 100).toFixed(0)}% over ${grandG} games`);
console.log("targets: >60% vs brawler, >50% vs hunter before uploading.");
