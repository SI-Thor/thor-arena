#!/usr/bin/env node
// post-result.mjs — Thor Plane result poster (Node >= 20, zero deps).
//
// Implements the poster contract in ../CONTRACT.md:
//   node post-result.mjs <result.json> <replay.jsonl>
//   node post-result.mjs --flush-spool
//   node post-result.mjs --dry-run <result.json> <replay.jsonl>
//
// Behaviour:
//   - Computes SHA-256 over the exact replay bytes and sends it as the
//     x-replay-sha256 header; the match payload's replay_sha256 is set to
//     the computed value (the computed hash is authoritative).
//   - POSTs the replay first, then the match JSON, to
//       <ARENA_CF_URL>/api/<game>/ingest/replay/<match_id>
//       <ARENA_CF_URL>/api/<game>/ingest/match
//     with `Authorization: Bearer <ARENA_INGEST_SECRET>`.
//   - Retries up to 3 attempts with exponential backoff on 5xx / network
//     errors. 4xx is a hard failure (no retry), except a 409 on the match
//     POST (replay missing / sha mismatch at the Worker), which triggers
//     one replay re-post and one match retry.
//   - Transient failures are spooled to
//       ~/.local/state/thor-arena/spool/<match_id>/{result.json,replay.jsonl,error.json}
//     and the process exits 2. --flush-spool retries spooled items and
//     removes each spool directory on success.
//   - Exit codes: 0 ok, 2 spooled (transient failure, will retry),
//     1 hard fail (bad input, missing config, 4xx).
//   - The ingest secret is never printed, logged, or written to the spool.
//
// Configuration (first match wins: process env > env file):
//   ARENA_CF_URL          base URL of the thor-plane Worker (no path)
//   ARENA_INGEST_SECRET   bearer secret for ingest routes
//   ARENA_GAME            tenant game slug, default "arena"
//                         (Neon Brass reuses this poster with ARENA_GAME=neon-brass)
// Env file: ~/.config/thor-arena/poster.env (KEY=VALUE lines, chmod 600).
// Test/ops overrides (defaults follow the contract):
//   THOR_POSTER_ENV_FILE  env file path
//   THOR_POSTER_SPOOL_DIR spool directory
//   THOR_POSTER_BACKOFF_MS base backoff in ms (default 500)
//   THOR_POSTER_TIMEOUT_MS per-request timeout in ms (default 15000)

import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const EXIT_OK = 0;
const EXIT_HARD_FAIL = 1;
const EXIT_SPOOLED = 2;
const MAX_ATTEMPTS = 3;

function parseEnvFile(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) out[key] = value;
  }
  return out;
}

async function loadConfig() {
  const envFile =
    process.env.THOR_POSTER_ENV_FILE ||
    join(homedir(), '.config', 'thor-arena', 'poster.env');
  let fileEnv = {};
  if (existsSync(envFile)) {
    fileEnv = parseEnvFile(await readFile(envFile, 'utf8'));
  }
  const get = (key) =>
    process.env[key] !== undefined && process.env[key] !== ''
      ? process.env[key]
      : fileEnv[key];
  const baseUrl = (get('ARENA_CF_URL') || '').replace(/\/+$/, '');
  const secret = get('ARENA_INGEST_SECRET') || '';
  const game = get('ARENA_GAME') || 'arena';
  const spoolDir =
    process.env.THOR_POSTER_SPOOL_DIR ||
    join(homedir(), '.local', 'state', 'thor-arena', 'spool');
  const backoffMs = Number(process.env.THOR_POSTER_BACKOFF_MS || 500);
  const timeoutMs = Number(process.env.THOR_POSTER_TIMEOUT_MS || 15000);
  return { baseUrl, secret, game, spoolDir, backoffMs, timeoutMs, envFile };
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// One HTTP attempt. Returns { status, bodyText } or throws on network error.
async function httpPost(cfg, url, { headers, body }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    });
    const bodyText = await res.text().catch(() => '');
    return { status: res.status, bodyText };
  } finally {
    clearTimeout(timer);
  }
}

// Classify an HTTP outcome: 'ok' | 'transient' | 'hard' | 'replay-missing'.
function classify(status, stage) {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 409 && stage === 'match') return 'replay-missing';
  if (status >= 500 && status < 600) return 'transient';
  return 'hard';
}

// POST with retry on transient failures. Returns the final outcome object:
// { kind: 'ok'|'transient'|'hard'|'replay-missing', status, attempts, detail }
async function postWithRetry(cfg, stage, url, headers, body) {
  let last = { kind: 'transient', status: 0, attempts: 0, detail: 'no attempt' };
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const { status, bodyText } = await httpPost(cfg, url, { headers, body });
      const kind = classify(status, stage);
      last = {
        kind,
        status,
        attempts: attempt,
        detail: `HTTP ${status}${bodyText ? `: ${bodyText.slice(0, 200)}` : ''}`,
      };
      if (kind !== 'transient') return last;
    } catch (err) {
      last = {
        kind: 'transient',
        status: 0,
        attempts: attempt,
        detail: `network error: ${err && err.message ? err.message : String(err)}`,
      };
    }
    if (attempt < MAX_ATTEMPTS) {
      await sleep(cfg.backoffMs * 2 ** (attempt - 1));
    }
  }
  return last;
}

