#!/usr/bin/env node
// export-and-post.mjs — one-shot Thor Plane sync driver (Node >= 20, zero deps).
//
// Runs export-results.mjs over the base ladder server's data dir, then
// posts every not-yet-posted match through post-result.mjs:
//
//   node export-and-post.mjs --data-dir <dir> --out <outbox-dir>
//       [--state <posted.json>] [--sim-version <v>] [--season <id>]
//       [--dry-run]
//
// State: <outbox-dir>/exported.json (exporter idempotency) and the posted
// state (default <outbox-dir>/posted.json): {posted:{match_id:{posted_at,
// replay_sha256}}}. A match is marked posted only when the poster exits 0.
// Poster exit 2 (spooled) leaves the match unmarked — the spool timer
// flushes it, and a later driver run re-posting is harmless (Worker
// ingest is idempotent on match_id + hash). Poster exit 1 (hard fail)
// leaves it unmarked and fails the run loudly.
//
// Exit codes: 0 everything posted (or already posted) · 2 some matches
// pending (spooled/transient) · 1 hard fail (exporter failed, poster hard
// fail, bad args). --dry-run forwards to the poster and marks nothing.
//
// This is the command the ladder server's systemd path unit (or a
// post-match hook) should invoke; see EXPORTER.md. The ingest secret is
// handled entirely inside post-result.mjs and never printed here.

import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const exporterPath = join(here, 'export-results.mjs');
const posterPath = join(here, 'post-result.mjs');

function runNode(script, args) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [script, ...args], {
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => resolvePromise({ code, stdout, stderr }));
  });
}

function parseArgs(argv) {
  const opts = { dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--data-dir') opts.dataDir = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--state') opts.state = argv[++i];
    else if (a === '--sim-version') opts.simVersion = argv[++i];
    else if (a === '--season') opts.season = argv[++i];
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!opts.dataDir) throw new Error('--data-dir is required');
  if (!opts.out) throw new Error('--out is required');
  return opts;
}

// Round-4 poster fix: sync until db.json stops growing. The systemd path
// unit coalesces triggers while the export service is active, so a final
// db write landing during a running export produced no second trigger
// (round 3: public ladder sat 33 matches behind until manual flush).
// Looping until the match count is stable across a full pass closes the
// hole regardless of trigger coalescing.
async function dbMatchCount(dataDir) {
  try {
    const db = JSON.parse(await readFile(join(dataDir, 'db.json'), 'utf8'));
    return Object.keys(db.matches || {}).length;
  } catch {
    return -1; // mid-write or unreadable: treat as changed, retry next pass
  }
}

async function loadPosted(path) {
  if (!existsSync(path)) return { posted: {} };
  const parsed = JSON.parse(await readFile(path, 'utf8'));
  if (!parsed || typeof parsed.posted !== 'object') {
    throw new Error(`posted state ${path} is malformed (expected {posted:{...}})`);
  }
  return parsed;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const outDir = resolve(opts.out);
  await mkdir(outDir, { recursive: true });
  const exportedState = join(outDir, 'exported.json');
  const postedPath = opts.state ? resolve(opts.state) : join(outDir, 'posted.json');
  const postedState = await loadPosted(postedPath);

  const exportArgs = ['--data-dir', opts.dataDir, '--out', outDir, '--state', exportedState];
  if (opts.simVersion) exportArgs.push('--sim-version', opts.simVersion);
  if (opts.season) exportArgs.push('--season', opts.season);
  let postedNow = 0;
  let alreadyPosted = 0;
  let pending = 0;
  let hardFails = 0;
  let expCode = 0;
  // Round-4 evidence (2026-12-20): a 225-match round grew the db
  // across all 5 passes (450->459->477->557->666); the cap exited
  // at 560 posted with growth known, and the path unit did not
  // re-fire for writes that landed during service activation.
  // Passes shrink as posting catches up, so a high cap makes
  // exit-with-growth practically unreachable; the 10-min timer
  // remains the backstop.
  const MAX_PASSES = 100;
  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    const countBefore = await dbMatchCount(opts.dataDir);
    const exp = await runNode(exporterPath, exportArgs);
    process.stdout.write(exp.stdout);
    process.stderr.write(exp.stderr);
    if (exp.code === 1) {
      console.error('hard fail: exporter failed; nothing posted');
      return 1;
    }
    expCode = exp.code;

    const manifest = JSON.parse(await readFile(join(outDir, 'manifest.json'), 'utf8'));
    pending = 0;
    hardFails = 0;
    alreadyPosted = 0;

  for (const entry of manifest) {
    const prior = postedState.posted[entry.match_id];
    if (prior && prior.replay_sha256 === entry.replay_sha256) {
      alreadyPosted++;
      continue;
    }
    const posterArgs = [];
    if (opts.dryRun) posterArgs.push('--dry-run');
    posterArgs.push(join(outDir, entry.result_file), entry.replay_file);
    const res = await runNode(posterPath, posterArgs);
    process.stdout.write(res.stdout);
    process.stderr.write(res.stderr);
    if (res.code === 0) {
      postedNow++;
      if (!opts.dryRun) {
        postedState.posted[entry.match_id] = {
          posted_at: new Date().toISOString(),
          replay_sha256: entry.replay_sha256,
        };
        await writeFile(postedPath, JSON.stringify(postedState, null, 2) + '\n');
      }
    } else if (res.code === 2) {
      pending++;
      console.error(`pending: ${entry.match_id} spooled by poster; will retry`);
    } else {
      hardFails++;
      console.error(`hard fail: poster rejected ${entry.match_id} (exit ${res.code})`);
    }
  }

    const countAfter = await dbMatchCount(opts.dataDir);
    if (countAfter === countBefore && countAfter >= 0) {
      console.log(`sync stable after pass ${pass} (db matches ${countAfter})`);
      break;
    }
    console.log(`db grew during pass ${pass} (${countBefore} -> ${countAfter}); re-syncing`);
    if (pass === MAX_PASSES) {
      console.error(`warning: db still changing after ${MAX_PASSES} passes; timer will catch the rest`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  console.log(
    `sync: ${postedNow} posted, ${alreadyPosted} already posted, ${pending} pending, ${hardFails} hard fails` +
      (expCode === 2 ? ' (exporter partial: see export-report.json)' : ''),
  );
  if (hardFails > 0) return 1;
  if (pending > 0 || expCode === 2) return 2;
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`hard fail: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  },
);
