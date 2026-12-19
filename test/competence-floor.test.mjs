// Competence-floor tests: the floor must separate the round-1 inert bots
// from weak-but-real ones at tier granularity, on the exact sources that
// played round 1 (bots/*/v2.js + sdk/house/*.js).
//   gemma-raider     FAIL draft   (seed-budget draft: illegal at ladder seeds)
//   qwen-flanker     FAIL alive   (string order ids: squad never moves)
//   coder-siege      FAIL competent (moves, drafts legal, never damages)
//   everyone else    PASS all tiers (hunter is the calibration bot)
// Plus: draft-shape unit checks, sweep determinism worker-vs-local,
// provisional-flag predicate, and /verify's runner path (runVerify).
import { readFileSync } from "node:fs";
import { MatchRunner } from "../server/match-runner.mjs";
import {
  validateDraftShape, sweepDrafts, runFloor, isProvisional, batteryPlan,
} from "../server/competence-floor.mjs";

let failures = 0;
const check = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"} ${name} ${extra}`); if (!cond) failures++; };
const house = (n) => readFileSync(new URL(`../sdk/house/${n}.js`, import.meta.url), "utf8");
const bot = (n) => readFileSync(new URL(`../bots/${n}/v2.js`, import.meta.url), "utf8");

// ---------- draft-shape unit checks ----------
check("shape: legal draft passes", validateDraftShape(["mbt", "mbt", "scout", "engineer"]).ok);
check("shape: 7 units rejected", !validateDraftShape(["scout", "scout", "scout", "scout", "scout", "scout", "scout"]).ok);
check("shape: over-budget rejected", !validateDraftShape(["mbt", "mbt", "mbt", "mbt"]).ok); // 120 > 100
check("shape: 2 units rejected", !validateDraftShape(["mbt", "scout"]).ok);
check("shape: unknown kind rejected", !validateDraftShape(["mbt", "scout", "tank"]).ok);
check("shape: __proto__ is not a kind", !validateDraftShape(["mbt", "scout", "__proto__"]).ok);
check("shape: non-array rejected", !validateDraftShape("mbt,scout,drone").ok);
check("shape: exactly 100 passes", validateDraftShape(["artillery", "mbt", "aa", "support"]).ok); // 28+30+22+20=100

// ---------- provisional predicate ----------
{
  const mkBot = (smoke) => ({ name: "x-bot", activeVersion: "v2", versions: [{ label: "v2", smoke }] });
  const failAudit = { "x-bot": { passed: false } };
  check("provisional: audit fail + no floor in smoke", isProvisional(mkBot({ passed: true, results: [] }), failAudit) === true);
  check("provisional: audit fail + floor pass clears", isProvisional(mkBot({ passed: true, floor: { passed: true } }), failAudit) === false);
  check("provisional: audit fail + floor fail", isProvisional(mkBot({ passed: false, floor: { passed: false } }), failAudit) === true);
  check("provisional: audit pass", isProvisional(mkBot(null), { "x-bot": { passed: true } }) === false);
  check("provisional: no audit entry", isProvisional(mkBot(null), {}) === false);
  check("provisional: house bot (smoke null) + audit fail", isProvisional(mkBot(null), failAudit) === true);
}

// ---------- battery plan shape ----------
{
  const plan = batteryPlan();
  check("plan: 60 games (30 random + 30 house-starter)",
    plan.length === 60 && plan.filter((p) => p.opponent === "random").length === 30);
  check("plan: ladder-style seeds, families cycle, sides alternate",
    plan.every((p, i) => p.seed === 500000 + ((i % 30) + 1) * 7919 && p.candidateSide === (i % 30) % 2));
}

const runner = new MatchRunner();
const opponents = { random: house("random"), "house-starter": house("house-starter") };