function replayUrl(cfg, matchId) {
  return `${cfg.baseUrl}/api/${cfg.game}/ingest/replay/${encodeURIComponent(matchId)}`;
}
function matchUrl(cfg) {
  return `${cfg.baseUrl}/api/${cfg.game}/ingest/match`;
}

function authHeaders(cfg, extra = {}) {
  return { Authorization: `Bearer ${cfg.secret}`, ...extra };
}

// Core post sequence for one match. Returns an outcome:
// { kind: 'ok'|'transient'|'hard', stage, status, attempts, detail }
async function postMatch(cfg, result, replayBuf, replaySha) {
  const matchId = result.match_id;

  const replayOutcome = await postWithRetry(
    cfg,
    'replay',
    replayUrl(cfg, matchId),
    authHeaders(cfg, {
      'content-type': 'application/x-ndjson',
      'x-replay-sha256': replaySha,
    }),
    replayBuf,
  );
  if (replayOutcome.kind !== 'ok') {
    return { ...replayOutcome, stage: 'replay' };
  }

  const payload = { ...result, replay_sha256: replaySha };
  const matchBody = JSON.stringify(payload);
  let matchOutcome = await postWithRetry(
    cfg,
    'match',
    matchUrl(cfg),
    authHeaders(cfg, { 'content-type': 'application/json' }),
    matchBody,
  );

  if (matchOutcome.kind === 'replay-missing') {
    // 409 on match: the Worker does not have the replay (or its sha
    // disagrees). Re-post the replay once, then retry the match once.
    const repost = await postWithRetry(
      cfg,
      'replay',
      replayUrl(cfg, matchId),
      authHeaders(cfg, {
        'content-type': 'application/x-ndjson',
        'x-replay-sha256': replaySha,
      }),
      replayBuf,
    );
    if (repost.kind !== 'ok') {
      return { ...repost, stage: 'replay-repost' };
    }
    matchOutcome = await postWithRetry(
      cfg,
      'match',
      matchUrl(cfg),
      authHeaders(cfg, { 'content-type': 'application/json' }),
      matchBody,
    );
    if (matchOutcome.kind === 'replay-missing') {
      // Still missing after a successful replay re-post: treat as hard
      // conflict (e.g. sha conflict), not something spooling will fix.
      return { ...matchOutcome, kind: 'hard', stage: 'match' };
    }
  }
  return { ...matchOutcome, stage: 'match' };
}

async function spool(cfg, result, replayBuf, replaySha, outcome) {
  const dir = join(cfg.spoolDir, result.match_id);
  await mkdir(dir, { recursive: true });
  const payload = { ...result, replay_sha256: replaySha };
  await writeFile(join(dir, 'result.json'), JSON.stringify(payload, null, 2) + '\n');
  await writeFile(join(dir, 'replay.jsonl'), replayBuf);
  const error = {
    match_id: result.match_id,
    stage: outcome.stage,
    status: outcome.status,
    attempts: outcome.attempts,
    detail: outcome.detail,
    replay_sha256: replaySha,
    spooled_at: new Date().toISOString(),
  };
  await writeFile(join(dir, 'error.json'), JSON.stringify(error, null, 2) + '\n');
  return dir;
}

function validateResult(result) {
  if (!result || typeof result !== 'object') return 'result JSON is not an object';
  if (!result.match_id || typeof result.match_id !== 'string') {
    return 'result JSON missing string match_id';
  }
  if (!Array.isArray(result.participants) || result.participants.length === 0) {
    return 'result JSON missing participants array';
  }
  return null;
}

async function loadInputs(resultPath, replayPath) {
  let resultText;
  let replayBuf;
  try {
    resultText = await readFile(resultPath, 'utf8');
  } catch (err) {
    throw new Error(`cannot read result file ${resultPath}: ${err.message}`);
  }
  try {
    replayBuf = await readFile(replayPath);
  } catch (err) {
    throw new Error(`cannot read replay file ${replayPath}: ${err.message}`);
  }
  let result;
  try {
    result = JSON.parse(resultText);
  } catch (err) {
    throw new Error(`result file is not valid JSON: ${err.message}`);
  }
  const problem = validateResult(result);
  if (problem) throw new Error(problem);
  return { result, replayBuf };
}

function requireConfig(cfg) {
  if (!cfg.baseUrl) {
    throw new Error(
      `ARENA_CF_URL not set (env file: ${cfg.envFile}, or process env)`,
    );
  }
  if (!cfg.secret) {
    throw new Error(
      `ARENA_INGEST_SECRET not set (env file: ${cfg.envFile}, or process env)`,
    );
  }
}

