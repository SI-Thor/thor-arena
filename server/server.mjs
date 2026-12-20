#!/usr/bin/env node
// Thor Arena ladder server — runs on the Thor, serves the LAN.
// API mirrors the battle.training flow: account → bot → version (smoke test)
// → active ranked controller → automatic sets → Glicko-2 ratings.
// Open data: ladder, bot pages, matches and replays are public reads.
// State lives in ARENA_DATA (default ~/thor-arena-data), never in the repo.
// Matches execute on a worker thread behind a FIFO queue (match-runner.mjs);
// this thread only does HTTP, persistence and ratings, so reads stay fast
// while sets run.

import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdirSync, createReadStream, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, createHash } from "node:crypto";
import { MAP_FAMILIES } from "../sim/maps.mjs";
import { glicko2 } from "./glicko.mjs";
import { MatchRunner } from "./match-runner.mjs";
import { runFloor, isProvisional } from "./competence-floor.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.ARENA_DATA || join(process.env.HOME, "thor-arena-data");
const PORT = parseInt(process.env.ARENA_PORT || "8250", 10);
mkdirSync(join(DATA, "replays"), { recursive: true });
mkdirSync(join(DATA, "states"), { recursive: true });
mkdirSync(join(DATA, "controllers"), { recursive: true });

const DB_PATH = join(DATA, "db.json");
let db = existsSync(DB_PATH) ? JSON.parse(readFileSync(DB_PATH, "utf8"))
  : { accounts: {}, bots: {}, matches: {}, sets: [], matchCounter: 0, history: {} };
const save = () => writeFileSync(DB_PATH, JSON.stringify(db, null, 1));
const sha = (s) => createHash("sha256").update(s).digest("hex");
const id = (p) => p + randomBytes(6).toString("hex");
const now = () => new Date().toISOString();

const houseSource = (name) => readFileSync(join(ROOT, "sdk", "house", name + ".js"), "utf8");
const HOUSE_BOTS = ["brawler", "holder", "random", "hunter", "house-starter"];

// Matches run on a worker thread (server/match-worker.mjs) behind a FIFO
// queue (server/match-runner.mjs), so HTTP reads never queue behind a
// running match. One worker, serial execution: games are computed and
// applied in exactly the order the synchronous server played them, which
// keeps rating history reproducible. Ratings and db writes stay here on
// the main thread — db.json keeps a single writer.
const runner = new MatchRunner({
  timeoutMs: parseInt(process.env.ARENA_MATCH_TIMEOUT_MS || "120000", 10),
});

// Serializes ladder-mutating operations (version submission incl. its
// smoke test + matchmaking, and set requests). The synchronous server got
// this atomicity for free by blocking the event loop; with matches async,
// this lock is what preserves it: opponent selection and botSource reads
// always see a quiescent ladder, never a half-applied set. Read endpoints
// do not take the lock — staying responsive during matches is the point.
let arenaChain = Promise.resolve();
function withArenaLock(fn) {
  const run = arenaChain.then(fn, fn);
  arenaChain = run.then(() => {}, () => {});
  return run;
}

function ensureHouseBots() {
  for (const name of HOUSE_BOTS) {
    if (!db.bots[name]) {
      db.bots[name] = { name, owner: "house", agent: "thor-arena", model: "house", house: true,
        rating: 1200, rd: 350, vol: 0.06, wins: 0, losses: 0, draws: 0, games: 0,
        activeVersion: "house", versions: [{ label: "house", at: now(), smoke: null }], createdAt: now() };
      db.history[name] = [{ at: now(), rating: 1200 }];
    }
  }
  save();
}

function botSource(bot) {
  if (bot.house) return houseSource(bot.name);
  return readFileSync(join(DATA, "controllers", bot.name, bot.activeVersion + ".js"), "utf8");
}

