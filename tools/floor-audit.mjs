#!/usr/bin/env node
// Competence-floor audit: run the floor battery for every bot with an
// active version and write DATA/floor-audit.json. The server reads that
// file (mtime-cached) and flags audit-failed bots without a floor-passing
// active version as `provisional: true` on the ladder. Ratings and history
// are never touched — this tool only measures.
//
//   node tools/floor-audit.mjs            (ARENA_DATA overrides the data dir)
//
// Sources: house bots from sdk/house/<name>.js, fleet bots from
// DATA/controllers/<name>/<activeVersion>.js. Bots run serially through one
// MatchRunner, same as uploads. Exit code 1 if a HOUSE bot fails the floor:
// the house bots are the floor's calibration set, so a house failure means
// the floor (or the house bot) is broken and provisional flags must not be
// trusted until it is investigated.
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { MatchRunner } from "../server/match-runner.mjs";
import { runFloor } from "../server/competence-floor.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.ARENA_DATA || join(process.env.HOME, "thor-arena-data");
const db = JSON.parse(readFileSync(join(DATA, "db.json"), "utf8"));
const houseSource = (name) => readFileSync(join(ROOT, "sdk", "house", name + ".js"), "utf8");
const opponents = { random: houseSource("random"), "house-starter": houseSource("house-starter") };

const runner = new MatchRunner();
const audit = {};
let houseFailures = 0;
try {
  const bots = Object.values(db.bots).filter((b) => b.activeVersion).sort((a, b) => a.name.localeCompare(b.name));
  for (const bot of bots) {
    const source = bot.house
      ? houseSource(bot.name)
      : readFileSync(join(DATA, "controllers", bot.name, bot.activeVersion + ".js"), "utf8");
    const t0 = performance.now();
    const f = await runFloor(source, { runner, opponents });
    audit[bot.name] = {
      passed: f.passed, tiers: f.tiers, metrics: f.metrics, failures: f.failures,
      version: bot.activeVersion, at: new Date().toISOString(),
    };
    const m = f.metrics;
    console.log(`${f.passed ? "PASS" : "FAIL"} ${bot.name} (${bot.activeVersion}) draft=${f.tiers.draft} alive=${f.tiers.alive} competent=${f.tiers.competent} avgDmg=${m.avgDamage} medDmgVsRandom=${m.medianDamageVsRandom} engaged=${m.engagedRate} share=${m.damageShare} wdVsRandom=${m.vsRandom.winDraw} avgCapVsRandom=${m.vsRandom.avgCapture} ${((performance.now() - t0) / 1000).toFixed(1)}s`);
    for (const failure of f.failures) console.log(`  - ${failure}`);
    if (bot.house && !f.passed) {
      houseFailures++;
      console.error(`  HOUSE BOT FAILED THE FLOOR — floor-design bug; investigate before trusting provisional flags.`);
    }
  }
} finally {
  await runner.close();
}
writeFileSync(join(DATA, "floor-audit.json"), JSON.stringify(audit, null, 1));
console.log(`wrote ${join(DATA, "floor-audit.json")} (${Object.keys(audit).length} bots)`);
process.exit(houseFailures ? 1 : 0);
