// Thor Plane slice-1 local smoke proof.
//
// Self-contained: generates a random test secret into a temporary .dev.vars
// (deleted afterwards), applies D1 migrations to a throwaway local persist
// dir under /tmp, starts `wrangler dev --local` (miniflare D1/R2/KV — no
// Cloudflare auth, no live calls), runs the ingest → publish assertions,
// then kills the dev server and cleans up.
//
// Evidence: ../../evidence/worker-local-test.log (full transcript) and
// ../../evidence/worker-local-test-summary.json ({pass, assertions:[...]}).
// Exit code 0 iff every assertion passes. The test secret is never logged.

import { spawn, execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const cfDir = path.resolve(testDir, "..");
const evidenceDir = path.resolve(cfDir, "..", "evidence");
const logPath = path.join(evidenceDir, "worker-local-test.log");
const summaryPath = path.join(evidenceDir, "worker-local-test-summary.json");
const wranglerBin = path.join(cfDir, "node_modules", ".bin", "wrangler");
const devVarsPath = path.join(cfDir, ".dev.vars");
const devVarsBackup = path.join(cfDir, ".dev.vars.smoke-backup");

const transcript = [];
const assertions = [];

function log(line = "") {
  const stamped = `[${new Date().toISOString()}] ${line}`;
  transcript.push(stamped);
  console.log(stamped);
}

function logRaw(text) {
  for (const line of String(text).replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/)) {
    if (line.trim() !== "") log(`  | ${line}`);
  }
}

function assert(name, ok, detail) {
  assertions.push({ name, ok: Boolean(ok), detail: String(detail ?? "") });
  log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
}

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd: cfDir, timeout: 180_000, maxBuffer: 16 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code ?? 1) : 0, stdout: stdout ?? "", stderr: stderr ?? "" });
    });
  });
}

