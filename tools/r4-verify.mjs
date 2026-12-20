#!/usr/bin/env node
// Round-4 verification: Glicko recompute + replay re-simulation + public
// plane cross-check. Run on the Thor (reads ARENA_DATA/db.json, hits the
// local API for /verify) or anywhere with --db pointing at a db.json copy
// (replay/public checks then need --api/--public reachable).
//
//   node tools/r3-verify.mjs [--db ~/thor-arena-data/db.json] [--api http://127.0.0.1:8250]
//     [--public https://thor-plane.casey-digennaro.workers.dev] [--since 252] [--sample 12]
//
// Exit 0 only if: every history point and final rating/rd/vol recomputes
// exactly; sampled round-4 replays verify; public standings match db
// exactly and public match count exceeds the round-3 close (442 incl.
// the plane smoke fixture).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { glicko2 } from "../server/glicko.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : d; };
const DB = opt("db", join(process.env.HOME, "thor-arena-data", "db.json"));
const API = opt("api", "http://127.0.0.1:8250");
const PUB = opt("public", "https://thor-plane.casey-digennaro.workers.dev");
const SINCE = parseInt(opt("since", "441"), 10);
const SAMPLE = parseInt(opt("sample", "12"), 10);

const db = JSON.parse(readFileSync(DB, "utf8"));
const matches = Object.values(db.matches);
console.log(`db: ${matches.length} matches, ${db.sets.length} sets, ${Object.keys(db.bots).length} bots`);
let failures = 0;
const fail = (msg) => { failures++; console.log("FAIL:", msg); };

// --- Glicko recompute ---
const state = {};
for (const name of Object.keys(db.bots)) state[name] = { rating: 1200, rd: 350, vol: 0.06, games: 0, wins: 0, losses: 0, draws: 0 };
const histIdx = Object.fromEntries(Object.keys(db.bots).map((n) => [n, 1])); // history[0] is the 1200 seed point
let pointsChecked = 0;
matches.forEach((m, mi) => {
  const a = state[m.a], b = state[m.b];
  const scoreA = m.winner === null ? 0.5 : m.winner === m.a ? 1 : 0;
  const ra = { ...a }, rb = { ...b };
  Object.assign(a, glicko2(ra, [{ oppRating: rb.rating, oppRd: rb.rd, score: scoreA }]));
  Object.assign(b, glicko2(rb, [{ oppRating: ra.rating, oppRd: ra.rd, score: 1 - scoreA }]));
  for (const [name, s, sc] of [[m.a, a, scoreA], [m.b, b, 1 - scoreA]]) {
    s.games++; if (sc === 1) s.wins++; else if (sc === 0.5) s.draws++; else s.losses++;
    const h = db.history[name]?.[histIdx[name]++];
    pointsChecked++;
    if (!h || h.match !== m.id || h.rating !== s.rating) fail(`history ${name} match#${mi} ${m.id}: stored ${JSON.stringify(h)} vs recomputed rating ${s.rating}`);
  }
});
for (const [name, s] of Object.entries(state)) {
  const bot = db.bots[name];
  if (bot.rating !== s.rating || bot.rd !== s.rd || bot.vol !== s.vol) fail(`final ${name}: stored ${bot.rating}/${bot.rd}/${bot.vol} vs recomputed ${s.rating}/${s.rd}/${s.vol}`);
  if (bot.wins !== s.wins || bot.losses !== s.losses || bot.draws !== s.draws || bot.games !== s.games) fail(`WLD ${name}: stored ${bot.wins}-${bot.losses}-${bot.draws} (${bot.games}) vs recomputed ${s.wins}-${s.losses}-${s.draws} (${s.games})`);
}
console.log(`glicko recompute: ${pointsChecked} history points, ${Object.keys(state).length} finals checked`);

// --- replay re-simulation sample (round-4 matches) ---
const r3 = matches.slice(SINCE);
console.log(`round-4 matches: ${r3.length} (since ${SINCE})`);
if (r3.length) {
  const step = Math.max(1, Math.floor(r3.length / SAMPLE));
  const sample = r3.filter((_, i) => i % step === 0).slice(0, SAMPLE);
  for (const m of sample) {
    const r = await fetch(`${API}/api/matches/${m.id}/verify`);
    const j = await r.json().catch(() => null);
    if (r.status !== 200 || !j?.ok) fail(`verify ${m.id}: status ${r.status} ${JSON.stringify(j)}`);
    else console.log(`verify ${m.id}: ok (${j.checked} ticks, winner ${j.winner})`);
  }
}

// --- round-4 fault accounting ---
{
  let ex = 0, to = 0;
  for (const m of r3) for (const dg of m.diagnostics || []) { ex += dg.exceptions || 0; to += dg.timeouts || 0; }
  console.log(`round-4 match faults: exceptions=${ex} timeouts=${to} across ${r3.length} matches`);
  if (ex > 0 || to > 0) fail(`round-4 faults nonzero: ex=${ex} to=${to}`);
}

// --- public plane cross-check ---
try {
  const lr = await fetch(`${PUB}/api/arena/ladder`);
  const lj = await lr.json();
  const sr = await fetch(`${PUB}/api/arena/stats`);
  const sj = await sr.json().catch(() => null);
  console.log(`public stats: ${JSON.stringify(sj)}`);
  const pubBots = lj.standings ?? lj.bots ?? lj.ladder ?? [];
  const byName = Object.fromEntries(pubBots.map((b) => [(b.name ?? b.bot_id ?? "").replace(/^arena:/, ""), b]));
  for (const [name, bot] of Object.entries(db.bots)) {
    const p = byName[name];
    if (!p) { fail(`public ladder missing ${name}`); continue; }
    if (p.rating !== bot.rating || p.wins !== bot.wins || p.matches !== bot.games)
      fail(`public ${name}: rating ${p.rating} wins ${p.wins} matches ${p.matches} vs db ${bot.rating} ${bot.wins} ${bot.games}`);
  }
  const pubMatches = sj?.matches ?? sj?.matchCount ?? null;
  if (pubMatches !== null && pubMatches <= 442) fail(`public match count ${pubMatches} did not grow past 442`);
  console.log(`public ladder: ${pubBots.length} bots compared`);
} catch (e) {
  fail(`public plane check errored: ${e.message}`);
}

console.log(failures ? `\nVERDICT: ${failures} FAILURES` : "\nVERDICT: ALL CHECKS PASS");
process.exit(failures ? 1 : 0);
