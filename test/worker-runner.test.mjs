// Worker-runner tests: the worker-thread match runner must be a pure
// execution move — same inputs, byte-identical replays — while keeping the
// HTTP thread responsive and failing cleanly on bad controllers.
//   (a) hash-identical replays, synchronous vs worker (8-match matrix)
//   (b) FIFO queue ordering under concurrent submission
//   (c) server responsiveness: GET /api/ladders/public latency sampled
//       during a running matchmake workload (p95 must stay < 200ms)
//   (d) failure paths: load-throwing controller, job timeout + respawn,
//       bad version submission leaves the server alive and db intact
import { runMatch, loadController, verifyReplay } from "../sim/arena-sim.mjs";
import { MatchRunner } from "../server/match-runner.mjs";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

let failures = 0;
const check = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"} ${name} ${extra}`); if (!cond) failures++; };
const sha = (s) => createHash("sha256").update(s).digest("hex");
const house = (n) => readFileSync(new URL(`../sdk/house/${n}.js`, import.meta.url), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (arr, q) => arr[Math.min(arr.length - 1, Math.floor(q * arr.length))];

function syncRun(a, b, seed, family, recordStates = false) {
  return runMatch(
    loadController(house(a), { seed, side: 0 }),
    loadController(house(b), { seed, side: 1 }),
    { seed, family, recordStates },
  );
}

// Replay identity, stated precisely. A replay's header + per-tick orders +
// state hashes are pure functions of (sources, seed, family) and must be
// byte-identical between threads. One field is not a pure function: the
// end line embeds diagnostics.timeouts, a wall-clock counter (sim counts a
// controller call slower than 50ms as a timeout via performance.now()).
// On an unloaded machine house controllers answer in microseconds and raw
// replay sha256s match exactly; under severe host contention either thread
// can trip the 50ms soft budget and the raw hashes differ in that counter
// alone — sync-vs-sync runs diverge the same way. So the hard identity
// check is the canonical replay sha256 (timeouts zeroed); the raw sha256
// is also compared and any raw difference must be confined to timeouts.
function canonicalReplay(replay) {
  const lines = replay.trim().split("\n").map((l) => JSON.parse(l));
  for (const d of lines[lines.length - 1].result.diagnostics) d.timeouts = 0;
  return lines.map((l) => JSON.stringify(l)).join("\n");
}
const timeoutPair = (r) => r.diagnostics.map((d) => d.timeouts).join("/");
function sameGame(work, sync) {
  return sha(canonicalReplay(work.replay)) === sha(canonicalReplay(sync.replay));
}

const runner = new MatchRunner();

// ---------- (a) hash identity: sync vs worker ----------
const MATRIX = [
  ["brawler", "holder", 42, "nature", false],
  ["hunter", "house-starter", 7, "city", false],
  ["house-starter", "brawler", 99, "bridge", false],
  ["random", "holder", 563353, "city", false],
  ["brawler", "hunter", 20261225, "bridge", false],
  ["holder", "random", 123456, "nature", false],
  ["house-starter", "hunter", 20261228, "city", false],
  ["random", "brawler", 777, "nature", true], // recordStates case
];
for (const [a, b, seed, family, recordStates] of MATRIX) {
  const sync = syncRun(a, b, seed, family, recordStates);
  const work = await runner.run({ ctrlSourceA: house(a), ctrlSourceB: house(b), seed, family, recordStates });
  const label = `${a} vs ${b} ${family}/${seed}${recordStates ? " +states" : ""}`;
  const rawEq = sha(work.replay) === sha(sync.replay);
  check(`(a) ${label}: canonical replay sha256 identical`, sameGame(work, sync), sha(canonicalReplay(work.replay)).slice(0, 12));
  check(`(a) ${label}: raw replay sha256 identical or timeouts-only difference`,
    rawEq || sameGame(work, sync),
    rawEq ? `raw identical ${sha(work.replay).slice(0, 12)}` : `timeouts sync=${timeoutPair(sync)} worker=${timeoutPair(work)} (host load)`);
  const diagNoTimeouts = (r) => JSON.stringify(r.diagnostics.map(({ timeouts, ...rest }) => rest));
  check(`(a) ${label}: result fields identical`,
    work.winner === sync.winner && work.reason === sync.reason && work.ticks === sync.ticks &&
    JSON.stringify(work.score) === JSON.stringify(sync.score) &&
    JSON.stringify(work.capture) === JSON.stringify(sync.capture) &&
    JSON.stringify(work.drafts) === JSON.stringify(sync.drafts) &&
    diagNoTimeouts(work) === diagNoTimeouts(sync) &&
    JSON.stringify(work.states) === JSON.stringify(sync.states),
    `winner=${work.winner} ${work.reason} ticks=${work.ticks}`);
  check(`(a) ${label}: worker replay verifies`, verifyReplay(work.replay).ok);
}

// ---------- (b) queue ordering ----------
{
  const jobs = [
    ["random", "holder", 11, "city"], ["house-starter", "brawler", 12, "bridge"],
    ["brawler", "hunter", 13, "nature"], ["holder", "random", 14, "nature"],
    ["hunter", "house-starter", 15, "city"], ["brawler", "holder", 16, "bridge"],
  ];
  const completionOrder = [];
  const results = await Promise.all(jobs.map(([a, b, seed, family], i) =>
    runner.run({ ctrlSourceA: house(a), ctrlSourceB: house(b), seed, family, recordStates: false })
      .then((r) => { completionOrder.push(i); return r; })));
  check("(b) jobs complete in submission order",
    JSON.stringify(completionOrder) === JSON.stringify([0, 1, 2, 3, 4, 5]),
    `order=${completionOrder.join(",")}`);
  check("(b) all queued results are real matches", results.every((r) => r.ticks > 0 && verifyReplay(r.replay).ok));
}

// ---------- (d1) load-failure rejects cleanly, runner survives ----------
{
  let err1 = null;
  try {
    await runner.run({ ctrlSourceA: "const controller = { tick() { return []; } }; throw new Error('boom-at-load');",
      ctrlSourceB: house("holder"), seed: 5, family: "nature", recordStates: false });
  } catch (e) { err1 = e; }
  check("(d) load-throwing controller rejects with its message", !!err1 && /boom-at-load/.test(err1.message), err1?.message);

  let err2 = null;
  try {
    await runner.run({ ctrlSourceA: "const notAController = 1;",
      ctrlSourceB: house("holder"), seed: 5, family: "nature", recordStates: false });
  } catch (e) { err2 = e; }
  check("(d) controller without tick rejects", !!err2 && /must define tick/.test(err2.message), err2?.message);

  const after = await runner.run({ ctrlSourceA: house("brawler"), ctrlSourceB: house("holder"), seed: 42, family: "nature", recordStates: false });
  check("(d) runner healthy after load failures", sameGame(after, syncRun("brawler", "holder", 42, "nature")));
}

// ---------- (d2) job timeout terminates + respawns the worker ----------
{
  const impatient = new MatchRunner({ timeoutMs: 1500 });
  // ~15-25ms of arithmetic per tick: legal per-call (< 60ms VM timeout, no
  // forfeit) but a full match runs several seconds — well past the 1500ms
  // job budget, with wide margins on both sides so VM load cannot flake it.
  const slowSource = `const controller = { tick(obs) { let s = 0; for (let i = 0; i < 2000000; i++) s += Math.sqrt(i); return obs.me.units.map(u => ({ id: u.id, move: [20, 14] })); } };`;
  let err = null;
  const tSlow = performance.now();
  try {
    await impatient.run({ ctrlSourceA: slowSource, ctrlSourceB: house("holder"), seed: 9, family: "nature", recordStates: false });
  } catch (e) { err = e; }
  check("(d) over-budget job rejects as timeout", !!err && /timed out/.test(err.message) && performance.now() - tSlow >= 1400,
    `${err?.message} after ${Math.round(performance.now() - tSlow)}ms`);
  check("(d) timeout counted a respawn", impatient.stats.timeouts === 1 && impatient.stats.respawns >= 1,
    `timeouts=${impatient.stats.timeouts} respawns=${impatient.stats.respawns}`);
  let recovered = null, recErr = null;
  try {
    recovered = await impatient.run({ ctrlSourceA: house("house-starter"), ctrlSourceB: house("brawler"), seed: 99, family: "bridge", recordStates: false });
  } catch (e) { recErr = e; }
  check("(d) respawned worker runs the next job correctly",
    !!recovered && sameGame(recovered, syncRun("house-starter", "brawler", 99, "bridge")),
    recErr ? recErr.message : "");
  await impatient.close();
}

// ---------- (c) + (d3) live server: responsiveness and bad-version survival ----------
const freePort = () => new Promise((res) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
});
const port = await freePort();
const dataDir = mkdtempSync(join(tmpdir(), "arena-worker-test-"));
const base = `http://127.0.0.1:${port}`;
const child = spawn("node", [new URL("../server/server.mjs", import.meta.url).pathname], {
  env: { ...process.env, ARENA_DATA: dataDir, ARENA_PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"],
});
let childLog = "";
child.stdout.on("data", (d) => childLog += d);
child.stderr.on("data", (d) => childLog += d);

async function req(method, path, body, key) {
  const t0 = performance.now();
  const r = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, ms: performance.now() - t0 };
}

