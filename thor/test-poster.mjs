#!/usr/bin/env node
// test-poster.mjs — local proof for post-result.mjs (zero deps).
//
// Spins a stub HTTP server on 127.0.0.1 implementing the CONTRACT ingest
// subset (bearer auth, replay sha verification, dedup/conflict semantics,
// in-memory store), then drives the real poster as a child process and
// asserts:
//   (a) happy path posts replay+match; stub store matches the fixture
//   (b) wrong secret -> poster exits 1, nothing spooled
//   (c) stub 500s -> poster spools, exit 2
//   (d) stub recovers -> --flush-spool succeeds, spool empties
//   (e) --dry-run output contains no secret string
//   (f) bonus: replay dropped by the stub -> match 409 -> poster
//       re-posts the replay once and succeeds
//
// The test secret is generated in-test only and never written to evidence.
// Evidence: ../evidence/thor-poster-test.log and
//           ../evidence/thor-poster-test-summary.json
// Exit code: 0 if every assertion passes, 1 otherwise.

import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const evidenceDir = join(here, '..', 'evidence');
const workDir = join(here, '.test-work');
const spoolDir = join(workDir, 'spool');
const posterPath = join(here, 'post-result.mjs');
const fixtureResultPath = join(here, 'fixtures', 'smoke-result.json');
const fixtureReplayPath = join(here, 'fixtures', 'smoke-replay.jsonl');

const SECRET = randomBytes(24).toString('hex');
const WRONG_SECRET = randomBytes(24).toString('hex');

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

