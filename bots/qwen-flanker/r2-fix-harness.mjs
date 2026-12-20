#!/usr/bin/env node
// Fix-up harness: Tier-0 smoke reproduction (exact server SMOKE seeds/orientation)
// + competence floor via server/competence-floor.mjs batteryPlan/evaluateFloor.
// Usage: node bots/qwen-flanker/r2-fix-harness.mjs <botFile> [smoke|floor|both]
import { readFileSync, writeFileSync } from "node:fs";
import { runMatch, loadController } from "../../sim/arena-sim.mjs";
import { sweepDrafts, batteryPlan, gameRecord, evaluateFloor } from "../../server/competence-floor.mjs";

const file = process.argv[2];
const mode = process.argv[3] || "both";
if (!file) { console.error("usage: r2-fix-harness.mjs <botFile> [smoke|floor|both]"); process.exit(2); }
const src = readFileSync(file, "utf8");
const house = (n) => readFileSync(new URL(`../../sdk/house/${n}.js`, import.meta.url), "utf8");

const SMOKE = [ { family: "nature", seed: 20261225 }, { family: "city", seed: 20261228 }, { family: "bridge", seed: 20261239 } ];

function smoke() {
  console.log(`=== TIER-0 SMOKE REPRODUCTION ${file} (candidate side 0 vs house-starter side 1) ===`);
  let allOk = true;
  const out = [];
  for (const { family, seed } of SMOKE) {
    const r = runMatch(loadController(src, { seed, side: 0 }), loadController(house("house-starter"), { seed, side: 1 }), { seed, family });
    const d = r.diagnostics[0];
    const survived = !(r.winner === 1 && r.reason === "elimination" && r.ticks < 300);
    const ok = d.exceptions === 0 && d.timeouts <= Math.max(5, r.ticks * 0.05) && survived;
    if (!ok) allOk = false;
    const line = `${family} seed ${seed}: ok=${ok} winner=${r.winner} reason=${r.reason} ticks=${r.ticks} capture=${r.capture} dmg=${Math.round(d.damage)} oppDmg=${Math.round(r.diagnostics[1].damage)} exc=${d.exceptions} timeouts=${d.timeouts} blocked=${d.blocked_share}% mines=${d.minesLaid} drafts=${JSON.stringify(r.drafts[0])}`;
    console.log(line);
    out.push({ family, seed, ok, winner: r.winner, reason: r.reason, ticks: r.ticks, capture: r.capture, damage: d.damage, exceptions: d.exceptions, timeouts: d.timeouts, survived });
  }
  console.log(`SMOKE VERDICT: ${allOk ? "PASS" : "FAIL"}`);
  return { allOk, out };
}

function floor() {
  console.log(`\n=== COMPETENCE FLOOR ${file} (batteryPlan: 30 vs random + 30 vs house-starter, ladder seeds) ===`);
  const sweep = sweepDrafts(src);
  const sweepOk = sweep.every((r) => r.ok);
  console.log(`draft sweep: ${sweepOk ? "all legal" : "FAILURES"} (${sweep.filter((r) => r.ok).length}/${sweep.length}) sample draft=${JSON.stringify(sweep[0]?.draft)} cost=${sweep[0]?.cost}`);
  const games = [];
  for (const job of batteryPlan()) {
    const opp = house(job.opponent);
    const r = job.candidateSide === 0
      ? runMatch(loadController(src, { seed: job.seed, side: 0 }), loadController(opp, { seed: job.seed, side: 1 }), { seed: job.seed, family: job.family })
      : runMatch(loadController(opp, { seed: job.seed, side: 0 }), loadController(src, { seed: job.seed, side: 1 }), { seed: job.seed, family: job.family });
    games.push(gameRecord(r, job.candidateSide, job.opponent));
  }
  const ev = evaluateFloor(sweep, games);
  const m = ev.metrics;
  console.log(`vs random: W${m.vsRandom.wins} L${m.vsRandom.losses} D${m.vsRandom.draws} avgDmg ${m.vsRandom.avgDamage} medDmg ${m.vsRandom.medianDamage} avgCap ${m.vsRandom.avgCapture}`);
  console.log(`vs house-starter: W${m.vsHouseStarter.wins} L${m.vsHouseStarter.losses} D${m.vsHouseStarter.draws} avgDmg ${m.vsHouseStarter.avgDamage} avgCap ${m.vsHouseStarter.avgCapture}`);
  console.log(`aggregate: avgDmg ${m.avgDamage} engaged ${m.engagedGames}/${m.games} (${m.engagedRate}) share ${m.damageShare} avgCap ${m.avgCapture} zeroMove ${m.zeroMoveGames} invalidDrafts ${m.invalidDrafts} exc ${m.totalExceptions} timeouts ${m.totalTimeouts}`);
  // extra: bridge survival detail in battery
  const bridge = games.filter((g) => g.family === "bridge");
  const earlyElims = games.filter((g) => g.reason === "elimination" && g.result === "L" && g.ticks < 300);
  console.log(`battery bridge games: ${bridge.length}, early-elim losses (<300t): ${earlyElims.length} ${JSON.stringify(earlyElims.map((g) => [g.opponent, g.seed, g.ticks]))}`);
  console.log(`tiers: ${JSON.stringify(ev.tiers)}`);
  if (ev.failures.length) console.log(`failures: ${JSON.stringify(ev.failures, null, 1)}`);
  console.log(`FLOOR VERDICT: ${ev.passed ? "PASS" : "FAIL"}`);
  return ev;
}

let s = null, f = null;
if (mode === "smoke" || mode === "both") s = smoke();
if (mode === "floor" || mode === "both") f = floor();
const stamp = file.replace(/.*\//, "").replace(/\.js$/, "");
writeFileSync(new URL(`./${stamp}-fixcheck.json`, import.meta.url), JSON.stringify({ file, smoke: s, floor: f ? { passed: f.passed, tiers: f.tiers, metrics: f.metrics, failures: f.failures } : null }, null, 1));
console.log(`\nwrote bots/qwen-flanker/${stamp}-fixcheck.json`);
