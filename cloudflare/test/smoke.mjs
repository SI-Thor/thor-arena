// Thor Plane local smoke proof (slices 1 + 1b).
//
// Self-contained: generates random per-tenant test secrets into a temporary
// .dev.vars (deleted afterwards), applies both tenants' D1 migrations to a
// throwaway local persist dir under /tmp, starts `wrangler dev --local`
// (miniflare D1/R2/KV — no Cloudflare auth, no live calls), runs the
// ingest → publish assertions for both tenants (including per-tenant
// secret isolation), then kills the dev server and cleans up.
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

// --- Neon Brass fixture (slice 1b) -------------------------------------------

const NEON_MATCH_ID = "neon-smoke-0001";
const neonReplayText =
  [
    JSON.stringify({ type: "hello", sim_version: "neon-brass-sim-0.1.0", ruleset_version: "neon-rules-0", seed: 7, scenario: "smoke-skirmish" }),
    JSON.stringify({ type: "tick", tick: 1, events: [{ bot: "neon:smoke-alpha", action: "advance" }] }),
    JSON.stringify({ type: "tick", tick: 2, events: [{ bot: "neon:smoke-beta", action: "hold" }] }),
    JSON.stringify({ type: "end", winner: "neon:smoke-alpha", ticks: 2 }),
  ].join("\n") + "\n";
const neonReplaySha = sha256Hex(neonReplayText);
const neonFinalStateHash = sha256Hex(`${NEON_MATCH_ID}-final-state`);

const neonMatchPayload = {
  match_id: NEON_MATCH_ID,
  season_id: "neon-s0-smoke",
  played_at: "2026-12-19T20:00:00Z",
  map_family: "smoke-skirmish",
  seed: 7,
  sim_version: "neon-brass-sim-0.1.0",
  ruleset_version: "neon-rules-0",
  winner_bot_id: "neon:smoke-alpha",
  final_state_hash: neonFinalStateHash,
  replay_sha256: neonReplaySha,
  source: "smoke-fixture",
  smoke: true,
  participants: [
    {
      bot_id: "neon:smoke-alpha",
      name: "Smoke Alpha",
      version: "pmar-fixture-1",
      author_seat: "smoke-fixture",
      author_model: "fixture",
      placement: 1,
      score: 120,
      rating_before: 1500,
      rating_after: 1524.0,
      rd_after: 290,
      vol_after: 0.06,
      trait_hypotheses: { aggression: 0.7, expansion: 0.4 },
      mixture_weights: { rush: 0.6, turtle: 0.4 },
    },
    {
      bot_id: "neon:smoke-beta",
      name: "Smoke Beta",
      version: "pmar-fixture-1",
      author_seat: "smoke-fixture",
      author_model: "fixture",
      placement: 2,
      score: 55,
      rating_before: 1500,
      rating_after: 1476.0,
      rd_after: 290,
      vol_after: 0.06,
      trait_hypotheses_json: JSON.stringify({ aggression: 0.3 }),
      mixture_weights_json: JSON.stringify({ rush: 0.2, turtle: 0.8 }),
    },
  ],
};

// --- Harness ----------------------------------------------------------------

let server = null;
let persistDir = null;
let hadDevVars = false;
const secret = randomBytes(24).toString("hex"); // arena temp secret; deleted with .dev.vars
const neonSecret = randomBytes(24).toString("hex"); // neon-brass temp secret (per-tenant)

