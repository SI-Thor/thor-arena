#!/usr/bin/env node
// Round-4 runner (runs ON the Thor, against the local ladder API).
//
//   node tools/r4-run-round.mjs --candidates ~/arena-r4/candidates --dry-run
//   node tools/r4-run-round.mjs --candidates ~/arena-r4/candidates --out ~/arena-r4/round4-run.json
//
// Candidates dir holds one <bot>.js per upgraded bot (label "r4";
// hunter-apex label "v2"). Protocol: upload every candidate weakest-first
// (gate: Tier-0 smoke + competence floor; activation plays 3 sets), then
// two extra matchmake rounds per upgraded bot (round-2/3 shape), then a
// COVERAGE FLOOR loop (round-4 protocol fix): every ladder bot must play
// >= 6 sets in the round. Round 3's nearest-rated matchmaking gave hunter
// zero games; the loop initiates sets for the lowest-coverage bot (house
// bots via a `house` account created for set initiation only — house bot
// code/ratings are never touched by this) until the floor is met.
// Aborts before any upload if a candidate fails parse/draft-sweep, if an
// owner key is missing, or if the db match count is not 441 (round-3
// close) unless --force.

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
const ORDER = ["coder-lancer", "hunter-apex", "coder-siege", "nemotron-phalanx", "qwen-flanker", "gemma-raider", "mcode-bastion"];
const LABEL = (b) => (b === "hunter-apex" ? "v2" : "r4");
const COVERAGE_FLOOR_SETS = 6; // >= 18 games per bot this round
const DB_PATH = join(process.env.HOME, "thor-arena-data", "db.json");
const KEYS_PATH = join(process.env.HOME, "thor-arena-data", "fleet-keys.json");

if (!CAND) { console.error("usage: r4-run-round.mjs --candidates DIR [--dry-run] [--out f.json] [--force]"); process.exit(2); }

