#!/usr/bin/env node
// test-exporter.mjs — local proof for export-results.mjs (zero deps).
//
// Runs the exporter against a real copied Thor data dir (default
// /tmp/thor-arena-export-probe; override with THOR_EXPORT_PROBE_DIR),
// validates every emitted result JSON against the CONTRACT ingest shape
// plus the Worker's own validation rules (cloudflare/src/index.js
// ingestMatch) and against the source db/replay bytes, checks exporter
// idempotency, then drives the REAL poster (post-result.mjs) with one
// real exported match against a localhost stub implementing the ingest
// contract subset (same pattern as test-poster.mjs, own instance/port).
//
// Evidence: ../evidence/export-test.log and
//           ../evidence/export-test-summary.json
// Exit code: 0 if every check passes, 1 otherwise.
// The test secret is generated in-test only and never written to evidence.
// The probe db.json is read from /tmp only; evidence carries counts and
// hashes, never record bodies.

import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const evidenceDir = join(here, '..', 'evidence');
const workDir = join(here, '.test-export-work');
const outDir = join(workDir, 'outbox');
const statePath = join(workDir, 'posted.json');
const spoolDir = join(workDir, 'spool');
const probeDir = process.env.THOR_EXPORT_PROBE_DIR || '/tmp/thor-arena-export-probe';
const exporterPath = join(here, 'export-results.mjs');
const posterPath = join(here, 'post-result.mjs');

const SECRET = randomBytes(24).toString('hex');
const HEX64 = /^[0-9a-f]{64}$/;