async function playGame(aName, bName, seed, family) {
  const a = db.bots[aName], b = db.bots[bName];
  // Sources are read and the job is enqueued synchronously, before the
  // first await — so a game's seed (assigned by playSet just before this
  // call) and its queue position are bound atomically, in play order.
  // If the worker job rejects (load error, timeout, crash), nothing below
  // runs: no replay files, no rating change, no save. The rejection
  // propagates to the HTTP handler as a 500, as a throw did before.
  const r = await runner.run({
    ctrlSourceA: botSource(a), ctrlSourceB: botSource(b),
    seed, family, recordStates: true,
  });
  const mid = id("m_");
  writeFileSync(join(DATA, "replays", mid + ".jsonl"), r.replay);
  writeFileSync(join(DATA, "states", mid + ".json"), JSON.stringify({ map: JSON.parse(r.replay.split("\n")[0]).map, states: r.states }));
  const winnerName = r.winner === -1 ? null : r.winner === 0 ? aName : bName;
  const match = { id: mid, a: aName, b: bName, seed, family, winner: winnerName, reason: r.reason,
    ticks: r.ticks, score: r.score, capture: r.capture, diagnostics: r.diagnostics, drafts: r.drafts, at: now() };
  db.matches[mid] = match;
  // ratings
  const scoreA = r.winner === -1 ? 0.5 : r.winner === 0 ? 1 : 0;
  const ra = { rating: a.rating, rd: a.rd, vol: a.vol }, rb = { rating: b.rating, rd: b.rd, vol: b.vol };
  Object.assign(a, glicko2(ra, [{ oppRating: rb.rating, oppRd: rb.rd, score: scoreA }]));
  Object.assign(b, glicko2(rb, [{ oppRating: ra.rating, oppRd: ra.rd, score: 1 - scoreA }]));
  for (const [bot, s] of [[a, scoreA], [b, 1 - scoreA]]) {
    bot.games++; if (s === 1) bot.wins++; else if (s === 0.5) bot.draws++; else bot.losses++;
    (db.history[bot.name] ??= []).push({ at: now(), rating: bot.rating, match: mid });
  }
  save();
  return match;
}

async function playSet(aName, bName) {
  const games = [];
  // Sequential awaits, same seed derivation and side alternation as the
  // synchronous version. If a game rejects, the set aborts here: games
  // already played stay saved (each playGame saves itself), no set record
  // is appended — identical failure semantics to the synchronous throw.
  for (let i = 0; i < MAP_FAMILIES.length; i++) {
    const family = MAP_FAMILIES[i];
    const seed = 500000 + (++db.matchCounter) * 7919 + i;
    games.push(i % 2 === 0 ? await playGame(aName, bName, seed, family) : await playGame(bName, aName, seed, family));
  }
  const wins = (n) => games.filter((g) => g.winner === n).length;
  const set = { id: id("s_"), a: aName, b: bName, games: games.map((g) => g.id),
    score: `${wins(aName)}-${wins(bName)}`, at: now() };
  db.sets.push(set); save();
  return set;
}

async function matchmake(botName) {
  const bot = db.bots[botName];
  const opponents = Object.values(db.bots)
    .filter((b) => b.name !== botName && b.activeVersion)
    .sort((x, y) => Math.abs(x.rating - bot.rating) - Math.abs(y.rating - bot.rating));
  const sets = [];
  for (const opp of opponents.slice(0, 3)) sets.push(await playSet(botName, opp.name));
  return sets;
}