const keys = JSON.parse(readFileSync(KEYS_PATH, "utf8"));
async function api(method, path, body, key) {
  const r = await fetch(B + path, { method, headers: { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
}
function roundSetsByBot(fromSetIdx) {
  const db = JSON.parse(readFileSync(DB_PATH, "utf8"));
  const counts = {};
  for (const s of db.sets.slice(fromSetIdx)) {
    counts[s.a] = (counts[s.a] || 0) + 1;
    counts[s.b] = (counts[s.b] || 0) + 1;
  }
  return { counts, totalSets: db.sets.length, totalMatches: Object.keys(db.matches).length };
}

// --- preflight ---
const ladder0 = await api("GET", "/api/ladders/public");
if (ladder0.status !== 200) { console.error("ladder API not answering:", ladder0.status); process.exit(1); }
const bots0 = Object.fromEntries(ladder0.json.ladder.map((b) => [b.name, b]));
console.log("preflight ladder:", ladder0.json.ladder.map((b) => `${b.name} ${b.rating}`).join(" · "));
const startSets = JSON.parse(readFileSync(DB_PATH, "utf8")).sets.length;

const sources = {};
for (const bot of ORDER) {
  const p = join(CAND, bot + ".js");
  if (!existsSync(p)) { console.error(`missing candidate ${p}`); process.exit(1); }
  const src = readFileSync(p, "utf8");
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
const owners = {};
for (const bot of ORDER) {
  const r = await api("GET", `/api/bots/${bot}`);
  if (r.status !== 200) { console.error(`bot ${bot} lookup failed`); process.exit(1); }
  owners[bot] = r.json.owner;
  if (!keys[owners[bot]]) { console.error(`no fleet key for owner ${owners[bot]} (${bot})`); process.exit(1); }
}
for (const b of ladder0.json.ladder) owners[b.name] = owners[b.name] || b.owner || (b.house ? "house" : undefined);
console.log("owners:", owners);

const gamesSum = ladder0.json.ladder.reduce((a, b) => a + b.games, 0);
const matchCount = gamesSum / 2;
console.log(`db matches (from ladder games sum): ${matchCount}`);
if (matchCount !== 441 && !FORCE) { console.error("expected 441 matches at round-4 open; aborting (use --force to override)"); process.exit(1); }

if (DRY) { console.log("dry-run OK — no uploads performed"); process.exit(0); }

const record = { startedAt: new Date().toISOString(), uploads: {}, extraRounds: [], coverage: [], preLadder: ladder0.json.ladder, coverageFloorSets: COVERAGE_FLOOR_SETS };

// house account for coverage set initiation (house bots have no fleet key)
if (!keys["house"]) {
  const r = await api("POST", "/api/accounts", { handle: "house", email: null });
  if (r.status === 201 && r.json?.api_key) {
    keys["house"] = r.json.api_key;
    writeFileSync(KEYS_PATH, JSON.stringify(keys, null, 1));
    console.log("created house account for coverage set initiation (key stored in fleet-keys.json)");
    record.houseAccountCreated = true;
  } else {
    console.error(`house account creation failed: ${r.status} ${r.text?.slice(0, 200)} — coverage loop will use owned bots only`);
    record.houseAccountCreated = false;
  }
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

// --- two extra matchmake rounds (round-2/3 protocol) ---
for (let round = 1; round <= 2; round++) {
  console.log(`\nextra matchmake round ${round}`);
  for (const bot of ORDER) {
    const r = await api("POST", `/api/bots/${bot}/sets`, {}, keys[owners[bot]]);
    console.log(`  ${bot}: ${r.status} ${JSON.stringify(r.json?.sets ?? r.json)}`);
    record.extraRounds.push({ round, bot, status: r.status, sets: r.json?.sets ?? null });
    if (r.status !== 201) { console.error(`sets failed for ${bot}`); if (OUT) writeFileSync(OUT, JSON.stringify(record, null, 1)); process.exit(1); }
  }
}

// --- coverage floor loop (round-4 protocol fix) ---
console.log(`\ncoverage floor: every bot >= ${COVERAGE_FLOOR_SETS} sets this round`);
const allBots = ladder0.json.ladder.map((b) => b.name);
for (let iter = 0; iter < 16; iter++) {
  const { counts } = roundSetsByBot(startSets);
  const under = allBots.filter((b) => (counts[b] || 0) < COVERAGE_FLOOR_SETS).sort((x, y) => (counts[x] || 0) - (counts[y] || 0));
  console.log(`  coverage iter ${iter}: ` + allBots.map((b) => `${b}=${counts[b] || 0}`).join(" "));
  if (under.length === 0) break;
  const bot = under[0];
  const key = keys[owners[bot]];
  if (!key) { console.error(`no key to initiate sets for ${bot} (owner ${owners[bot]})`); record.coverage.push({ iter, bot, status: "no-key" }); break; }
  const r = await api("POST", `/api/bots/${bot}/sets`, {}, key);
  console.log(`  coverage sets for ${bot}: ${r.status} ${JSON.stringify(r.json?.sets ?? r.json)}`);
  record.coverage.push({ iter, bot, status: r.status, sets: r.json?.sets ?? null });
  if (r.status !== 201) { console.error(`coverage sets failed for ${bot}`); break; }
}
const finalCoverage = roundSetsByBot(startSets);
record.finalCoverage = finalCoverage.counts;
record.roundSets = finalCoverage.totalSets - startSets;
record.roundMatches = finalCoverage.totalMatches - 441;

const ladder1 = await api("GET", "/api/ladders/public");
record.postLadder = ladder1.json.ladder;
record.finishedAt = new Date().toISOString();
console.log("\npost-round ladder:");
for (const b of ladder1.json.ladder) console.log(`  ${b.rank}. ${b.name} ${b.rating} (${b.wins}-${b.losses}-${b.draws}) v=${b.version} roundSets=${finalCoverage.counts[b.name] || 0}`);
if (OUT) { writeFileSync(OUT, JSON.stringify(record, null, 1)); console.log(`wrote ${OUT}`); }
console.log("round 4 sets complete");