const env = { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false", NO_COLOR: "1" };

// --- Fixture ---------------------------------------------------------------

const MATCH_ID = "arena-smoke-0001";
const replayText =
  [
    JSON.stringify({ type: "hello", sim_version: "arena-sim-0.1.0", ruleset_version: "arena-rules-0", seed: 42, map_family: "smoke-arena" }),
    JSON.stringify({ type: "tick", tick: 1, events: [{ bot: "arena:smoke-brawler", action: "advance" }] }),
    JSON.stringify({ type: "tick", tick: 2, events: [{ bot: "arena:smoke-holder", action: "hold" }] }),
    JSON.stringify({ type: "end", winner: "arena:smoke-brawler", ticks: 2 }),
  ].join("\n") + "\n";
const replaySha = sha256Hex(replayText);
const finalStateHash = sha256Hex(`${MATCH_ID}-final-state`);

const matchPayload = {
  match_id: MATCH_ID,
  season_id: "arena-s0-smoke",
  played_at: "2026-12-19T12:00:00Z",
  map_family: "smoke-arena",
  seed: 42,
  sim_version: "arena-sim-0.1.0",
  ruleset_version: "arena-rules-0",
  winner_bot_id: "arena:smoke-brawler",
  final_state_hash: finalStateHash,
  replay_sha256: replaySha,
  source: "smoke-fixture",
  smoke: true,
  participants: [
    {
      bot_id: "arena:smoke-brawler",
      name: "Smoke Brawler",
      version: "1",
      author_seat: "smoke-fixture",
      author_model: "fixture",
      placement: 1,
      score: 100,
      rating_before: 1500,
      rating_after: 1520.5,
      rd_after: 290,
      vol_after: 0.06,
      draft_style: "aggressive",
      smoke_status: "pass",
      smoke_seeds: [42],
    },
    {
      bot_id: "arena:smoke-holder",
      name: "Smoke Holder",
      version: "1",
      author_seat: "smoke-fixture",
      author_model: "fixture",
      placement: 2,
      score: 40,
      rating_before: 1500,
      rating_after: 1479.5,
      rd_after: 290,
      vol_after: 0.06,
      draft_style: "defensive",
      smoke_status: "pass",
      smoke_seeds: [42],
    },
  ],
};

// --- Harness ----------------------------------------------------------------

let server = null;
let persistDir = null;
let hadDevVars = false;
const secret = randomBytes(24).toString("hex"); // temp only; deleted with .dev.vars

async function http(base, method, p, { auth, headers = {}, body } = {}) {
  const h = { ...headers };
  let authNote = "auth: none";
  if (auth === "good") {
    h.authorization = `Bearer ${secret}`;
    authNote = "auth: bearer (redacted)";
  } else if (auth === "wrong") {
    h.authorization = "Bearer wrong-secret-value";
    authNote = "auth: wrong bearer (redacted)";
  }
  log(`> ${method} ${p} (${authNote})`);
  const res = await fetch(`${base}${p}`, { method, headers: h, body });
  const text = await res.text();
  log(`< ${res.status} ${res.headers.get("content-type") ?? ""} (${text.length} bytes)`);
  return { status: res.status, headers: res.headers, text };
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function waitReady(base, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = "";
  while (Date.now() < deadline) {
    if (server && server.exitCode !== null) throw new Error(`wrangler dev exited early with code ${server.exitCode}`);
    try {
      const res = await fetch(`${base}/api/health`);
      const text = await res.text();
      if (res.status === 200) {
        log(`dev server ready: GET /api/health -> 200 ${text.slice(0, 200)}`);
        return;
      }
      lastErr = `status ${res.status}`;
    } catch (e) {
      lastErr = e.message;
    }
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new Error(`dev server not ready within ${timeoutMs}ms (last: ${lastErr})`);
}

async function main() {
  fs.mkdirSync(evidenceDir, { recursive: true });
  log("Thor Plane slice-1 local smoke test");
  log(`cloudflare dir: ${cfDir}`);
  log(`evidence dir:   ${evidenceDir}`);

  const version = await run(wranglerBin, ["--version"], { env });
  log(`wrangler version: ${version.stdout.trim().split("\n").pop()}`);

  persistDir = fs.mkdtempSync(path.join(os.tmpdir(), "thor-plane-smoke-"));
  log(`persist dir: ${persistDir}`);

  // Temp secret in .dev.vars (back up any pre-existing file, restore after).
  hadDevVars = fs.existsSync(devVarsPath);
  if (hadDevVars) fs.renameSync(devVarsPath, devVarsBackup);
  fs.writeFileSync(devVarsPath, `INGEST_SECRET=${secret}\n`, { mode: 0o600 });
  log("wrote temp .dev.vars with a random test secret (value not logged; file deleted at cleanup)");

  // Apply migrations to the local D1.
  log("applying D1 migrations (local)...");
  // No -y flag: wrangler 4.152 rejects it as unknown; CI=true (set in env
  // above) makes migrations apply non-interactively.
  const mig = await run(wranglerBin, ["d1", "migrations", "apply", "ARENA_DB", "--local", "--persist-to", persistDir], { env });
  logRaw(mig.stdout);
  logRaw(mig.stderr);
  assert("migrations apply cleanly", mig.code === 0, `exit code ${mig.code}`);
  if (mig.code !== 0) throw new Error("migrations failed; aborting");

  // Start the dev server.
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  log(`starting wrangler dev --local on ${base} ...`);
  server = spawn(
    wranglerBin,
    ["dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", persistDir, "--show-interactive-dev-session=false"],
    { cwd: cfDir, env, stdio: ["ignore", "pipe", "pipe"] }
  );
  server.stdout.on("data", (d) => logRaw(d));
  server.stderr.on("data", (d) => logRaw(d));
  await waitReady(base);

  // (i) health + tenant registry
  {
    const r = await http(base, "GET", "/api/health");
    const j = tryJson(r.text);
    const neon = j?.tenants?.find((t) => t.game === "neon-brass");
    assert(
      "health reports ok with neon-brass registered-but-disabled",
      r.status === 200 && j?.ok === true && neon && neon.enabled === false,
      `status=${r.status} ok=${j?.ok} neon-brass enabled=${neon?.enabled}`
    );
  }

  // (j) neon-brass routes return 501 JSON with onboarding pointer
  {
    const r = await http(base, "GET", "/api/neon-brass/ladder");
    const j = tryJson(r.text);
    assert(
      "neon-brass route returns 501 with onboarding pointer",
      r.status === 501 && j?.error === "tenant_not_onboarded" && typeof j?.onboarding === "string" && j.onboarding.length > 20,
      `status=${r.status} error=${j?.error}`
    );
  }

  // (a) ingest replay with wrong secret -> 401
  {
    const r = await http(base, "POST", `/api/arena/ingest/replay/${MATCH_ID}`, {
      auth: "wrong",
      headers: { "x-replay-sha256": replaySha, "content-type": "application/x-ndjson" },
      body: replayText,
    });
    assert("(a) replay ingest with wrong secret -> 401", r.status === 401, `status=${r.status}`);
  }

  // (b) ingest replay with bad hash -> 422
  {
    const r = await http(base, "POST", `/api/arena/ingest/replay/${MATCH_ID}`, {
      auth: "good",
      headers: { "x-replay-sha256": "0".repeat(64), "content-type": "application/x-ndjson" },
      body: replayText,
    });
    assert("(b) replay ingest with bad hash -> 422", r.status === 422, `status=${r.status}`);
  }

  // (c) ingest smoke replay + match -> 200
  {
    const r1 = await http(base, "POST", `/api/arena/ingest/replay/${MATCH_ID}`, {
      auth: "good",
      headers: { "x-replay-sha256": replaySha, "content-type": "application/x-ndjson" },
      body: replayText,
    });
    const j1 = tryJson(r1.text);
    assert(
      "(c1) replay ingest -> 200 stored",
      r1.status === 200 && j1?.ok === true && j1?.dedup === false && j1?.sha256 === replaySha && j1?.r2_key === `arena/replays/${MATCH_ID}.jsonl`,
      `status=${r1.status} dedup=${j1?.dedup} r2_key=${j1?.r2_key}`
    );

    const r2 = await http(base, "POST", "/api/arena/ingest/match", {
      auth: "good",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(matchPayload),
    });
    const j2 = tryJson(r2.text);
    assert(
      "(c2) match ingest -> 200 stored (smoke)",
      r2.status === 200 && j2?.ok === true && j2?.dedup === false && j2?.smoke === true && j2?.participants === 2,
      `status=${r2.status} dedup=${j2?.dedup} smoke=${j2?.smoke} participants=${j2?.participants}`
    );
  }

  // (d) re-ingest same -> dedup
  {
    const r1 = await http(base, "POST", `/api/arena/ingest/replay/${MATCH_ID}`, {
      auth: "good",
      headers: { "x-replay-sha256": replaySha, "content-type": "application/x-ndjson" },
      body: replayText,
    });
    const j1 = tryJson(r1.text);
    const r2 = await http(base, "POST", "/api/arena/ingest/match", {
      auth: "good",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(matchPayload),
    });
    const j2 = tryJson(r2.text);
    assert(
      "(d) re-ingest replay+match -> dedup 200",
      r1.status === 200 && j1?.dedup === true && r2.status === 200 && j2?.dedup === true,
      `replay status=${r1.status} dedup=${j1?.dedup}; match status=${r2.status} dedup=${j2?.dedup}`
    );
  }

  // (e) ladder HTML contains both bots + smoke label + replay sha
  {
    const r = await http(base, "GET", "/arena/");
    const ok =
      r.status === 200 &&
      r.text.includes("Smoke Brawler") &&
      r.text.includes("Smoke Holder") &&
      /smoke fixtures/i.test(r.text) &&
      r.text.includes(replaySha) &&
      r.text.includes(finalStateHash);
    assert(
      "(e) GET /arena/ HTML has both bots, smoke label, replay sha + final hash",
      ok,
      `status=${r.status} brawler=${r.text.includes("Smoke Brawler")} holder=${r.text.includes("Smoke Holder")} sha=${r.text.includes(replaySha)} final=${r.text.includes(finalStateHash)}`
    );
  }

  // (f) replay download returns exact bytes + header sha
  {
    const r = await http(base, "GET", `/arena/replays/${MATCH_ID}.jsonl`);
    const headerSha = r.headers.get("x-replay-sha256");
    const ct = r.headers.get("content-type") ?? "";
    assert(
      "(f) replay download returns exact bytes with x-replay-sha256 header",
      r.status === 200 && r.text === replayText && headerSha === replaySha && ct.includes("application/x-ndjson"),
      `status=${r.status} bytes_equal=${r.text === replayText} header_sha_match=${headerSha === replaySha} content-type=${ct}`
    );
  }

  // (g) stats counts
  {
    const r = await http(base, "GET", "/api/arena/stats");
    const j = tryJson(r.text);
    assert(
      "(g) stats counts bots=2 matches=1 replays=1",
      r.status === 200 && j?.bots === 2 && j?.matches === 1 && j?.replays === 1,
      `status=${r.status} bots=${j?.bots} matches=${j?.matches} replays=${j?.replays} ingest_ok=${j?.ingest_ok} ingest_fail=${j?.ingest_fail}`
    );
  }

  // (h) headline ladder JSON excludes smoke bots
  {
    const r = await http(base, "GET", "/api/arena/ladder");
    const j = tryJson(r.text);
    const ids = (j?.standings ?? []).map((s) => s.bot_id);
    assert(
      "(h) headline ladder JSON excludes smoke bots",
      r.status === 200 && j?.season?.season_id === "arena-s1" && !ids.includes("arena:smoke-brawler") && !ids.includes("arena:smoke-holder"),
      `status=${r.status} season=${j?.season?.season_id} standings=${JSON.stringify(ids)}`
    );
  }

  // Extra: smoke-season ladder includes both bots, winner on top
  {
    const r = await http(base, "GET", "/api/arena/ladder?season=arena-s0-smoke");
    const j = tryJson(r.text);
    const ids = (j?.standings ?? []).map((s) => s.bot_id);
    assert(
      "smoke-season ladder includes both bots (brawler first)",
      r.status === 200 && ids[0] === "arena:smoke-brawler" && ids.includes("arena:smoke-holder"),
      `status=${r.status} standings=${JSON.stringify(ids)}`
    );
  }

  // Extra: match JSON carries both hashes + participants
  {
    const r = await http(base, "GET", `/api/arena/matches/${MATCH_ID}`);
    const j = tryJson(r.text);
    assert(
      "match JSON carries replay_sha256 + final_state_hash + 2 participants",
      r.status === 200 &&
        j?.match?.replay_sha256 === replaySha &&
        j?.match?.final_state_hash === finalStateHash &&
        j?.match?.smoke === true &&
        (j?.participants ?? []).length === 2 &&
        j?.replay?.sha256 === replaySha,
      `status=${r.status} participants=${j?.participants?.length} smoke=${j?.match?.smoke}`
    );
  }

  // Extra: bot + match HTML pages render
  {
    const rb = await http(base, "GET", `/arena/bots/${encodeURIComponent("arena:smoke-brawler")}`);
    const rm = await http(base, "GET", `/arena/matches/${MATCH_ID}`);
    assert(
      "bot page and match page render with hashes",
      rb.status === 200 && rb.text.includes("Smoke Brawler") && rm.status === 200 && rm.text.includes(finalStateHash) && rm.text.includes(replaySha),
      `bot status=${rb.status} match status=${rm.status}`
    );
  }

  // Extra: match without a replay -> 409
  {
    const orphan = { ...matchPayload, match_id: "arena-smoke-orphan" };
    const r = await http(base, "POST", "/api/arena/ingest/match", {
      auth: "good",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(orphan),
    });
    assert("match ingest without prior replay -> 409", r.status === 409, `status=${r.status}`);
  }

  // Extra: replay conflict (same id, different bytes) -> 409
  {
    const other = replayText.replace('"ticks":2', '"ticks":3');
    const r = await http(base, "POST", `/api/arena/ingest/replay/${MATCH_ID}`, {
      auth: "good",
      headers: { "x-replay-sha256": sha256Hex(other), "content-type": "application/x-ndjson" },
      body: other,
    });
    assert("replay conflict (same match_id, different hash) -> 409", r.status === 409, `status=${r.status}`);
  }
}

async function cleanup() {
  if (server && server.exitCode === null) {
    log("stopping wrangler dev (SIGTERM)...");
    server.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 3000));
    if (server.exitCode === null) {
      log("dev server still up; SIGKILL");
      server.kill("SIGKILL");
      await new Promise((r) => setTimeout(r, 1000));
    }
    log(`dev server stopped (exit code ${server.exitCode})`);
  }
  // Remove temp secret file; restore any pre-existing .dev.vars.
  try {
    if (fs.existsSync(devVarsPath)) fs.unlinkSync(devVarsPath);
    if (hadDevVars && fs.existsSync(devVarsBackup)) fs.renameSync(devVarsBackup, devVarsPath);
    log("temp .dev.vars removed" + (hadDevVars ? "; original .dev.vars restored" : ""));
  } catch (e) {
    log(`WARNING: .dev.vars cleanup issue: ${e.message}`);
  }
  if (persistDir) {
    try {
      fs.rmSync(persistDir, { recursive: true, force: true });
      log(`persist dir removed: ${persistDir}`);
    } catch (e) {
      log(`WARNING: persist dir cleanup issue: ${e.message}`);
    }
  }
}

let fatal = null;
try {
  await main();
} catch (e) {
  fatal = e;
  log(`FATAL: ${e.stack ?? e.message}`);
  assert("harness completed without fatal error", false, e.message);
} finally {
  await cleanup();
  const pass = assertions.length > 0 && assertions.every((a) => a.ok);
  log(`RESULT: ${pass ? "ALL PASS" : "FAILURES PRESENT"} (${assertions.filter((a) => a.ok).length}/${assertions.length} assertions passed)`);
  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.writeFileSync(logPath, transcript.join("\n") + "\n");
  fs.writeFileSync(
    summaryPath,
    JSON.stringify({ pass, generated_at: new Date().toISOString(), assertions }, null, 2) + "\n"
  );
  console.log(`evidence: ${logPath}`);
  console.log(`evidence: ${summaryPath}`);
  process.exit(pass && !fatal ? 0 : 1);
}
