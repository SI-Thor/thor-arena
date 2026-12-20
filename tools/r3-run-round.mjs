#!/usr/bin/env node
// Round-3 runner (runs ON the Thor, against the local ladder API).
//
//   node tools/r3-run-round.mjs --candidates ~/arena-r3/candidates --dry-run
//   node tools/r3-run-round.mjs --candidates ~/arena-r3/candidates --out ~/arena-r3/round3-run.json
//
// Candidates dir holds one <bot>.js per upgraded bot (label "r3";
// hunter-apex is created under the coder account if absent, label "v1").
// Protocol (round-2 shape): upload every candidate (gate: Tier-0 smoke +
// competence floor; activation plays 3 sets), then two extra matchmake
// rounds per upgraded bot (3 sets each) = 9 initiated sets per bot.
// Upload order is weakest-first so early auto-sets face the v2 field.
// Aborts before any upload if a candidate fails to parse/draft-sweep, if
// an owner key is missing, or if the db match count is not the expected
// round-2 close (252) unless --force.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { loadController } from "../sim/arena-sim.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : d; };
const CAND = opt("candidates", "");
const OUT = opt("out", "");
const DRY = args.includes("--dry-run");
const FORCE = args.includes("--force");
const B = "http://127.0.0.1:8250";
const ORDER = ["coder-lancer", "coder-siege", "qwen-flanker", "gemma-raider", "nemotron-phalanx", "mcode-bastion", "hunter-apex"];
const LABEL = (b) => (b === "hunter-apex" ? "v1" : "r3");

if (!CAND) { console.error("usage: r3-run-round.mjs --candidates DIR [--dry-run] [--out f.json] [--force]"); process.exit(2); }

const keys = JSON.parse(readFileSync(join(process.env.HOME, "thor-arena-data", "fleet-keys.json"), "utf8"));
async function api(method, path, body, key) {
  const r = await fetch(B + path, { method, headers: { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
}

// --- preflight ---
const ladder0 = await api("GET", "/api/ladders/public");
if (ladder0.status !== 200) { console.error("ladder API not answering:", ladder0.status); process.exit(1); }
const bots0 = Object.fromEntries(ladder0.json.ladder.map((b) => [b.name, b]));
console.log("preflight ladder:", ladder0.json.ladder.map((b) => `${b.name} ${b.rating}`).join(" · "));

const sources = {};
for (const bot of ORDER) {
  const p = join(CAND, bot + ".js");
  if (!existsSync(p)) { console.error(`missing candidate ${p}`); process.exit(1); }
  const src = readFileSync(p, "utf8");
  // parse + draft sweep (legal at multiple seeds/families/sides)
  for (const seed of [1, 1000, 20261225, 500000, 987654321]) for (const side of [0, 1]) {
    const c = loadController(src, { seed, side });
    if (c.draft) {
      const d = c.draft({ rules: {}, side, seed, family: "nature" });
      if (!Array.isArray(d) || d.length < 3 || d.length > 6) { console.error(`${bot}: draft sweep failed seed ${seed} side ${side}: ${JSON.stringify(d)}`); process.exit(1); }
    }
  }
  sources[bot] = src;
  console.log(`${bot}: candidate ${src.length} bytes, parse+draft sweep OK`);
}
// owner keys
const owners = {};
for (const bot of ORDER) {
  if (bot === "hunter-apex") { owners[bot] = "coder-llm"; }
  else {
    const r = await api("GET", `/api/bots/${bot}`);
    if (r.status !== 200) { console.error(`bot ${bot} lookup failed`); process.exit(1); }
    owners[bot] = r.json.owner;
  }
  if (!keys[owners[bot]]) { console.error(`no fleet key for owner ${owners[bot]} (${bot})`); process.exit(1); }
}
console.log("owners:", owners);

// db match-count guard via ladder games sum / 2
const gamesSum = ladder0.json.ladder.reduce((a, b) => a + b.games, 0);
const matchCount = gamesSum / 2;
console.log(`db matches (from ladder games sum): ${matchCount}`);
if (matchCount !== 252 && !FORCE) { console.error("expected 252 matches at round-3 open; aborting (use --force to override)"); process.exit(1); }

if (DRY) { console.log("dry-run OK — no uploads performed"); process.exit(0); }

const record = { startedAt: new Date().toISOString(), uploads: {}, extraRounds: [], preLadder: ladder0.json.ladder };

// create hunter-apex if absent
if (!bots0["hunter-apex"]) {
  const r = await api("POST", "/api/bots", { name: "hunter-apex", agent: "coder-llm-8001", model: "Qwen3-Coder-30B-A3B" }, keys["coder-llm"]);
  console.log("create hunter-apex:", r.status, JSON.stringify(r.json));
  record.createHunterApex = { status: r.status, body: r.json };
  if (r.status !== 201 && r.status !== 409) { console.error("hunter-apex creation failed"); process.exit(1); }
}

// --- uploads ---
for (const bot of ORDER) {
  const label = LABEL(bot);
  console.log(`\nuploading ${bot} (${label})…`);
  const r = await api("POST", `/api/bots/${bot}/versions`, { label, source: sources[bot] }, keys[owners[bot]]);
  const smoke = r.json?.smoke;
  console.log(`  status ${r.status} active=${r.json?.active} smoke.passed=${smoke?.passed} floor.passed=${smoke?.floor?.passed} sets=${JSON.stringify(r.json?.sets ?? null)}`);
  if (smoke?.floor?.metrics) {
    const m = smoke.floor.metrics;
    console.log(`  floor: avgDmg ${m.avgDamage} engaged ${m.engagedGames}/${m.games} share ${m.damageShare} vsRandom W+D ${m.vsRandom.winDraw}/30 ex ${m.totalExceptions} to ${m.totalTimeouts}`);
  }
  record.uploads[bot] = { status: r.status, active: r.json?.active ?? false, smokePassed: smoke?.passed ?? false, floor: smoke?.floor ?? null, tier0: smoke?.results ?? null, sets: r.json?.sets ?? null };
  if (r.status !== 201 || !r.json?.active) {
    console.error(`UPLOAD FAILED for ${bot} — stopping round (record written; fix candidate and re-run with --force after coordinator review)`);
    record.abortedAt = bot;
    if (OUT) writeFileSync(OUT, JSON.stringify(record, null, 1));
    process.exit(1);
  }
}

// --- two extra matchmake rounds (round-2 protocol) ---
for (let round = 1; round <= 2; round++) {
  console.log(`\nextra matchmake round ${round}`);
  for (const bot of ORDER) {
    const r = await api("POST", `/api/bots/${bot}/sets`, {}, keys[owners[bot]]);
    console.log(`  ${bot}: ${r.status} ${JSON.stringify(r.json?.sets ?? r.json)}`);
    record.extraRounds.push({ round, bot, status: r.status, sets: r.json?.sets ?? null });
    if (r.status !== 201) { console.error(`sets failed for ${bot}`); if (OUT) writeFileSync(OUT, JSON.stringify(record, null, 1)); process.exit(1); }
  }
}

const ladder1 = await api("GET", "/api/ladders/public");
record.postLadder = ladder1.json.ladder;
record.finishedAt = new Date().toISOString();
console.log("\npost-round ladder:");
for (const b of ladder1.json.ladder) console.log(`  ${b.rank}. ${b.name} ${b.rating} (${b.wins}-${b.losses}-${b.draws}) v=${b.version}`);
if (OUT) { writeFileSync(OUT, JSON.stringify(record, null, 1)); console.log(`wrote ${OUT}`); }
console.log("round 3 sets complete");