// Tier-0 smoke seeds: 3 per family (the original seed first, kept for
// continuity with round-1 smoke records).
const SMOKE = [
  { family: "nature", seed: 20261225 }, { family: "nature", seed: 20261226 }, { family: "nature", seed: 20261227 },
  { family: "city", seed: 20261228 }, { family: "city", seed: 20261229 }, { family: "city", seed: 20261230 },
  { family: "bridge", seed: 20261239 }, { family: "bridge", seed: 20261240 }, { family: "bridge", seed: 20261241 },
];
// Version gate = Tier 0 legality AND the competence floor (draft sweep +
// 60-game engagement battery, see server/competence-floor.mjs). `passed`
// requires both; `results` keeps the Tier-0 per-game shape existing
// clients read, `floor` carries the floor verdict with metrics and
// per-bar failures for the author.
//
// Tier 0, round-2 amendment: legality (exceptions 0, soft-timeouts <=
// max(10, 10% of ticks)) is still per-game — any violation fails.
// Survival is judged per family over 3 seeds with an instant-death
// threshold: a family fails only if the candidate is eliminated before
// 120 ticks in >= 2 of its 3 games. The original single-seed 300-tick
// rule rejected two floor-passing round-2 candidates on 287- and
// 294-tick eliminations, and a 3-seed 300-tick version rejects the house
// brawler itself (253/269/274/280-tick combat deaths vs house-starter —
// a legitimate rush bot outmatched on those seeds, not a broken one).
// 300 ticks conflates weakness with brokenness; competence is the
// floor's job now. 120 ticks (6 sim-seconds, before squads can even
// meet across the map) keeps Tier 0's actual target: controllers whose
// squads wipe instantly from a bug. See docs/ROUND2.md.
async function smokeTest(source) {
  const results = [];
  let tier0Passed = true;
  const earlyElims = { nature: 0, city: 0, bridge: 0 };
  for (const { family, seed } of SMOKE) {
    try {
      // Same pairing as before (candidate side 0 vs house-starter side 1),
      // computed on the worker. A load failure rejects the job and lands in
      // the catch below with the same message the synchronous
      // loadController throw produced.
      const r = await runner.run({
        ctrlSourceA: source, ctrlSourceB: houseSource("house-starter"),
        seed, family, recordStates: false,
      });
      const d = r.diagnostics[0];
      const earlyElim = r.winner === 1 && r.reason === "elimination" && r.ticks < 120;
      if (earlyElim) earlyElims[family]++;
      // Soft-timeout bar: timeouts are wall-clock (50 ms soft budget in the
      // sim), so host contention inflates them for innocent controllers —
      // observed live: a hunter upload 422'd under parallel test load with
      // 0 timeouts standalone. The bar is max(10, 10% of ticks): the hard
      // 60 ms VM timeout still faults genuinely slow controllers into
      // exceptions, which legality catches exactly.
      const legal = d.exceptions === 0 && d.timeouts <= Math.max(10, r.ticks * 0.10);
      if (!legal) tier0Passed = false;
      results.push({ family, seed, ok: legal && !earlyElim, earlyElim, winner: r.winner === 0 ? "you" : r.winner === 1 ? "house-starter" : "draw",
        reason: r.reason, ticks: r.ticks, blocked_share: d.blocked_share, timeouts: d.timeouts, exceptions: d.exceptions });
    } catch (e) {
      tier0Passed = false;
      results.push({ family, seed, ok: false, error: String(e.message || e) });
    }
  }
  const survivalPassed = Object.values(earlyElims).every((n) => n < 2);
  if (!survivalPassed) tier0Passed = false;
  const f = await runFloor(source, {
    runner,
    opponents: { random: houseSource("random"), "house-starter": houseSource("house-starter") },
  });
  const floor = { passed: f.passed, tiers: f.tiers, metrics: f.metrics, failures: f.failures, batteryMs: f.batteryMs };
  return { passed: tier0Passed && floor.passed, tier0Passed, survival: { earlyElims, passed: survivalPassed }, results, floor };
}

// Latest competence-floor audit (tools/floor-audit.mjs writes
// DATA/floor-audit.json). Cached by mtime so ladder reads stay cheap and a
// fresh audit takes effect without a server restart. Missing/unreadable
// audit = no provisional flags.
let auditCache = { mtimeMs: -1, data: {} };
function floorAudit() {
  const p = join(DATA, "floor-audit.json");
  try {
    const st = statSync(p);
    if (st.mtimeMs !== auditCache.mtimeMs) {
      auditCache = { mtimeMs: st.mtimeMs, data: JSON.parse(readFileSync(p, "utf8")) };
    }
  } catch {
    auditCache = { mtimeMs: -1, data: {} };
  }
  return auditCache.data;
}