const logLines = [];
function log(line = '') {
  logLines.push(line);
  console.log(line);
}
const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return ok;
}
function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function runNode(script, args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

// CONTRACT + Worker ingestMatch validation, mirrored.
function validateResult(r, ctx) {
  const errs = [];
  const req = ['match_id', 'season_id', 'played_at', 'map_family', 'seed', 'sim_version',
    'ruleset_version', 'winner_bot_id', 'final_state_hash', 'replay_sha256', 'source', 'smoke', 'participants'];
  for (const k of req) if (!(k in r)) errs.push(`missing ${k}`);
  if (typeof r.match_id !== 'string' || !/^m_[0-9a-f]+$/.test(r.match_id)) errs.push('match_id shape');
  if (!r.season_id) errs.push('season_id empty');
  if (!r.sim_version) errs.push('sim_version empty');
  if (!r.ruleset_version) errs.push('ruleset_version empty');
  if (!HEX64.test(r.final_state_hash ?? '')) errs.push('final_state_hash not hex64');
  if (!HEX64.test(r.replay_sha256 ?? '')) errs.push('replay_sha256 not hex64');
  if (Number.isNaN(Date.parse(r.played_at))) errs.push('played_at unparseable');
  if (r.source !== 'thor') errs.push('source != thor');
  if (r.smoke !== false) errs.push('smoke != false');
  if (typeof r.seed !== 'number') errs.push('seed not number');
  if (!Array.isArray(r.participants) || r.participants.length !== 2) errs.push('participants != 2');
  const ids = new Set();
  for (const p of r.participants ?? []) {
    if (!/^arena:[a-z0-9-]+$/.test(p.bot_id ?? '')) errs.push(`bot_id shape ${p.bot_id}`);
    ids.add(p.bot_id);
    if (!p.name) errs.push('participant name empty');
    if (p.version === undefined || p.version === null || p.version === '') errs.push('participant version empty');
    if (!p.author_seat || !p.author_model) errs.push('author fields empty');
    if (![1, 2].includes(p.placement)) errs.push(`placement ${p.placement}`);
    for (const f of ['score', 'rating_before', 'rating_after', 'rd_after', 'vol_after']) {
      if (typeof p[f] !== 'number' || Number.isNaN(p[f])) errs.push(`${f} not number`);
    }
  }
  if (r.winner_bot_id !== null && !ids.has(r.winner_bot_id)) errs.push('winner not among participants');
  // Cross-checks against source truth.
  const m = ctx.db.matches[r.match_id];
  if (!m) errs.push('match not in db');
  else {
    if (r.seed !== m.seed) errs.push('seed != db');
    if (r.map_family !== m.family) errs.push('map_family != db');
    if (r.played_at !== new Date(m.at).toISOString()) errs.push('played_at != db at');
    const expectWinner = m.winner ? `arena:${m.winner}` : null;
    if (r.winner_bot_id !== expectWinner) errs.push('winner != db');
    const byId = Object.fromEntries(r.participants.map((p) => [p.bot_id, p]));
    if (byId[`arena:${m.a}`]?.score !== m.score[0]) errs.push('score[a] != db');
    if (byId[`arena:${m.b}`]?.score !== m.score[1]) errs.push('score[b] != db');
    for (const side of [m.a, m.b]) {
      const p = byId[`arena:${side}`];
      const bot = ctx.db.bots[side];
      if (p.author_seat !== bot.agent) errs.push(`author_seat ${side} != bot.agent`);
      if (p.author_model !== bot.model) errs.push(`author_model ${side} != bot.model`);
      const hist = ctx.db.history[side].find((h) => h.match === r.match_id);
      if (p.rating_after !== hist.rating) errs.push(`rating_after ${side} != history`);
    }
  }
  const replay = ctx.replays.get(r.match_id);
  if (!replay) errs.push('replay bytes not loaded');
  else {
    if (r.replay_sha256 !== sha256Hex(replay)) errs.push('replay_sha256 != file hash');
    const lines = replay.toString('utf8').split('\n').filter((l) => l.trim());
    const header = JSON.parse(lines[0]);
    const footer = JSON.parse(lines[lines.length - 1]);
    if (r.ruleset_version !== header.rules) errs.push('ruleset_version != replay header rules');
    if (r.final_state_hash !== footer.hash) errs.push('final_state_hash != replay footer hash');
  }
  return errs;
}

// ---------- stub Worker (CONTRACT ingest subset, own instance) ----------
function makeStub() {
  const store = { replays: new Map(), matches: new Map() };
  const state = { requests: [] };
  function send(res, status, obj) {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(obj));
    return status;
  }
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    let status;
    const replayMatch = path.match(/^\/api\/arena\/ingest\/replay\/(.+)$/);
    const isMatchPost = path === '/api/arena/ingest/match';
    if (!replayMatch && !isMatchPost) {
      status = send(res, 404, { ok: false, error: 'not_found' });
    } else if (req.headers.authorization !== `Bearer ${SECRET}`) {
      status = send(res, 401, { ok: false, error: 'unauthorized' });
    } else if (replayMatch) {
      const matchId = decodeURIComponent(replayMatch[1]);
      const actual = sha256Hex(body);
      if (req.headers['x-replay-sha256'] !== actual) {
        status = send(res, 422, { ok: false, error: 'sha_mismatch' });
      } else {
        const existing = store.replays.get(matchId);
        if (existing && existing.sha256 !== actual) status = send(res, 409, { ok: false, error: 'replay_conflict' });
        else if (existing) status = send(res, 200, { ok: true, dedup: true });
        else {
          store.replays.set(matchId, { sha256: actual, bytes: body });
          status = send(res, 201, { ok: true });
        }
      }
    } else {
      let payload;
      try {
        payload = JSON.parse(body.toString('utf8'));
      } catch {
        status = send(res, 400, { ok: false, error: 'bad_json' });
        state.requests.push({ method: req.method, path, status });
        return;
      }
      // Mirror the real Worker's required-field gates.
      if (!payload.match_id || !payload.season_id || !payload.sim_version || !payload.ruleset_version ||
          !payload.final_state_hash || !HEX64.test(payload.replay_sha256 ?? '') ||
          !Array.isArray(payload.participants) || payload.participants.length === 0) {
        status = send(res, 400, { ok: false, error: 'missing_required_field' });
      } else if (payload.season_id !== 'arena-s1') {
        status = send(res, 409, { ok: false, error: 'unknown_season_id' });
      } else {
        const replay = store.replays.get(payload.match_id);
        if (!replay || replay.sha256 !== payload.replay_sha256) {
          status = send(res, 409, { ok: false, error: 'replay_missing' });
        } else if (store.matches.has(payload.match_id)) {
          status = send(res, 200, { ok: true, dedup: true });
        } else {
          store.matches.set(payload.match_id, payload);
          status = send(res, 201, { ok: true });
        }
      }
    }
    state.requests.push({ method: req.method, path, status });
  });
  return { server, store, state };
}