// ---------- stub Worker (CONTRACT ingest subset) ----------
function makeStub() {
  const store = {
    replays: new Map(), // match_id -> { sha256, bytes: Buffer }
    matches: new Map(), // match_id -> payload object
  };
  const state = {
    fail500: false,
    dropNextReplay: false, // (f): ack a replay POST without storing it
    requests: [], // { method, path, status }
  };

  function send(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body);
    return status;
  }

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://127.0.0.1');
    const path = url.pathname;
    let status;

    const authOk = req.headers.authorization === `Bearer ${SECRET}`;
    const replayMatch = path.match(/^\/api\/arena\/ingest\/replay\/(.+)$/);
    const isMatchPost = path === '/api/arena/ingest/match';

    if (!replayMatch && !isMatchPost) {
      status = send(res, 404, { ok: false, error: 'not_found' });
    } else if (!authOk) {
      status = send(res, 401, { ok: false, error: 'unauthorized' });
    } else if (state.fail500) {
      status = send(res, 500, { ok: false, error: 'stub_forced_500' });
    } else if (replayMatch) {
      const matchId = decodeURIComponent(replayMatch[1]);
      const claimed = req.headers['x-replay-sha256'];
      const actual = sha256Hex(body);
      if (!claimed || claimed !== actual) {
        status = send(res, 422, { ok: false, error: 'sha_mismatch' });
      } else if (state.dropNextReplay) {
        state.dropNextReplay = false;
        status = send(res, 201, { ok: true }); // ack but do not store
      } else {
        const existing = store.replays.get(matchId);
        if (existing && existing.sha256 !== actual) {
          status = send(res, 409, { ok: false, error: 'replay_conflict' });
        } else if (existing) {
          status = send(res, 200, { ok: true, dedup: true });
        } else {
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
      const replay = store.replays.get(payload.match_id);
      if (!replay || replay.sha256 !== payload.replay_sha256) {
        status = send(res, 409, { ok: false, error: 'replay_missing' });
      } else {
        const existing = store.matches.get(payload.match_id);
        if (existing && existing.replay_sha256 !== payload.replay_sha256) {
          status = send(res, 409, { ok: false, error: 'match_conflict' });
        } else if (existing) {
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

// ---------- poster runner ----------
function runPoster(baseUrl, args, secret = SECRET) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [posterPath, ...args], {
      env: {
        ...process.env,
        ARENA_CF_URL: baseUrl,
        ARENA_INGEST_SECRET: secret,
        THOR_POSTER_ENV_FILE: join(workDir, 'absent.env'),
        THOR_POSTER_SPOOL_DIR: spoolDir,
        THOR_POSTER_BACKOFF_MS: '50',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

async function spoolEntries() {
  try {
    return (await readdir(spoolDir)).sort();
  } catch {
    return [];
  }
}

// Build a match variant with a fresh match_id (replay text rewritten to
// match, sha recomputed) so each scenario is independent of dedup state.
async function makeVariant(n, fixtureResult, fixtureReplayText) {
  const matchId = `arena-smoke-000${n}`;
  const replayText = fixtureReplayText.replaceAll(fixtureResult.match_id, matchId);
  const result = {
    ...fixtureResult,
    match_id: matchId,
    replay_sha256: sha256Hex(replayText),
  };
  const resultPath = join(workDir, `variant-${n}-result.json`);
  const replayPath = join(workDir, `variant-${n}-replay.jsonl`);
  await writeFile(resultPath, JSON.stringify(result, null, 2) + '\n');
  await writeFile(replayPath, replayText);
  return { matchId, result, resultPath, replayPath, replayText };
}

async function main() {
  const startedAt = new Date().toISOString();
  log(`thor poster test — started ${startedAt}`);
  log(`poster: ${posterPath}`);

  await rm(workDir, { recursive: true, force: true });
  await mkdir(spoolDir, { recursive: true });
  await mkdir(evidenceDir, { recursive: true });

  // Fixture self-consistency (generator's promise).
  const fixtureResult = JSON.parse(await readFile(fixtureResultPath, 'utf8'));
  const fixtureReplayBuf = await readFile(fixtureReplayPath);
  const fixtureReplayText = fixtureReplayBuf.toString('utf8');
  check(
    'fixture: result replay_sha256 equals replay file hash',
    fixtureResult.replay_sha256 === sha256Hex(fixtureReplayBuf),
    fixtureResult.replay_sha256,
  );
  const lastLine = JSON.parse(fixtureReplayText.trim().split('\n').at(-1));
  check(
    'fixture: final_state_hash equals sha256 of embedded canonical string',
    lastLine.final_state_hash === sha256Hex(lastLine.final_state_canonical) &&
      fixtureResult.final_state_hash === lastLine.final_state_hash,
  );
  check(
    'fixture: replay has ~40 lines',
    fixtureReplayText.trim().split('\n').length >= 35,
    `${fixtureReplayText.trim().split('\n').length} lines`,
  );

  const { server, store, state } = makeStub();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  log(`stub Worker listening on ${baseUrl}`);

  try {
    // (a) happy path
    const a = await runPoster(baseUrl, [fixtureResultPath, fixtureReplayPath]);
    check('(a) happy path: poster exits 0', a.code === 0, `exit ${a.code}`);
    const storedReplay = store.replays.get(fixtureResult.match_id);
    check(
      '(a) happy path: stub stored replay bytes identical to fixture',
      !!storedReplay && storedReplay.bytes.equals(fixtureReplayBuf),
    );
    const storedMatch = store.matches.get(fixtureResult.match_id);
    check(
      '(a) happy path: stub stored match with fixture fields',
      !!storedMatch &&
        storedMatch.winner_bot_id === fixtureResult.winner_bot_id &&
        storedMatch.replay_sha256 === fixtureResult.replay_sha256 &&
        storedMatch.final_state_hash === fixtureResult.final_state_hash &&
        storedMatch.smoke === true &&
        storedMatch.participants.length === 2,
    );
    check(
      '(a) happy path: poster output contains no secret',
      !a.stdout.includes(SECRET) && !a.stderr.includes(SECRET),
    );
    check('(a) happy path: spool empty', (await spoolEntries()).length === 0);

    // (f) replay dropped by stub -> match 409 -> poster re-posts replay
    const vf = await makeVariant(2, fixtureResult, fixtureReplayText);
    state.dropNextReplay = true;
    const f = await runPoster(baseUrl, [vf.resultPath, vf.replayPath]);
    check(
      '(f) replay-missing recovery: poster exits 0 after re-posting replay',
      f.code === 0 && store.matches.has(vf.matchId),
      `exit ${f.code}`,
    );

    // (b) wrong secret -> exit 1, no spool
    const vb = await makeVariant(3, fixtureResult, fixtureReplayText);
    const b = await runPoster(baseUrl, [vb.resultPath, vb.replayPath], WRONG_SECRET);
    check('(b) wrong secret: poster exits 1', b.code === 1, `exit ${b.code}`);
    check(
      '(b) wrong secret: nothing spooled',
      !(await spoolEntries()).includes(vb.matchId),
    );
    check(
      '(b) wrong secret: stub stored nothing for the match',
      !store.matches.has(vb.matchId) && !store.replays.has(vb.matchId),
    );

    // (c) stub 500s -> spool, exit 2
    const vc = await makeVariant(4, fixtureResult, fixtureReplayText);
    state.fail500 = true;
    const c = await runPoster(baseUrl, [vc.resultPath, vc.replayPath]);
    check('(c) stub 500s: poster exits 2', c.code === 2, `exit ${c.code}`);
    const spooled = await spoolEntries();
    check(
      '(c) stub 500s: match spooled',
      spooled.includes(vc.matchId),
      `spool: [${spooled.join(', ')}]`,
    );
    let spoolFilesOk = false;
    let spoolErrorOk = false;
    try {
      const files = (await readdir(join(spoolDir, vc.matchId))).sort();
      spoolFilesOk =
        files.includes('result.json') &&
        files.includes('replay.jsonl') &&
        files.includes('error.json');
      const err = JSON.parse(
        await readFile(join(spoolDir, vc.matchId, 'error.json'), 'utf8'),
      );
      spoolErrorOk = err.match_id === vc.matchId && err.status === 500;
      check(
        '(c) stub 500s: spool error.json records no secret',
        !JSON.stringify(err).includes(SECRET),
      );
    } catch {
      spoolFilesOk = false;
    }
    check('(c) stub 500s: spool has result+replay+error.json', spoolFilesOk);
    check('(c) stub 500s: error.json records HTTP 500', spoolErrorOk);

    // (d) stub recovers -> flush succeeds, spool empties
    state.fail500 = false;
    const d = await runPoster(baseUrl, ['--flush-spool']);
    check('(d) flush-spool: poster exits 0', d.code === 0, `exit ${d.code}`);
    check(
      '(d) flush-spool: spool emptied',
      (await spoolEntries()).length === 0,
    );
    check(
      '(d) flush-spool: stub now holds the spooled match',
      store.matches.has(vc.matchId) && store.replays.has(vc.matchId),
    );

    // (e) dry-run prints shapes, no secret, no network
    const reqCountBefore = state.requests.length;
    const e = await runPoster(baseUrl, [
      '--dry-run',
      fixtureResultPath,
      fixtureReplayPath,
    ]);
    check('(e) dry-run: poster exits 0', e.code === 0, `exit ${e.code}`);
    check(
      '(e) dry-run: output contains no secret string',
      !e.stdout.includes(SECRET) && !e.stderr.includes(SECRET),
    );
    check(
      '(e) dry-run: output shows redacted auth + sha + both endpoints',
      e.stdout.includes('<redacted>') &&
        e.stdout.includes(fixtureResult.replay_sha256) &&
        e.stdout.includes(`/api/arena/ingest/replay/${fixtureResult.match_id}`) &&
        e.stdout.includes('/api/arena/ingest/match'),
    );
    check(
      '(e) dry-run: no requests reached the stub',
      state.requests.length === reqCountBefore,
    );

    // Stub request transcript (no secrets in it by construction).
    log('');
    log('stub request transcript:');
    for (const r of state.requests) log(`  ${r.method} ${r.path} -> ${r.status}`);
  } finally {
    server.close();
  }

  const passed = checks.filter((c) => c.ok).length;
  const failed = checks.length - passed;
  const summary = {
    test: 'thor-poster-test',
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    poster: 'thor/post-result.mjs',
    fixture_match_id: fixtureResult.match_id,
    fixture_replay_sha256: fixtureResult.replay_sha256,
    fixture_final_state_hash: fixtureResult.final_state_hash,
    checks_total: checks.length,
    checks_passed: passed,
    checks_failed: failed,
    all_passed: failed === 0,
    checks,
  };
  log('');
  log(`result: ${passed}/${checks.length} checks passed`);

  await writeFile(
    join(evidenceDir, 'thor-poster-test.log'),
    logLines.join('\n') + '\n',
  );
  await writeFile(
    join(evidenceDir, 'thor-poster-test-summary.json'),
    JSON.stringify(summary, null, 2) + '\n',
  );
  await rm(workDir, { recursive: true, force: true });

  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  log(`test harness error: ${err && err.stack ? err.stack : String(err)}`);
  try {
    await writeFile(
      join(evidenceDir, 'thor-poster-test.log'),
      logLines.join('\n') + '\n',
    );
  } catch {}
  process.exit(1);
});