try {
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    try { ready = (await req("GET", "/api/ladders/public")).status === 200; } catch {}
    if (!ready) await sleep(100);
  }
  check("(c) test server starts", ready, ready ? "" : childLog.slice(-400));

  const acct = await req("POST", "/api/accounts", { handle: "worker-tester", email: "t@example.com" });
  const key = acct.json.api_key;
  await req("POST", "/api/bots", { name: "worker-bot", agent: "test", model: "test" }, key);

  // Sample ladder latency while a 30-match workload runs (version submit =
  // 3 smoke + 9 matchmake games, then two set requests = 9 games each).
  const latencies = [];
  const inflight = [];
  let sampling = true;
  const sampler = setInterval(() => {
    if (!sampling) return;
    inflight.push(req("GET", "/api/ladders/public").then((r) => latencies.push(r.ms)).catch(() => {}));
  }, 25);

  const t0 = performance.now();
  const ver = await req("POST", "/api/bots/worker-bot/versions", { label: "v1", source: house("brawler") }, key);
  const sets1 = await req("POST", "/api/bots/worker-bot/sets", {}, key);
  const sets2 = await req("POST", "/api/bots/worker-bot/sets", {}, key);
  const workloadMs = performance.now() - t0;
  sampling = false;
  clearInterval(sampler);
  await Promise.allSettled(inflight);

  latencies.sort((x, y) => x - y);
  const p50 = pct(latencies, 0.50), p95 = pct(latencies, 0.95), max = latencies[latencies.length - 1];
  console.log(`  (c) workload=${Math.round(workloadMs)}ms samples=${latencies.length} p50=${p50.toFixed(1)}ms p95=${p95.toFixed(1)}ms max=${max.toFixed(1)}ms`);
  check("(c) workload succeeded (version + 2 set requests)", ver.status === 201 && sets1.status === 201 && sets2.status === 201,
    `statuses=${ver.status},${sets1.status},${sets2.status}`);
  check("(c) matches really ran during sampling", workloadMs > 1000 && latencies.length >= 20,
    `workload=${Math.round(workloadMs)}ms samples=${latencies.length}`);
  check("(c) ladder p95 latency < 200ms during matches", p95 < 200, `p95=${p95.toFixed(1)}ms p50=${p50.toFixed(1)}ms max=${max.toFixed(1)}ms`);

  const botAfter = await req("GET", "/api/bots/worker-bot");
  check("(c) all 27 games applied on main thread", botAfter.json.games === 27, `games=${botAfter.json.games}`);
  const recent = botAfter.json.recentMatches[0];
  const verify = await req("GET", `/api/matches/${recent.id}/verify`);
  check("(c) worker-played replay verifies via API", verify.json.ok === true, `match=${recent.id} checked=${verify.json.checked}`);

  // (d3) a version whose source throws at load: smoke fails cleanly (422),
  // no activation, server alive, and a good version afterwards still works.
  await req("POST", "/api/bots", { name: "fragile-bot", agent: "test", model: "test" }, key);
  const bad = await req("POST", "/api/bots/fragile-bot/versions",
    { label: "bad1", source: "throw new Error('explode-on-load');" }, key);
  check("(d) load-throwing version rejected 422", bad.status === 422 && bad.json.active === false &&
    bad.json.smoke.results.every((r) => !r.ok && /explode-on-load/.test(r.error || "")),
    `status=${bad.status} smoke=${JSON.stringify(bad.json?.smoke?.results?.map((r) => r.error))}`);
  const ladderAfterBad = await req("GET", "/api/ladders/public");
  check("(d) server alive after bad version", ladderAfterBad.status === 200);
  const fragile = await req("GET", "/api/bots/fragile-bot");
  check("(d) bad version not activated, db intact", fragile.json.activeVersion === null && fragile.json.games === 0);
  const good = await req("POST", "/api/bots/fragile-bot/versions", { label: "good1", source: house("hunter") }, key);
  check("(d) good version after bad one activates + plays", good.status === 201 && good.json.active === true, `status=${good.status}`);
} finally {
  child.kill("SIGKILL");
  await runner.close();
}

console.log(failures === 0 ? "\nWORKER RUNNER TESTS PASS" : `\n${failures} WORKER RUNNER FAILURES`);
process.exit(failures === 0 ? 0 : 1);