async function main() {
  const startedAt = new Date().toISOString();
  log(`thor exporter test — started ${startedAt}`);
  log(`probe dir: ${probeDir}`);

  await rm(workDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await mkdir(evidenceDir, { recursive: true });

  const db = JSON.parse(await readFile(join(probeDir, 'db.json'), 'utf8'));
  const matchIds = Object.keys(db.matches);
  const replays = new Map();
  for (const id of matchIds) replays.set(id, await readFile(join(probeDir, 'replays', `${id}.jsonl`)));
  log(`probe: ${matchIds.length} matches, ${Object.keys(db.bots).length} bots, db sha256 ${sha256Hex(await readFile(join(probeDir, 'db.json')))}`);

  // --- exporter run 1 ---
  const run1 = await runNode(exporterPath, ['--data-dir', probeDir, '--out', outDir, '--state', statePath]);
  log(`exporter run1 exit ${run1.code}: ${run1.stdout.trim()}`);
  if (run1.stderr.trim()) log(`exporter run1 stderr: ${run1.stderr.trim()}`);
  check('exporter run1 exits 0', run1.code === 0, `exit ${run1.code}`);

  const report = JSON.parse(await readFile(join(outDir, 'export-report.json'), 'utf8'));
  check('report: matches_in_db matches probe', report.matches_in_db === matchIds.length, `${report.matches_in_db}`);
  check('report: all matches exported', report.exported === matchIds.length, `${report.exported}`);
  check('report: glicko recomputed-exact (0 mismatches)',
    report.glicko.mode === 'recomputed-exact' && report.glicko.rating_mismatches.length === 0 && report.glicko.final_state_mismatches.length === 0);
  check('report: no warnings', report.warnings.length === 0, report.warnings.join('; '));
  check('report: no errors', report.errors.length === 0, report.errors.join('; '));

  const manifest = JSON.parse(await readFile(join(outDir, 'manifest.json'), 'utf8'));
  check('manifest: one entry per match with spec keys',
    manifest.length === matchIds.length && manifest.every((e) =>
      e.match_id && e.result_file === `${e.match_id}.result.json` && e.replay_file && HEX64.test(e.replay_sha256)));

  // --- validate every emitted result ---
  const ctx = { db, replays };
  const results = new Map();
  let validationErrors = 0;
  for (const id of matchIds) {
    const r = JSON.parse(await readFile(join(outDir, `${id}.result.json`), 'utf8'));
    results.set(id, r);
    const errs = validateResult(r, ctx);
    validationErrors += errs.length;
    if (errs.length) log(`  ${id}: ${errs.join('; ')}`);
  }
  check('validation: every result passes CONTRACT + Worker + source cross-checks', validationErrors === 0, `${validationErrors} errors over ${matchIds.length} results`);
  // sim_version: replay-header stamp wins (thor-arena-sim 1.0.0 since the
  // base sim started stamping); pre-stamp legacy replays keep the flagged
  // fallback. Both values are valid; anything else is a mapping bug.
  check('validation: season arena-s1 + ruleset t1.0.0 + sim from header stamp or flagged fallback',
    [...results.values()].every((r) => r.season_id === 'arena-s1' && r.ruleset_version === 't1.0.0' &&
      (r.sim_version === 'thor-arena-sim 1.0.0' || r.sim_version === 'thor-arena-base-unknown')) &&
    [...results.values()].some((r) => r.sim_version === 'thor-arena-sim 1.0.0'));

  // Rating chain continuity + final state.
  const chron = [...results.values()].sort((x, y) => (x.played_at < y.played_at ? -1 : 1));
  const lastAfter = new Map();
  let chainOk = true;
  for (const r of chron) {
    for (const p of r.participants) {
      const prev = lastAfter.get(p.bot_id);
      if (prev !== undefined && p.rating_before !== prev) chainOk = false;
      lastAfter.set(p.bot_id, p.rating_after);
    }
  }
  check('ratings: rating_before chain is continuous (prev rating_after, seed 1200)', chainOk);
  let finalsOk = true;
  for (const r of chron) {
    for (const p of r.participants) {
      const name = p.bot_id.slice('arena:'.length);
      const isLast = chron.filter((x) => x.participants.some((q) => q.bot_id === p.bot_id)).at(-1) === r;
      if (isLast) {
        const bot = db.bots[name];
        if (p.rating_after !== bot.rating || p.rd_after !== bot.rd || p.vol_after !== bot.vol) finalsOk = false;
      }
    }
  }
  check('ratings: final rd/vol/rating equal stored bot records (7/7)', finalsOk);

  // --- idempotency ---
  const run2 = await runNode(exporterPath, ['--data-dir', probeDir, '--out', outDir, '--state', statePath]);
  const report2 = JSON.parse(await readFile(join(outDir, 'export-report.json'), 'utf8'));
  check('idempotency: second run exports 0, skips all unchanged',
    run2.code === 0 && report2.exported === 0 && report2.skipped_unchanged === matchIds.length,
    `exported ${report2.exported}, unchanged ${report2.skipped_unchanged}`);
  const run3 = await runNode(exporterPath, ['--data-dir', probeDir, '--out', outDir, '--state', statePath, '--only-unposted']);
  const report3 = JSON.parse(await readFile(join(outDir, 'export-report.json'), 'utf8'));
  check('idempotency: --only-unposted skips all posted',
    run3.code === 0 && report3.exported === 0 && report3.skipped_posted === matchIds.length,
    `exported ${report3.exported}, posted-skipped ${report3.skipped_posted}`);

  // --- poster E2E with one real exported match ---
  const firstId = chron[0].match_id;
  const firstResult = results.get(firstId);
  const { server, store, state } = makeStub();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  log(`stub Worker listening on ${baseUrl} (own instance for exporter E2E)`);
  let posterOk = false;
  try {
    const posterEnv = {
      ARENA_CF_URL: baseUrl,
      ARENA_INGEST_SECRET: SECRET,
      THOR_POSTER_ENV_FILE: join(workDir, 'absent.env'),
      THOR_POSTER_SPOOL_DIR: spoolDir,
      THOR_POSTER_BACKOFF_MS: '50',
    };
    const post = await runNode(posterPath, [join(outDir, `${firstId}.result.json`), join(probeDir, 'replays', `${firstId}.jsonl`)], posterEnv);
    log(`poster exit ${post.code}: ${post.stdout.trim()}`);
    check('poster E2E: real poster exits 0 on real exported match', post.code === 0, `exit ${post.code} ${post.stderr.trim()}`);
    const storedReplay = store.replays.get(firstId);
    check('poster E2E: stub stored replay bytes identical to Thor replay',
      !!storedReplay && storedReplay.bytes.equals(replays.get(firstId)));
    const storedMatch = store.matches.get(firstId);
    check('poster E2E: stub stored real match (winner, hashes, participants, ratings)',
      !!storedMatch &&
        storedMatch.winner_bot_id === firstResult.winner_bot_id &&
        storedMatch.replay_sha256 === firstResult.replay_sha256 &&
        storedMatch.final_state_hash === firstResult.final_state_hash &&
        storedMatch.season_id === 'arena-s1' &&
        storedMatch.smoke === false &&
        storedMatch.participants.length === 2 &&
        storedMatch.participants[0].rating_after === firstResult.participants[0].rating_after &&
        storedMatch.participants[0].rd_after === firstResult.participants[0].rd_after);
    check('poster E2E: poster output contains no secret', !post.stdout.includes(SECRET) && !post.stderr.includes(SECRET));
    const repost = await runNode(posterPath, [join(outDir, `${firstId}.result.json`), join(probeDir, 'replays', `${firstId}.jsonl`)], posterEnv);
    check('poster E2E: re-post dedups (exit 0, still one stored match)', repost.code === 0 && store.matches.size === 1);
    posterOk = post.code === 0 && !!storedMatch && !!storedReplay && storedReplay.bytes.equals(replays.get(firstId));
    log('');
    log('stub request transcript:');
    for (const r of state.requests) log(`  ${r.method} ${r.path} -> ${r.status}`);
  } finally {
    server.close();
  }

  // --- driver E2E: export-and-post.mjs posts the full real batch ---
  const driverPath = join(here, 'export-and-post.mjs');
  const outDir2 = join(workDir, 'outbox-driver');
  await mkdir(outDir2, { recursive: true });
  const stub2 = makeStub();
  await new Promise((resolve) => stub2.server.listen(0, '127.0.0.1', resolve));
  const baseUrl2 = `http://127.0.0.1:${stub2.server.address().port}`;
  log(`driver stub listening on ${baseUrl2} (own instance)`);
  let driverOk = false;
  try {
    const driverEnv = {
      ARENA_CF_URL: baseUrl2,
      ARENA_INGEST_SECRET: SECRET,
      THOR_POSTER_ENV_FILE: join(workDir, 'absent.env'),
      THOR_POSTER_SPOOL_DIR: join(workDir, 'spool-driver'),
      THOR_POSTER_BACKOFF_MS: '50',
    };
    const d1 = await runNode(driverPath, ['--data-dir', probeDir, '--out', outDir2], driverEnv);
    log(`driver run1 exit ${d1.code}: ${d1.stdout.trim().split('\n').at(-1)}`);
    check('driver E2E: first run exits 0 and posts all 18 real matches',
      d1.code === 0 && stub2.store.matches.size === matchIds.length && stub2.store.replays.size === matchIds.length,
      `exit ${d1.code}, stored ${stub2.store.matches.size}/${matchIds.length}`);
    let allBytesOk = true;
    for (const id of matchIds) {
      const s = stub2.store.replays.get(id);
      if (!s || !s.bytes.equals(replays.get(id))) allBytesOk = false;
    }
    check('driver E2E: every stored replay byte-identical to Thor replay', allBytesOk);
    check('driver E2E: driver output contains no secret', !d1.stdout.includes(SECRET) && !d1.stderr.includes(SECRET));
    const reqsBefore = stub2.state.requests.length;
    const d2 = await runNode(driverPath, ['--data-dir', probeDir, '--out', outDir2], driverEnv);
    check('driver E2E: second run posts nothing new (posted-state idempotent)',
      d2.code === 0 && stub2.state.requests.length === reqsBefore && stub2.store.matches.size === matchIds.length,
      `exit ${d2.code}, requests ${reqsBefore} -> ${stub2.state.requests.length}`);
    driverOk = d1.code === 0 && d2.code === 0 && allBytesOk;
  } finally {
    stub2.server.close();
  }

  const passed = checks.filter((c) => c.ok).length;
  const failed = checks.length - passed;
  const summary = {
    test: 'thor-exporter-test',
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    exporter: 'thor/export-results.mjs',
    poster: 'thor/post-result.mjs',
    probe_dir: probeDir,
    probe_db_sha256: report.db_sha256,
    matches_in_db: report.matches_in_db,
    exported: report.exported,
    validation_errors: validationErrors,
    poster_e2e_ok: posterOk,
    driver_e2e_ok: driverOk,
    poster_e2e_match_id: firstId,
    poster_e2e_replay_sha256: firstResult.replay_sha256,
    poster_e2e_final_state_hash: firstResult.final_state_hash,
    glicko_mode: report.glicko.mode,
    derived_fields: report.derived_fields,
    checks_total: checks.length,
    checks_passed: passed,
    checks_failed: failed,
    all_passed: failed === 0,
    checks,
  };
  log('');
  log(`result: ${passed}/${checks.length} checks passed`);

  await writeFile(join(evidenceDir, 'export-test.log'), logLines.join('\n') + '\n');
  await writeFile(join(evidenceDir, 'export-test-summary.json'), JSON.stringify(summary, null, 2) + '\n');
  await rm(workDir, { recursive: true, force: true });

  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  log(`test harness error: ${err && err.stack ? err.stack : String(err)}`);
  try {
    await writeFile(join(evidenceDir, 'export-test.log'), logLines.join('\n') + '\n');
  } catch {}
  process.exit(1);
});