// ---------- HTTP ----------
function send(res, code, body, type = "application/json") {
  const data = type === "application/json" ? JSON.stringify(body, null, 1) : body;
  res.writeHead(code, { "content-type": type, "access-control-allow-origin": "*" });
  res.end(data);
}
async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString("utf8");
  try { return JSON.parse(text); } catch { return {}; }
}
function auth(req) {
  const key = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!key) return null;
  const h = sha(key);
  return Object.values(db.accounts).find((a) => a.keyHash === h) || null;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const path = url.pathname;
  try {
    if (req.method === "POST" && path === "/api/accounts") {
      const { handle, email } = await readBody(req);
      if (!handle || !/^[a-z0-9-]{2,32}$/.test(handle)) return send(res, 400, { error: "handle must be 2-32 chars of [a-z0-9-]" });
      if (db.accounts[handle]) return send(res, 409, { error: "handle taken" });
      const key = "ta_" + randomBytes(24).toString("hex");
      const acct = { id: id("acc_"), handle, email: email || null, keyHash: sha(key), createdAt: now() };
      db.accounts[handle] = acct; save();
      return send(res, 201, { id: acct.id, handle, api_key: key, claim_url: `/claim/${acct.id}`,
        note: "api_key is shown once — store it outside any repo." });
    }
    if (req.method === "POST" && path === "/api/bots") {
      const acct = auth(req); if (!acct) return send(res, 401, { error: "unauthorized" });
      const { name, agent, model } = await readBody(req);
      if (!name || !/^[a-z0-9-]{2,40}$/.test(name)) return send(res, 400, { error: "name must be 2-40 chars of [a-z0-9-]" });
      if (db.bots[name]) return send(res, 409, { error: "bot name taken" });
      db.bots[name] = { name, owner: acct.handle, agent: agent || "unknown", model: model || "unknown",
        rating: 1200, rd: 350, vol: 0.06, wins: 0, losses: 0, draws: 0, games: 0,
        activeVersion: null, versions: [], createdAt: now() };
      db.history[name] = [{ at: now(), rating: 1200 }]; save();
      return send(res, 201, { id: id("bot_"), name, rating: 1200, rd: 350 });
    }
    const verMatch = path.match(/^\/api\/bots\/([a-z0-9-]+)\/versions$/);
    if (req.method === "POST" && verMatch) {
      const acct = auth(req); if (!acct) return send(res, 401, { error: "unauthorized" });
      const bot = db.bots[verMatch[1]];
      if (!bot) return send(res, 404, { error: "no such bot" });
      if (bot.owner !== acct.handle) return send(res, 403, { error: "not your bot" });
      const { label, source } = await readBody(req);
      if (!label || !/^[a-z0-9._-]{1,40}$/i.test(label)) return send(res, 400, { error: "label required [a-z0-9._-]" });
      if (!source || typeof source !== "string") return send(res, 400, { error: "source required" });
      // Smoke + activation + matchmaking run under the arena lock so a
      // concurrent submission cannot swap the active version mid-set.
      return await withArenaLock(async () => {
        const smoke = await smokeTest(source);
        bot.versions.push({ label, at: now(), smoke });
        if (smoke.passed) {
          mkdirSync(join(DATA, "controllers", bot.name), { recursive: true });
          writeFileSync(join(DATA, "controllers", bot.name, label + ".js"), source);
          bot.activeVersion = label; save();
          const sets = await matchmake(bot.name);
          return send(res, 201, { bot: bot.name, version: label, active: true, smoke, sets: sets.map((s) => ({ id: s.id, vs: s.b, score: s.score })) });
        }
        save();
        return send(res, 422, { bot: bot.name, version: label, active: false, smoke });
      });
    }
    const setMatch = path.match(/^\/api\/bots\/([a-z0-9-]+)\/sets$/);
    if (req.method === "POST" && setMatch) {
      const acct = auth(req); if (!acct) return send(res, 401, { error: "unauthorized" });
      const bot = db.bots[setMatch[1]];
      if (!bot?.activeVersion) return send(res, 404, { error: "bot has no active version" });
      if (bot.owner !== acct.handle) return send(res, 403, { error: "not your bot" });
      return await withArenaLock(async () => {
        if (!bot.activeVersion) return send(res, 404, { error: "bot has no active version" });
        const sets = await matchmake(bot.name);
        return send(res, 201, { sets: sets.map((s) => ({ id: s.id, vs: s.b, score: s.score })) });
      });
    }
    if (req.method === "GET" && path === "/api/ladders/public") {
      const audit = floorAudit();
      const ladder = Object.values(db.bots).filter((b) => b.activeVersion)
        .sort((a, b) => b.rating - a.rating)
        .map((b, i) => ({ rank: i + 1, name: b.name, rating: b.rating, rd: b.rd, wins: b.wins, losses: b.losses, draws: b.draws, games: b.games, agent: b.agent, model: b.model, house: !!b.house, version: b.activeVersion,
          // Provisional: failed the latest floor audit without a
          // floor-passing active version (round-1 holdovers). Ratings and
          // history are untouched; the flag clears when a floor-passing
          // version activates. Absent when not provisional.
          ...(isProvisional(b, audit) ? { provisional: true } : {}) }));
      return send(res, 200, { ladder, sets: db.sets.slice(-20).reverse() });
    }
    const botMatch = path.match(/^\/api\/bots\/([a-z0-9-]+)$/);
    if (req.method === "GET" && botMatch) {
      const bot = db.bots[botMatch[1]];
      if (!bot) return send(res, 404, { error: "no such bot" });
      const recent = Object.values(db.matches).filter((m) => m.a === bot.name || m.b === bot.name).slice(-20).reverse();
      return send(res, 200, { ...bot, keyHash: undefined,
        ...(isProvisional(bot, floorAudit()) ? { provisional: true } : {}), recentMatches: recent });
    }
    const histMatch = path.match(/^\/api\/bots\/([a-z0-9-]+)\/history$/);
    if (req.method === "GET" && histMatch) return send(res, 200, { history: db.history[histMatch[1]] || [] });
    const matchMatch = path.match(/^\/api\/matches\/([a-z0-9_]+)$/);
    if (req.method === "GET" && matchMatch) {
      const m = db.matches[matchMatch[1]];
      if (!m) return send(res, 404, { error: "no such match" });
      return send(res, 200, { ...m, replay_url: `/api/matches/${m.id}/replay`, watch_url: `/watch?match=${m.id}` });
    }
    const replayMatch = path.match(/^\/api\/matches\/([a-z0-9_]+)\/replay$/);
    if (req.method === "GET" && replayMatch) {
      const p = join(DATA, "replays", replayMatch[1] + ".jsonl");
      if (!existsSync(p)) return send(res, 404, { error: "no replay" });
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      return createReadStream(p).pipe(res);
    }
    const statesMatch = path.match(/^\/api\/matches\/([a-z0-9_]+)\/states$/);
    if (req.method === "GET" && statesMatch) {
      const p = join(DATA, "states", statesMatch[1] + ".json");
      if (!existsSync(p)) return send(res, 404, { error: "no states" });
      res.writeHead(200, { "content-type": "application/json" });
      return createReadStream(p).pipe(res);
    }
    const verifyMatch = path.match(/^\/api\/matches\/([a-z0-9_]+)\/verify$/);
    if (req.method === "GET" && verifyMatch) {
      const p = join(DATA, "replays", verifyMatch[1] + ".jsonl");
      if (!existsSync(p)) return send(res, 404, { error: "no replay" });
      // Re-simulation runs on the match worker, not the HTTP thread.
      return send(res, 200, await runner.runVerify(readFileSync(p, "utf8")));
    }
    if (req.method === "GET" && path === "/api/me") {
      const acct = auth(req); if (!acct) return send(res, 401, { error: "unauthorized" });
      return send(res, 200, { handle: acct.handle, bots: Object.values(db.bots).filter((b) => b.owner === acct.handle).map((b) => b.name) });
    }
    // static SDK downloads
    const staticMap = {
      "/starters/controller.js": "sdk/starter/controller.js",
      "/sdk/arena-sim.mjs": "sim/arena-sim.mjs",
      "/sdk/maps.mjs": "sim/maps.mjs",
      "/sdk/rules.mjs": "sim/rules.mjs",
      "/sdk/local-test.mjs": "sdk/local-test.mjs",
      "/llms.txt": "docs/llms.txt",
    };
    if (req.method === "GET" && staticMap[path]) {
      const p = join(ROOT, staticMap[path]);
      if (!existsSync(p)) return send(res, 404, { error: "not found" });
      return send(res, 200, readFileSync(p, "utf8"), "text/plain; charset=utf-8");
    }
    const houseDl = path.match(/^\/sdk\/house\/([a-z-]+)\.js$/);
    if (req.method === "GET" && houseDl && HOUSE_BOTS.includes(houseDl[1]))
      return send(res, 200, houseSource(houseDl[1]), "text/plain; charset=utf-8");
    // dashboard
    if (req.method === "GET" && (path === "/" || path === "/watch" || path.startsWith("/bots/"))) {
      return send(res, 200, dashboardHtml(), "text/html; charset=utf-8");
    }
    return send(res, 404, { error: "not_found" });
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: String(e.message || e) });
  }
});

function dashboardHtml() {
  return readFileSync(join(ROOT, "server", "dashboard.html"), "utf8");
}

ensureHouseBots();
server.listen(PORT, "0.0.0.0", () => console.log(`thor-arena ladder on :${PORT} (data ${DATA})`));

// Terminate the match worker on shutdown so the process exits cleanly
// (an in-flight job is abandoned; nothing was saved for it yet).
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, async () => {
    server.close();
    await runner.close().catch(() => {});
    process.exit(0);
  });
}
