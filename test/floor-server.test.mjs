// Floor server integration: the upload gate, the audit tool, and the
// provisional flag, end to end against a live server on a temp data dir.
//   - an inert upload (gemma-raider v2) is rejected 422 with floor
//     diagnostics even though Tier-0 legality passes;
//   - a competent upload (hunter source) activates with smoke.floor metrics;
//   - tools/floor-audit.mjs audits active bots and writes floor-audit.json;
//   - an audit-failed house bot shows provisional:true on the ladder and
//     bot detail, while a floor-passed upload is immune to the flag.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";

let failures = 0;
const check = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"} ${name} ${extra}`); if (!cond) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
});

const port = await freePort();
const dataDir = mkdtempSync(join(tmpdir(), "arena-floor-server-test-"));
const base = `http://127.0.0.1:${port}`;
const child = spawn("node", [new URL("../server/server.mjs", import.meta.url).pathname], {
  env: { ...process.env, ARENA_DATA: dataDir, ARENA_PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"],
});
let childLog = "";
child.stdout.on("data", (d) => childLog += d);
child.stderr.on("data", (d) => childLog += d);

async function req(method, path, body, key) {
  const r = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json };
}

try {
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    try { ready = (await req("GET", "/api/ladders/public")).status === 200; } catch {}
    if (!ready) await sleep(100);
  }
  check("test server starts", ready, ready ? "" : childLog.slice(-400));

  const acct = await req("POST", "/api/accounts", { handle: "floor-tester", email: "t@example.com" });
  const key = acct.json.api_key;

  // Inert upload: Tier-0 legality passes (hill-lock losses), floor rejects.
  await req("POST", "/api/bots", { name: "inert-bot", agent: "test", model: "test" }, key);
  const gemma = readFileSync(new URL("../bots/gemma-raider/v2.js", import.meta.url), "utf8");
  const bad = await req("POST", "/api/bots/inert-bot/versions", { label: "v2", source: gemma }, key);
  check("inert upload rejected 422, not active", bad.status === 422 && bad.json.active === false, `status=${bad.status}`);
  check("422 carries floor verdict (draft tier failed)",
    bad.json.smoke.floor.passed === false && bad.json.smoke.floor.tiers.draft === false);
  check("422 floor failures name the draft seeds",
    bad.json.smoke.floor.failures.some((f) => f.startsWith("draft: seed 500000")));
  check("Tier-0 legality alone would have passed it", bad.json.smoke.tier0Passed === true && bad.json.smoke.passed === false);
  const inert = await req("GET", "/api/bots/inert-bot");
  check("rejected version recorded with floor record, never active",
    inert.json.activeVersion === null && inert.json.versions[0].smoke.floor.passed === false);

  // Competent upload activates with floor metrics.
  await req("POST", "/api/bots", { name: "real-bot", agent: "test", model: "test" }, key);
  const hunter = readFileSync(new URL("../sdk/house/hunter.js", import.meta.url), "utf8");
  const good = await req("POST", "/api/bots/real-bot/versions", { label: "v1", source: hunter }, key);
  check("competent upload activates 201", good.status === 201 && good.json.active === true, `status=${good.status}`);
  check("201 smoke.floor passed with 60-game metrics",
    good.json.smoke.floor.passed === true && good.json.smoke.floor.metrics.games === 60 &&
    good.json.smoke.floor.metrics.avgDamage >= 50,
    `avgDmg=${good.json.smoke.floor.metrics.avgDamage} batteryMs=${good.json.smoke.floor.batteryMs}`);

  // Audit tool: covers active bots only, house bots pass.
  const auditOut = execFileSync("node", [new URL("../tools/floor-audit.mjs", import.meta.url).pathname], {
    env: { ...process.env, ARENA_DATA: dataDir }, encoding: "utf8", timeout: 300000,
  });
  check("audit tool exits clean (house bots pass)", auditOut.includes("wrote"));
  const audit = JSON.parse(readFileSync(join(dataDir, "floor-audit.json"), "utf8"));
  check("audit covers house + active fleet bots, skips inactive",
    audit["random"]?.passed === true && audit["real-bot"]?.passed === true && !("inert-bot" in audit));
  let ladder = (await req("GET", "/api/ladders/public")).json.ladder;
  check("no provisional flags after a clean audit", ladder.every((b) => !b.provisional));

  // Doctor the audit: both a house bot and the floor-passed upload "fail".
  // Only the house bot (no floor pass on record) may be flagged.
  audit["random"].passed = false;
  audit["real-bot"].passed = false;
  writeFileSync(join(dataDir, "floor-audit.json"), JSON.stringify(audit, null, 1));
  ladder = (await req("GET", "/api/ladders/public")).json.ladder;
  const rnd = ladder.find((b) => b.name === "random");
  const real = ladder.find((b) => b.name === "real-bot");
  check("audit-failed house bot is provisional:true", rnd.provisional === true);
  check("floor-passed upload is immune to the audit flag", real.provisional === undefined);
  check("provisional leaves rating and record intact", typeof rnd.rating === "number" && rnd.games >= 0);
  const rndDetail = await req("GET", "/api/bots/random");
  check("bot detail carries provisional", rndDetail.json.provisional === true);
} finally {
  child.kill("SIGKILL");
}

console.log(failures === 0 ? "\nFLOOR SERVER TESTS PASS" : `\n${failures} FLOOR SERVER FAILURES`);
process.exit(failures === 0 ? 0 : 1);