try {
  // ---------- sweep: worker result matches local sweep ----------
  {
    const local = sweepDrafts(bot("gemma-raider"));
    const viaWorker = await runner.runDraftSweep(bot("gemma-raider"));
    check("sweep: worker matches local (gemma-raider)",
      JSON.stringify(viaWorker.map((r) => r.ok)) === JSON.stringify(local.map((r) => r.ok)),
      `local ok=${local.filter((r) => r.ok).length}/27 worker ok=${viaWorker.filter((r) => r.ok).length}/27`);
    check("sweep: gemma-raider legal at seed 1, illegal at ladder seeds",
      local.filter((r) => r.seed === 1).every((r) => r.ok) &&
      local.filter((r) => r.seed >= 1000).every((r) => !r.ok));
    const hunterSweep = sweepDrafts(house("hunter"));
    check("sweep: hunter legal everywhere", hunterSweep.every((r) => r.ok));
  }

  // ---------- verify through the runner ----------
  {
    const m = await runner.run({ ctrlSourceA: house("brawler"), ctrlSourceB: house("holder"), seed: 42, family: "nature", recordStates: false });
    const v = await runner.runVerify(m.replay);
    check("verify: worker-played replay verifies via runner", v.ok === true, `checked=${v.checked}`);
    const tampered = m.replay.replace(/"hash":"[0-9a-f]{64}"/, '"hash":"' + "0".repeat(64) + '"');
    const tv = await runner.runVerify(tampered);
    check("verify: tampered replay rejected via runner", tv.ok === false, tv.error);
  }

  // ---------- full floor per bot: tier-level verdicts ----------
  const EXPECTED = {
    "gemma-raider":     { draft: false, alive: false, competent: false },
    "qwen-flanker":     { draft: true,  alive: false, competent: false },
    "coder-siege":      { draft: true,  alive: true,  competent: false },
    "coder-lancer":     { draft: true,  alive: true,  competent: true },
    "nemotron-phalanx": { draft: true,  alive: true,  competent: true },
    "mcode-bastion":    { draft: true,  alive: true,  competent: true },
    "hunter":           { draft: true,  alive: true,  competent: true },
    "random":           { draft: true,  alive: true,  competent: true },
    "brawler":          { draft: true,  alive: true,  competent: true },
    "holder":           { draft: true,  alive: true,  competent: true },
    "house-starter":    { draft: true,  alive: true,  competent: true },
  };
  const SOURCES = {
    "gemma-raider": bot("gemma-raider"), "qwen-flanker": bot("qwen-flanker"),
    "coder-siege": bot("coder-siege"), "coder-lancer": bot("coder-lancer"),
    "nemotron-phalanx": bot("nemotron-phalanx"), "mcode-bastion": bot("mcode-bastion"),
    "hunter": house("hunter"), "random": house("random"), "brawler": house("brawler"),
    "holder": house("holder"), "house-starter": house("house-starter"),
  };
  const results = {};
  for (const [name, exp] of Object.entries(EXPECTED)) {
    const t0 = performance.now();
    const f = await runFloor(SOURCES[name], { runner, opponents });
    results[name] = f;
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    const m = f.metrics;
    console.log(`  ${name}: passed=${f.passed} tiers=${JSON.stringify(f.tiers)} avgDmg=${m.avgDamage} medDmgVsRandom=${m.medianDamageVsRandom} engaged=${m.engagedRate} share=${m.damageShare} wdVsRandom=${m.vsRandom.winDraw} avgCapVsRandom=${m.vsRandom.avgCapture} zeroMove=${m.zeroMoveGames} invalidDrafts=${m.invalidDrafts} ${secs}s`);
    check(`floor ${name}: draft tier`, f.tiers.draft === exp.draft, `expected ${exp.draft}`);
    check(`floor ${name}: alive tier`, f.tiers.alive === exp.alive, `expected ${exp.alive}`);
    check(`floor ${name}: competent tier`, f.tiers.competent === exp.competent, `expected ${exp.competent}`);
    check(`floor ${name}: overall`, f.passed === (exp.draft && exp.alive && exp.competent));
    check(`floor ${name}: 60 battery games`, f.games.length === 60 && m.games === 60);
    if (!f.passed) check(`floor ${name}: failures explain the verdict`, f.failures.length > 0, f.failures[0]);
    else check(`floor ${name}: no failures on pass`, f.failures.length === 0, f.failures.join("; "));
    // Runtime bound is load-dependent (serial VM run: slowest candidate
    // 43.3s; under parallel test contention the same battery measured
    // 87.2s). The bound guards against pathological blowups, not hardware
    // speed; production upload latency is measured on the Thor at deploy.
    check(`floor ${name}: battery under 180s`, f.batteryMs < 180000, `${(f.batteryMs / 1000).toFixed(1)}s`);
  }

  // Tier-attribution spot checks: the named failure must name its tier.
  check("attribution: gemma-raider failures name the draft tier",
    results["gemma-raider"].failures.some((x) => x.startsWith("draft:")));
  check("attribution: coder-siege failures are competent-only",
    results["coder-siege"].failures.length > 0 &&
    results["coder-siege"].failures.every((x) => x.startsWith("competent:")),
    results["coder-siege"].failures.join(" | "));
  check("attribution: qwen-flanker failures name the alive tier",
    results["qwen-flanker"].failures.some((x) => x.startsWith("alive:")));
} finally {
  await runner.close();
}

console.log(failures === 0 ? "\nCOMPETENCE FLOOR TESTS PASS" : `\n${failures} COMPETENCE FLOOR FAILURES`);
process.exit(failures === 0 ? 0 : 1);