function printDryRun(cfg, result, replayBuf, replaySha) {
  const payload = { ...result, replay_sha256: replaySha };
  const lines = [
    'DRY RUN — no requests will be sent',
    '',
    `POST ${replayUrl(cfg, result.match_id)}`,
    '  Authorization: Bearer <redacted>',
    '  content-type: application/x-ndjson',
    `  x-replay-sha256: ${replaySha}`,
    `  body: <${replayBuf.length} bytes of JSONL replay>`,
    '',
    `POST ${matchUrl(cfg)}`,
    '  Authorization: Bearer <redacted>',
    '  content-type: application/json',
    '  body:',
    JSON.stringify(payload, null, 2)
      .split('\n')
      .map((l) => `  ${l}`)
      .join('\n'),
    '',
    `game: ${cfg.game}`,
    `spool dir (on transient failure): ${join(cfg.spoolDir, result.match_id)}`,
  ];
  console.log(lines.join('\n'));
}

async function runSingle(cfg, resultPath, replayPath, dryRun) {
  const { result, replayBuf } = await loadInputs(resultPath, replayPath);
  const replaySha = sha256Hex(replayBuf);
  if (result.replay_sha256 && result.replay_sha256 !== replaySha) {
    console.error(
      `warning: result replay_sha256 (${result.replay_sha256}) != computed (${replaySha}); using computed`,
    );
  }
  if (dryRun) {
    printDryRun(cfg, result, replayBuf, replaySha);
    return EXIT_OK;
  }
  requireConfig(cfg);
  const outcome = await postMatch(cfg, result, replayBuf, replaySha);
  if (outcome.kind === 'ok') {
    console.log(
      `ok: posted replay+match for ${result.match_id} (replay sha256 ${replaySha})`,
    );
    return EXIT_OK;
  }
  if (outcome.kind === 'transient') {
    const dir = await spool(cfg, result, replayBuf, replaySha, outcome);
    console.error(
      `spooled: ${result.match_id} failed at ${outcome.stage} (${outcome.detail}); spooled to ${dir}`,
    );
    return EXIT_SPOOLED;
  }
  console.error(
    `hard fail: ${result.match_id} failed at ${outcome.stage} (${outcome.detail}); not spooled`,
  );
  return EXIT_HARD_FAIL;
}

async function runFlush(cfg) {
  requireConfig(cfg);
  let entries = [];
  if (existsSync(cfg.spoolDir)) {
    entries = (await readdir(cfg.spoolDir, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  }
  if (entries.length === 0) {
    console.log('spool empty: nothing to flush');
    return EXIT_OK;
  }
  let anyTransient = false;
  let anyHard = false;
  for (const matchId of entries) {
    const dir = join(cfg.spoolDir, matchId);
    let result;
    let replayBuf;
    try {
      result = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'));
      replayBuf = await readFile(join(dir, 'replay.jsonl'));
    } catch (err) {
      console.error(`hard fail: spool entry ${matchId} unreadable: ${err.message}`);
      anyHard = true;
      continue;
    }
    const problem = validateResult(result);
    if (problem) {
      console.error(`hard fail: spool entry ${matchId}: ${problem}`);
      anyHard = true;
      continue;
    }
    const replaySha = sha256Hex(replayBuf);
    const outcome = await postMatch(cfg, result, replayBuf, replaySha);
    if (outcome.kind === 'ok') {
      await rm(dir, { recursive: true, force: true });
      console.log(`ok: flushed ${matchId}`);
    } else if (outcome.kind === 'transient') {
      anyTransient = true;
      await spool(cfg, result, replayBuf, replaySha, outcome);
      console.error(
        `still spooled: ${matchId} failed at ${outcome.stage} (${outcome.detail})`,
      );
    } else {
      anyHard = true;
      await spool(cfg, result, replayBuf, replaySha, outcome);
      console.error(
        `hard fail: ${matchId} failed at ${outcome.stage} (${outcome.detail}); left in spool for inspection`,
      );
    }
  }
  if (anyHard) return EXIT_HARD_FAIL;
  if (anyTransient) return EXIT_SPOOLED;
  return EXIT_OK;
}

function usage() {
  console.error(
    [
      'usage:',
      '  node post-result.mjs <result.json> <replay.jsonl>',
      '  node post-result.mjs --dry-run <result.json> <replay.jsonl>',
      '  node post-result.mjs --flush-spool',
    ].join('\n'),
  );
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const flush = args.includes('--flush-spool');
  const positional = args.filter((a) => !a.startsWith('--'));
  const cfg = await loadConfig();
  try {
    if (flush) {
      if (dryRun || positional.length > 0) {
        usage();
        return EXIT_HARD_FAIL;
      }
      return await runFlush(cfg);
    }
    if (positional.length !== 2) {
      usage();
      return EXIT_HARD_FAIL;
    }
    return await runSingle(cfg, positional[0], positional[1], dryRun);
  } catch (err) {
    console.error(`hard fail: ${err && err.message ? err.message : String(err)}`);
    return EXIT_HARD_FAIL;
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`hard fail: ${err && err.message ? err.message : String(err)}`);
    process.exit(EXIT_HARD_FAIL);
  },
);