async function http(base, method, p, { auth, headers = {}, body } = {}) {
  const h = { ...headers };
  let authNote = "auth: none";
  if (auth === "good" || auth === "arena") {
    h.authorization = `Bearer ${secret}`;
    authNote = "auth: arena bearer (redacted)";
  } else if (auth === "neon") {
    h.authorization = `Bearer ${neonSecret}`;
    authNote = "auth: neon bearer (redacted)";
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
  log("Thor Plane local smoke test (slices 1 + 1b)");
  log(`cloudflare dir: ${cfDir}`);
  log(`evidence dir:   ${evidenceDir}`);

  const version = await run(wranglerBin, ["--version"], { env });
  log(`wrangler version: ${version.stdout.trim().split("\n").pop()}`);

  persistDir = fs.mkdtempSync(path.join(os.tmpdir(), "thor-plane-smoke-"));
  log(`persist dir: ${persistDir}`);

  // Temp secret in .dev.vars (back up any pre-existing file, restore after).
  hadDevVars = fs.existsSync(devVarsPath);
  if (hadDevVars) fs.renameSync(devVarsPath, devVarsBackup);
  fs.writeFileSync(devVarsPath, `INGEST_SECRET=${secret}\nINGEST_SECRET_NEON_BRASS=${neonSecret}\n`, { mode: 0o600 });
  log("wrote temp .dev.vars with random per-tenant test secrets (values not logged; file deleted at cleanup)");

  // Apply migrations to both local D1s.
  log("applying D1 migrations (local, ARENA_DB + NEON_DB)...");
  // No -y flag: wrangler 4.152 rejects it as unknown; CI=true (set in env
  // above) makes migrations apply non-interactively.
  const mig = await run(wranglerBin, ["d1", "migrations", "apply", "ARENA_DB", "--local", "--persist-to", persistDir], { env });
  logRaw(mig.stdout);
  logRaw(mig.stderr);
  assert("arena migrations apply cleanly", mig.code === 0, `exit code ${mig.code}`);
  if (mig.code !== 0) throw new Error("arena migrations failed; aborting");
  const migNeon = await run(wranglerBin, ["d1", "migrations", "apply", "NEON_DB", "--local", "--persist-to", persistDir], { env });
  logRaw(migNeon.stdout);
  logRaw(migNeon.stderr);
  assert("neon migrations apply cleanly", migNeon.code === 0, `exit code ${migNeon.code}`);
  if (migNeon.code !== 0) throw new Error("neon migrations failed; aborting");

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

  // (i) health + tenant registry (slice 1b: neon-brass enabled, both DBs ok)
  {
    const r = await http(base, "GET", "/api/health");
    const j = tryJson(r.text);
    const neon = j?.tenants?.find((t) => t.game === "neon-brass");
    const arena = j?.tenants?.find((t) => t.game === "arena");
    assert(
      "(i) health reports ok, neon-brass enabled, both DBs ok, both secrets configured",
      r.status === 200 && j?.ok === true && neon?.enabled === true && neon?.db === "ok" && arena?.db === "ok" &&
        j?.neon_db === "ok" && neon?.ingest_secret_configured === true && arena?.ingest_secret_configured === true,
      `status=${r.status} ok=${j?.ok} neon enabled=${neon?.enabled} neon db=${neon?.db} arena db=${arena?.db}`
    );
  }

  // (j) neon-brass empty-ladder state renders before any ingest
  {
    const r = await http(base, "GET", "/neon-brass/");
    const rj = await http(base, "GET", "/api/neon-brass/ladder");
    const j = tryJson(rj.text);
    assert(
      "(j) /neon-brass/ renders 200 empty state; ladder JSON is neon-s1 with no standings",
      r.status === 200 && r.text.includes("Neon Brass") && /no matches yet/i.test(r.text) &&
        rj.status === 200 && j?.season?.season_id === "neon-s1" && (j?.standings ?? []).length === 0,
      `html status=${r.status} json status=${rj.status} season=${j?.season?.season_id} standings=${(j?.standings ?? []).length}`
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

  // --- Slice 1b: Neon Brass tenant -------------------------------------------

  // (n1) per-tenant secret isolation: wrong secret, arena secret on neon,
  // and neon secret on arena all -> 401
  {
    const rWrong = await http(base, "POST", `/api/neon-brass/ingest/replay/${NEON_MATCH_ID}`, {
      auth: "wrong",
      headers: { "x-replay-sha256": neonReplaySha, "content-type": "application/x-ndjson" },
      body: neonReplayText,
    });
    const rArenaOnNeon = await http(base, "POST", `/api/neon-brass/ingest/replay/${NEON_MATCH_ID}`, {
      auth: "arena",
      headers: { "x-replay-sha256": neonReplaySha, "content-type": "application/x-ndjson" },
      body: neonReplayText,
    });
    const rNeonOnArena = await http(base, "POST", `/api/arena/ingest/replay/${MATCH_ID}`, {
      auth: "neon",
      headers: { "x-replay-sha256": replaySha, "content-type": "application/x-ndjson" },
      body: replayText,
    });
    assert(
      "(n1) per-tenant secrets: wrong=401, arena secret on neon=401, neon secret on arena=401",
      rWrong.status === 401 && rArenaOnNeon.status === 401 && rNeonOnArena.status === 401,
      `wrong=${rWrong.status} arena-on-neon=${rArenaOnNeon.status} neon-on-arena=${rNeonOnArena.status}`
    );
  }

  // (n2) neon replay + match ingest with the neon secret -> 200 stored
  {
    const r1 = await http(base, "POST", `/api/neon-brass/ingest/replay/${NEON_MATCH_ID}`, {
      auth: "neon",
      headers: { "x-replay-sha256": neonReplaySha, "content-type": "application/x-ndjson" },
      body: neonReplayText,
    });
    const j1 = tryJson(r1.text);
    assert(
      "(n2a) neon replay ingest -> 200 stored under neon-brass/ prefix",
      r1.status === 200 && j1?.ok === true && j1?.dedup === false && j1?.sha256 === neonReplaySha && j1?.r2_key === `neon-brass/replays/${NEON_MATCH_ID}.jsonl`,
      `status=${r1.status} dedup=${j1?.dedup} r2_key=${j1?.r2_key}`
    );

    const r2 = await http(base, "POST", "/api/neon-brass/ingest/match", {
      auth: "neon",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(neonMatchPayload),
    });
    const j2 = tryJson(r2.text);
    assert(
      "(n2b) neon match ingest -> 200 stored (smoke, traits carried)",
      r2.status === 200 && j2?.ok === true && j2?.dedup === false && j2?.smoke === true && j2?.participants === 2,
      `status=${r2.status} dedup=${j2?.dedup} smoke=${j2?.smoke} participants=${j2?.participants}`
    );
  }

  // (n3) neon re-ingest -> dedup
  {
    const r1 = await http(base, "POST", `/api/neon-brass/ingest/replay/${NEON_MATCH_ID}`, {
      auth: "neon",
      headers: { "x-replay-sha256": neonReplaySha, "content-type": "application/x-ndjson" },
      body: neonReplayText,
    });
    const j1 = tryJson(r1.text);
    const r2 = await http(base, "POST", "/api/neon-brass/ingest/match", {
      auth: "neon",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(neonMatchPayload),
    });
    const j2 = tryJson(r2.text);
    assert(
      "(n3) neon re-ingest replay+match -> dedup 200",
      r1.status === 200 && j1?.dedup === true && r2.status === 200 && j2?.dedup === true,
      `replay status=${r1.status} dedup=${j1?.dedup}; match status=${r2.status} dedup=${j2?.dedup}`
    );
  }

  // (n4) neon pages: ladder smoke section, match page hashes, replay bytes,
  // bot page shows PM-AR traits; headline stays empty (smoke segregated)
  {
    const rl = await http(base, "GET", "/neon-brass/");
    const rm = await http(base, "GET", `/neon-brass/matches/${NEON_MATCH_ID}`);
    const rd = await http(base, "GET", `/neon-brass/replays/${NEON_MATCH_ID}.jsonl`);
    const rb = await http(base, "GET", `/neon-brass/bots/${encodeURIComponent("neon:smoke-alpha")}`);
    const rj = await http(base, "GET", "/api/neon-brass/ladder");
    const j = tryJson(rj.text);
    assert(
      "(n4) neon ladder/match/replay/bot pages render; smoke segregated from headline",
      rl.status === 200 && rl.text.includes("Smoke Alpha") && rl.text.includes(neonReplaySha) &&
        rm.status === 200 && rm.text.includes(neonFinalStateHash) && rm.text.includes(neonReplaySha) &&
        rd.status === 200 && rd.text === neonReplayText && rd.headers.get("x-replay-sha256") === neonReplaySha &&
        rb.status === 200 && rb.text.includes("PM-AR trait hypotheses") && rb.text.includes("aggression") &&
        rj.status === 200 && (j?.standings ?? []).length === 0,
      `ladder=${rl.status} match=${rm.status} replay=${rd.status} replay_bytes_equal=${rd.text === neonReplayText} bot=${rb.status} headline_standings=${(j?.standings ?? []).length}`
    );
  }

  // (n5) neon stats + smoke-season ladder; arena stats untouched by neon data
  {
    const rn = await http(base, "GET", "/api/neon-brass/stats");
    const jn = tryJson(rn.text);
    const rs = await http(base, "GET", "/api/neon-brass/ladder?season=neon-s0-smoke");
    const js = tryJson(rs.text);
    const ids = (js?.standings ?? []).map((s) => s.bot_id);
    const ra = await http(base, "GET", "/api/arena/stats");
    const ja = tryJson(ra.text);
    assert(
      "(n5) neon stats bots=2 matches=1 replays=1; smoke ladder alpha first; arena stats unchanged",
      rn.status === 200 && jn?.bots === 2 && jn?.matches === 1 && jn?.replays === 1 &&
        rs.status === 200 && ids[0] === "neon:smoke-alpha" && ids.includes("neon:smoke-beta") &&
        ra.status === 200 && ja?.bots === 2 && ja?.matches === 1,
      `neon bots=${jn?.bots} matches=${jn?.matches} replays=${jn?.replays} smoke_ids=${JSON.stringify(ids)} arena bots=${ja?.bots} matches=${ja?.matches}`
    );
  }

  // --- Maintenance round 1: GET /api/<game>/matches list ---------------------

  // (m1) arena matches list defaults to headline-only (smoke excluded)
  {
    const r = await http(base, "GET", "/api/arena/matches");
    const j = tryJson(r.text);
    assert(
      "(m1) arena matches list default excludes smoke (count=0)",
      r.status === 200 && j?.ok === true && j?.count === 0 && j?.include_smoke === false && j?.limit === 20,
      `status=${r.status} count=${j?.count} include_smoke=${j?.include_smoke} limit=${j?.limit}`
    );
  }

  // (m2) second arena smoke match (later played_at), then include_smoke list
  // is newest-first with the full entry shape
  const MATCH_ID_2 = "arena-smoke-0002";
  const replayText2 = replayText.replace('"ticks":2', '"ticks":3');
  const replaySha2 = sha256Hex(replayText2);
  const matchPayload2 = {
    ...matchPayload,
    match_id: MATCH_ID_2,
    played_at: "2026-12-19T13:00:00Z",
    final_state_hash: sha256Hex(`${MATCH_ID_2}-final-state`),
    replay_sha256: replaySha2,
    participants: matchPayload.participants.map((p) => ({
      ...p,
      rating_before: p.rating_after,
      rating_after: p.bot_id === "arena:smoke-brawler" ? 1540.0 : 1460.0,
    })),
  };
  {
    const r1 = await http(base, "POST", `/api/arena/ingest/replay/${MATCH_ID_2}`, {
      auth: "good",
      headers: { "x-replay-sha256": replaySha2, "content-type": "application/x-ndjson" },
      body: replayText2,
    });
    const r2 = await http(base, "POST", "/api/arena/ingest/match", {
      auth: "good",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(matchPayload2),
    });
    const r = await http(base, "GET", "/api/arena/matches?include_smoke=1");
    const j = tryJson(r.text);
    const first = j?.matches?.[0];
    assert(
      "(m2) arena matches list include_smoke=1 newest-first with entry shape",
      r1.status === 200 && r2.status === 200 && r.status === 200 && j?.count === 2 &&
        first?.match_id === MATCH_ID_2 && j?.matches?.[1]?.match_id === MATCH_ID &&
        first?.season_id === "arena-s0-smoke" && first?.map_family === "smoke-arena" &&
        first?.winner_bot_id === "arena:smoke-brawler" &&
        first?.bot_a === "arena:smoke-brawler" && first?.bot_b === "arena:smoke-holder" &&
        (first?.participants ?? []).length === 2 &&
        first?.replay_sha256 === replaySha2 && first?.headline === false && first?.smoke === true &&
        first?.replay_url === `/arena/replays/${MATCH_ID_2}.jsonl` && first?.replay_bytes === Buffer.byteLength(replayText2),
      `ingest=${r1.status}/${r2.status} status=${r.status} count=${j?.count} first=${first?.match_id} bot_a=${first?.bot_a} bot_b=${first?.bot_b} headline=${first?.headline} bytes=${first?.replay_bytes}`
    );
  }

  // (m3) limit clamping + season filter + unknown season 404
  {
    const rLimit = await http(base, "GET", "/api/arena/matches?include_smoke=1&limit=1");
    const jLimit = tryJson(rLimit.text);
    const rClamp = await http(base, "GET", "/api/arena/matches?include_smoke=1&limit=500");
    const jClamp = tryJson(rClamp.text);
    const rSeason = await http(base, "GET", "/api/arena/matches?include_smoke=1&season=arena-s0-smoke");
    const jSeason = tryJson(rSeason.text);
    const rEmpty = await http(base, "GET", "/api/arena/matches?season=arena-s1");
    const jEmpty = tryJson(rEmpty.text);
    const rUnknown = await http(base, "GET", "/api/arena/matches?season=no-such-season");
    assert(
      "(m3) matches list limit=1, limit clamps to 100, season filter, unknown season 404",
      rLimit.status === 200 && jLimit?.count === 1 && jLimit?.matches?.[0]?.match_id === MATCH_ID_2 &&
        rClamp.status === 200 && jClamp?.limit === 100 && jClamp?.count === 2 &&
        rSeason.status === 200 && jSeason?.count === 2 && jSeason?.season === "arena-s0-smoke" &&
        rEmpty.status === 200 && jEmpty?.count === 0 &&
        rUnknown.status === 404,
      `limit1=${jLimit?.count} clamp_limit=${jClamp?.limit} season=${jSeason?.count} empty=${jEmpty?.count} unknown_status=${rUnknown.status}`
    );
  }

  // (m4) neon matches list: default empty, include_smoke shows the fixture,
  // season filter works, POST -> 405
  {
    const rDef = await http(base, "GET", "/api/neon-brass/matches");
    const jDef = tryJson(rDef.text);
    const rInc = await http(base, "GET", "/api/neon-brass/matches?include_smoke=1");
    const jInc = tryJson(rInc.text);
    const entry = jInc?.matches?.[0];
    const rSeason = await http(base, "GET", "/api/neon-brass/matches?season=neon-s1");
    const jSeason = tryJson(rSeason.text);
    const rPost = await http(base, "POST", "/api/neon-brass/matches", { body: "{}" });
    assert(
      "(m4) neon matches list default=0, include_smoke=1 fixture shape, season filter, POST 405",
      rDef.status === 200 && jDef?.count === 0 &&
        rInc.status === 200 && jInc?.count === 1 && entry?.match_id === NEON_MATCH_ID &&
        entry?.map_family === "smoke-skirmish" && entry?.winner_bot_id === "neon:smoke-alpha" &&
        entry?.bot_a === "neon:smoke-alpha" && entry?.bot_b === "neon:smoke-beta" &&
        entry?.replay_sha256 === neonReplaySha && entry?.headline === false &&
        rSeason.status === 200 && jSeason?.count === 0 &&
        rPost.status === 405,
      `default=${jDef?.count} include=${jInc?.count} entry=${entry?.match_id} map=${entry?.map_family} season_s1=${jSeason?.count} post=${rPost.status}`
    );
  }

  // (m5) read cache: repeat GETs of ladder surfaces are cache HITs with
  // identical bodies (15 s per-colo Cache API TTL; ingest/health/replays
  // are never cached)
  {
    const r1 = await http(base, "GET", "/api/arena/ladder");
    const r2 = await http(base, "GET", "/api/arena/ladder");
    const r3 = await http(base, "GET", "/arena/");
    const r4 = await http(base, "GET", "/arena/");
    const health = await http(base, "GET", "/api/health");
    // Ingest invalidates the tenant's cached reads (same colo).
    const MATCH_ID_3 = "arena-smoke-0003";
    const replayText3 = replayText.replace('"ticks":2', '"ticks":4');
    const replaySha3 = sha256Hex(replayText3);
    await http(base, "POST", `/api/arena/ingest/replay/${MATCH_ID_3}`, {
      auth: "good",
      headers: { "x-replay-sha256": replaySha3, "content-type": "application/x-ndjson" },
      body: replayText3,
    });
    await http(base, "POST", "/api/arena/ingest/match", {
      auth: "good",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...matchPayload2,
        match_id: MATCH_ID_3,
        played_at: "2026-12-19T14:00:00Z",
        final_state_hash: sha256Hex(`${MATCH_ID_3}-final-state`),
        replay_sha256: replaySha3,
      }),
    });
    const r5 = await http(base, "GET", "/api/arena/ladder");
    assert(
      "(m5) read cache HIT on repeat GETs, health uncached, ingest invalidates (next GET is MISS)",
      r2.status === 200 && r2.headers.get("x-plane-cache") === "HIT" && r2.text === r1.text &&
        r4.status === 200 && r4.headers.get("x-plane-cache") === "HIT" && r4.text === r3.text &&
        health.headers.get("x-plane-cache") === null &&
        r5.status === 200 && r5.headers.get("x-plane-cache") === "MISS",
      `api cache=${r2.headers.get("x-plane-cache")} bodies_equal=${r2.text === r1.text} html cache=${r4.headers.get("x-plane-cache")} health cache=${health.headers.get("x-plane-cache")} post-ingest cache=${r5.headers.get("x-plane-cache")}`
    );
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
