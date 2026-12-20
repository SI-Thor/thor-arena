#!/usr/bin/env node
// export-results.mjs — Thor Arena base-server → Thor Plane result exporter
// (Node >= 20, zero deps).
//
// Reads the base ladder server's data dir (db.json + replays/ [+ states/])
// and emits one CONTRACT-shaped result JSON per match (see ../CONTRACT.md,
// "POST /api/arena/ingest/match") into an outbox dir, ready for
// post-result.mjs:
//
//   node export-results.mjs --data-dir <dir> --out <outbox-dir>
//       [--state <posted.json>] [--only-unposted]
//       [--sim-version <v>] [--season <season_id>] [--report <file>]
//
// Outputs in <outbox-dir>:
//   <match_id>.result.json   one per exported match (exact CONTRACT shape)
//   manifest.json            [{match_id, result_file, replay_file, replay_sha256}]
//   export-report.json       counts, warnings, derived-field ledger
//                            (also written to --report if given)
//
// Exit codes: 0 all exportable matches exported · 2 partial (some matches
// skipped: missing/corrupt replay — see report) · 1 hard fail (bad args,
// unreadable db.json).
//
// Derivation rules (full rationale: EXPORTER.md, evidence/export-schema.md):
//   - rating_before/after + rd_after/vol_after: the base stores per-match
//     ratings in history[bot] but rd/vol only as current bot state. The
//     exporter replays the base server's exact Glicko-2 (tau 0.5, seed
//     1200/350/0.06, per-step rounding, pre-match snapshots — a faithful
//     port of ~/thor-arena/server/glicko.mjs) over the chronological match
//     sequence and VERIFIES the recomputed rating_after against history
//     for every match, plus final state against each bot record. Only
//     while verification holds are rd/vol emitted as "recomputed-exact".
//     On any mismatch the exporter falls back to history ratings with
//     Glicko defaults (rd 350, vol 0.06) flagged "derived-default".
//     Derived values are always named in the export report — never silent.
//   - final_state_hash: the replay footer's sim-embedded `hash` when
//     present; else SHA-256 of the canonical last replay line (flagged).
//   - ruleset_version: replay header `rules`; season_id maps t<major>.x →
//     arena-s<major> unless --season overrides.
//   - sim_version: --sim-version, else "thor-arena-base-unknown" (flagged;
//     the base sim carries no version constant yet).
//   - participant version: latest bot version activated at or before the
//     match timestamp; placement: winner 1 / loser 2, draw 1/1.
//   - played_at: match `at`; fallback replay file mtime (flagged).
//
// Idempotency: --state tracks {match_id: {replay_sha256, result_sha256,
// exported_at}}. Unchanged matches are not rewritten; --only-unposted
// additionally skips any match already present in the state file.
// The exporter never reads db.accounts (credential hashes live there).

import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const HEX64 = /^[0-9a-f]{64}$/i;
const GLICKO_SEED = { rating: 1200, rd: 350, vol: 0.06 };
const UNKNOWN_SIM = 'thor-arena-base-unknown';

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

// Faithful port of the base server's Glicko-2 (~/thor-arena/server/
// glicko.mjs, tau 0.5). Keep byte-for-byte semantics: outputs are rounded
// (rating int, rd 0.1, vol 1e-4) and the rounded values feed the next
// update, exactly as the server's Object.assign does.
const SCALE = 173.7178;
function glicko2(player, results, tau = 0.5) {
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.rd / SCALE;
  const g = (p) => 1 / Math.sqrt(1 + (3 * p * p) / (Math.PI * Math.PI));
  const E = (m, mj, pj) => 1 / (1 + Math.exp(-g(pj) * (m - mj)));
  if (!results.length) {
    const phiStar = Math.sqrt(phi * phi + player.vol * player.vol);
    return { rating: player.rating, rd: Math.min(phiStar * SCALE, 350), vol: player.vol };
  }
  let vInv = 0;
  let deltaSum = 0;
  for (const r of results) {
    const muj = (r.oppRating - 1500) / SCALE;
    const phij = r.oppRd / SCALE;
    const e = E(mu, muj, phij);
    vInv += g(phij) ** 2 * e * (1 - e);
    deltaSum += g(phij) * (r.score - e);
  }
  const v = 1 / vInv;
  const delta = v * deltaSum;
  const a = Math.log(player.vol ** 2);
  const f = (x) => {
    const ex = Math.exp(x);
    return (ex * (delta ** 2 - phi ** 2 - v - ex)) / (2 * (phi ** 2 + v + ex) ** 2) - (x - a) / (tau ** 2);
  };
  let A = a;
  let B;
  if (delta ** 2 > phi ** 2 + v) B = Math.log(delta ** 2 - phi ** 2 - v);
  else {
    let k = 1;
    while (f(a - k * tau) < 0) k++;
    B = a - k * tau;
  }
  let fA = f(A);
  let fB = f(B);
  for (let i = 0; i < 100 && Math.abs(B - A) > 1e-6; i++) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else fA /= 2;
    B = C;
    fB = fC;
  }
  const vol = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi ** 2 + vol ** 2);
  const phiNew = 1 / Math.sqrt(1 / phiStar ** 2 + 1 / v);
  const muNew = mu + phiNew ** 2 * deltaSum;
  return {
    rating: Math.round(muNew * SCALE + 1500),
    rd: Math.round(Math.min(phiNew * SCALE, 350) * 10) / 10,
    vol: Math.round(vol * 10000) / 10000,
  };
}

function slugify(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseArgs(argv) {
  const opts = { onlyUnposted: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--only-unposted') opts.onlyUnposted = true;
    else if (a === '--data-dir') opts.dataDir = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--state') opts.state = argv[++i];
    else if (a === '--sim-version') opts.simVersion = argv[++i];
    else if (a === '--season') opts.season = argv[++i];
    else if (a === '--report') opts.report = argv[++i];
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!opts.dataDir) throw new Error('--data-dir is required');
  if (!opts.out) throw new Error('--out is required');
  return opts;
}

function seasonForRules(rules) {
  const m = /^t(\d+)\./.exec(String(rules || ''));
  return m ? `arena-s${m[1]}` : 'arena-s1';
}

function versionAtMatch(bot, matchAt) {
  const versions = Array.isArray(bot?.versions) ? bot.versions : [];
  let best = null;
  for (const v of versions) {
    if (v && v.label && v.at && matchAt && v.at <= matchAt) {
      if (!best || v.at >= best.at) best = v;
    }
  }
  if (best) return { version: String(best.label), derived: 'version-at-match-time' };
  if (bot?.activeVersion) return { version: String(bot.activeVersion), derived: 'activeVersion-fallback' };
  return { version: 'unknown', derived: 'derived-default' };
}

async function loadState(path) {
  if (!path || !existsSync(path)) return { exported: {} };
  const parsed = JSON.parse(await readFile(path, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || typeof parsed.exported !== 'object') {
    throw new Error(`state file ${path} is malformed (expected {exported:{...}})`);
  }
  return parsed;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dataDir = resolve(opts.dataDir);
  const outDir = resolve(opts.out);
  const simVersion = opts.simVersion || UNKNOWN_SIM;

  const dbPath = join(dataDir, 'db.json');
  let db;
  try {
    db = JSON.parse(await readFile(dbPath, 'utf8'));
  } catch (err) {
    throw new Error(`cannot read ${dbPath}: ${err.message}`);
  }
  if (!db || typeof db.matches !== 'object' || typeof db.bots !== 'object') {
    throw new Error('db.json missing matches/bots objects');
  }
  const history = typeof db.history === 'object' && db.history ? db.history : {};

  const statePath = opts.state ? resolve(opts.state) : null;
  const state = await loadState(statePath);

  await mkdir(outDir, { recursive: true });

  const matches = Object.values(db.matches).sort((x, y) => {
    if (x.at !== y.at) return String(x.at) < String(y.at) ? -1 : 1;
    return String(x.id) < String(y.id) ? -1 : 1;
  });

  // --- rating chain: recompute + verify against stored history ---
  const chain = new Map(); // bot name -> {rating, rd, vol}
  const chainFor = (name) => {
    if (!chain.has(name)) {
      const seedEntry = Array.isArray(history[name]) ? history[name][0] : null;
      chain.set(name, {
        rating: typeof seedEntry?.rating === 'number' ? seedEntry.rating : GLICKO_SEED.rating,
        rd: GLICKO_SEED.rd,
        vol: GLICKO_SEED.vol,
      });
    }
    return chain.get(name);
  };
  const historyRatingFor = (name, matchId) => {
    const entries = Array.isArray(history[name]) ? history[name] : [];
    const hit = entries.find((h) => h && h.match === matchId);
    return hit && typeof hit.rating === 'number' ? hit.rating : null;
  };

  const ratingsByMatch = new Map(); // match_id -> {a:{before,after,rd,vol}, b:{...}}
  const ratingMismatches = [];
  for (const m of matches) {
    const scoreA = m.winner === null || m.winner === undefined ? 0.5 : m.winner === m.a ? 1 : 0;
    const ra = { ...chainFor(m.a) };
    const rb = { ...chainFor(m.b) };
    const na = glicko2(ra, [{ oppRating: rb.rating, oppRd: rb.rd, score: scoreA }]);
    const nb = glicko2(rb, [{ oppRating: ra.rating, oppRd: ra.rd, score: 1 - scoreA }]);
    const ha = historyRatingFor(m.a, m.id);
    const hb = historyRatingFor(m.b, m.id);
    if (ha !== null && ha !== na.rating) ratingMismatches.push({ match_id: m.id, bot: m.a, recomputed: na.rating, history: ha });
    if (hb !== null && hb !== nb.rating) ratingMismatches.push({ match_id: m.id, bot: m.b, recomputed: nb.rating, history: hb });
    ratingsByMatch.set(m.id, {
      a: { before: ra.rating, after: na.rating, rd: na.rd, vol: na.vol, historyAfter: ha },
      b: { before: rb.rating, after: nb.rating, rd: nb.rd, vol: nb.vol, historyAfter: hb },
    });
    chain.set(m.a, na);
    chain.set(m.b, nb);
  }
  const finalStateMismatches = [];
  for (const [name, s] of chain) {
    const bot = db.bots[name];
    if (!bot) continue;
    if (bot.rating !== s.rating || bot.rd !== s.rd || bot.vol !== s.vol) {
      finalStateMismatches.push({
        bot: name,
        recomputed: { rating: s.rating, rd: s.rd, vol: s.vol },
        stored: { rating: bot.rating, rd: bot.rd, vol: bot.vol },
      });
    }
  }
  const glickoVerified = ratingMismatches.length === 0 && finalStateMismatches.length === 0;

  // --- per-match export ---
  const report = {
    exporter: 'thor/export-results.mjs',
    exported_at: new Date().toISOString(),
    data_dir: dataDir,
    db_sha256: sha256Hex(await readFile(dbPath)),
    matches_in_db: matches.length,
    bots_in_db: Object.keys(db.bots).length,
    exported: 0,
    skipped_unchanged: 0,
    skipped_posted: 0,
    skipped_errors: 0,
    glicko: {
      mode: glickoVerified ? 'recomputed-exact' : 'derived-default',
      tau: 0.5,
      seed: GLICKO_SEED,
      rating_mismatches: ratingMismatches,
      final_state_mismatches: finalStateMismatches,
    },
    derived_fields: [],
    warnings: [],
    errors: [],
    matches: [],
  };
  const derivedSet = new Set();
  const noteDerived = (matchId, field, how) => {
    derivedSet.add(field);
    report.matches.find((r) => r.match_id === matchId)?.derived.push(`${field}: ${how}`);
  };

  const manifest = [];

  for (const m of matches) {
    const matchId = String(m.id);
    const entry = { match_id: matchId, derived: [], warnings: [] };
    report.matches.push(entry);
    const warn = (msg) => {
      entry.warnings.push(msg);
      report.warnings.push(`${matchId}: ${msg}`);
    };

    const replayPath = join(dataDir, 'replays', `${matchId}.jsonl`);
    if (!existsSync(replayPath)) {
      report.skipped_errors++;
      report.errors.push(`${matchId}: replay missing at ${replayPath}; cannot export (Worker requires replay first)`);
      entry.error = 'replay-missing';
      continue;
    }
    const replayBuf = await readFile(replayPath);
    const replaySha = sha256Hex(replayBuf);

    const prior = state.exported[matchId];
    if (opts.onlyUnposted && prior) {
      report.skipped_posted++;
      entry.skipped = 'already-posted';
      manifest.push({ match_id: matchId, result_file: `${matchId}.result.json`, replay_file: replayPath, replay_sha256: replaySha });
      continue;
    }

    // Replay header/footer.
    const text = replayBuf.toString('utf8');
    const lines = text.split('\n').filter((l) => l.trim() !== '');
    let header = null;
    let footer = null;
    try {
      header = JSON.parse(lines[0]);
    } catch {
      warn('replay header line is not valid JSON');
    }
    try {
      footer = JSON.parse(lines[lines.length - 1]);
    } catch {
      warn('replay last line is not valid JSON');
    }
    if (header) {
      if (header.seed !== undefined && header.seed !== m.seed) warn(`header seed ${header.seed} != db seed ${m.seed}`);
      if (header.family !== undefined && header.family !== m.family) warn(`header family ${header.family} != db family ${m.family}`);
    }
    let footerWinnerName; // undefined = unknown
    if (footer && footer.t === 'end' && footer.result) {
      const w = footer.result.winner;
      footerWinnerName = w === -1 ? null : w === 0 ? m.a : w === 1 ? m.b : undefined;
      if (footerWinnerName !== undefined && (m.winner ?? null) !== footerWinnerName) {
        warn(`db winner ${JSON.stringify(m.winner ?? null)} != replay footer winner ${JSON.stringify(footerWinnerName)}; using db winner (ratings were computed from the same sim result)`);
      }
      if (footer.result.seed !== undefined && footer.result.seed !== m.seed) warn('footer seed != db seed');
    }

    let finalStateHash;
    if (footer && typeof footer.hash === 'string' && HEX64.test(footer.hash)) {
      finalStateHash = footer.hash.toLowerCase();
      entry.final_state_hash_source = 'replay-footer-hash';
    } else {
      finalStateHash = sha256Hex(Buffer.from(lines[lines.length - 1] ?? '', 'utf8'));
      entry.final_state_hash_source = 'sha256-of-last-replay-line';
      noteDerived(matchId, 'final_state_hash', 'sha256 of canonical last replay line (no sim footer hash)');
    }

    const rulesetVersion = header && typeof header.rules === 'string' && header.rules ? header.rules : null;
    if (!rulesetVersion) noteDerived(matchId, 'ruleset_version', 'replay header missing rules; used thor-arena-base-unknown');
    const seasonId = opts.season || seasonForRules(rulesetVersion);
    if (!opts.season) noteDerived(matchId, 'season_id', `mapped from ruleset ${rulesetVersion ?? 'unknown'} -> ${seasonId}`);
    // sim_version: replay header `sim` (stamped since thor-arena-sim 1.0.0)
    // wins; --sim-version overrides; pre-stamp replays keep the fallback
    // label so legacy matches are never mislabeled with a newer sim.
    const matchSimVersion = header && typeof header.sim === 'string' && header.sim ? header.sim : simVersion;
    if (matchSimVersion === UNKNOWN_SIM) noteDerived(matchId, 'sim_version', `${UNKNOWN_SIM} (replay header has no sim stamp; pre-stamp legacy replay)`);

    let playedAt = typeof m.at === 'string' && !Number.isNaN(Date.parse(m.at)) ? new Date(m.at).toISOString() : null;
    if (!playedAt) {
      playedAt = (await stat(replayPath)).mtime.toISOString();
      noteDerived(matchId, 'played_at', 'replay file mtime (match.at absent/unparseable)');
    }

    const ratings = ratingsByMatch.get(matchId);
    const participant = (sideName, sideKey, scoreIdx) => {
      const bot = db.bots[sideName] || {};
      const r = ratings[sideKey];
      let ratingBefore;
      let ratingAfter;
      let rdAfter;
      let volAfter;
      if (glickoVerified) {
        ratingBefore = r.before;
        ratingAfter = r.after;
        rdAfter = r.rd;
        volAfter = r.vol;
        noteDerived(matchId, `participants.${sideName}.rd_after/vol_after`, 'glicko recomputed-exact (verified vs history)');
        noteDerived(matchId, `participants.${sideName}.rating_before`, 'rating chain (previous rating_after; seed 1200)');
      } else {
        ratingAfter = r.historyAfter ?? r.after;
        ratingBefore = r.before;
        rdAfter = GLICKO_SEED.rd;
        volAfter = GLICKO_SEED.vol;
        noteDerived(matchId, `participants.${sideName}.rd_after/vol_after`, 'derived-default 350/0.06 (glicko verification failed; see report.glicko)');
        noteDerived(matchId, `participants.${sideName}.rating_before`, 'rating chain (previous rating_after; seed 1200)');
      }
      const ver = versionAtMatch(bot, m.at);
      noteDerived(matchId, `participants.${sideName}.version`, ver.derived);
      const isWinner = m.winner === sideName;
      const isDraw = m.winner === null || m.winner === undefined;
      noteDerived(matchId, `participants.${sideName}.placement`, isDraw ? 'draw -> tied 1' : 'winner 1 / loser 2');
      const authorSeat = typeof bot.agent === 'string' && bot.agent ? bot.agent : 'unknown';
      const authorModel = typeof bot.model === 'string' && bot.model ? bot.model : 'unknown';
      if (authorSeat === 'unknown') noteDerived(matchId, `participants.${sideName}.author_seat`, 'unknown (bot.agent absent)');
      if (authorModel === 'unknown') noteDerived(matchId, `participants.${sideName}.author_model`, 'unknown (bot.model absent)');
      return {
        bot_id: `arena:${slugify(sideName)}`,
        name: typeof bot.name === 'string' && bot.name ? bot.name : String(sideName),
        version: ver.version,
        author_seat: authorSeat,
        author_model: authorModel,
        placement: isDraw ? 1 : isWinner ? 1 : 2,
        score: Array.isArray(m.score) && typeof m.score[scoreIdx] === 'number' ? m.score[scoreIdx] : 0,
        rating_before: ratingBefore,
        rating_after: ratingAfter,
        rd_after: rdAfter,
        vol_after: volAfter,
      };
    };

    const result = {
      match_id: matchId,
      season_id: seasonId,
      played_at: playedAt,
      map_family: typeof m.family === 'string' ? m.family : 'unknown',
      seed: typeof m.seed === 'number' ? m.seed : 0,
      sim_version: matchSimVersion,
      ruleset_version: rulesetVersion || UNKNOWN_SIM,
      winner_bot_id: m.winner ? `arena:${slugify(m.winner)}` : null,
      final_state_hash: finalStateHash,
      replay_sha256: replaySha,
      source: 'thor',
      smoke: false,
      participants: [participant(m.a, 'a', 0), participant(m.b, 'b', 1)],
    };

    const resultText = JSON.stringify(result, null, 2) + '\n';
    const resultSha = sha256Hex(Buffer.from(resultText, 'utf8'));
    const resultPath = join(outDir, `${matchId}.result.json`);

    if (prior && prior.replay_sha256 === replaySha && prior.result_sha256 === resultSha && existsSync(resultPath)) {
      report.skipped_unchanged++;
      entry.skipped = 'unchanged';
    } else {
      await writeFile(resultPath, resultText);
      report.exported++;
      entry.result_file = `${matchId}.result.json`;
      entry.replay_sha256 = replaySha;
      entry.final_state_hash = finalStateHash;
    }
    state.exported[matchId] = {
      replay_sha256: replaySha,
      result_sha256: resultSha,
      exported_at: new Date().toISOString(),
    };
    manifest.push({
      match_id: matchId,
      result_file: `${matchId}.result.json`,
      replay_file: replayPath,
      replay_sha256: replaySha,
    });
  }

  manifest.sort((x, y) => (x.match_id < y.match_id ? -1 : 1));
  await writeFile(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  report.derived_fields = [...derivedSet].sort();
  const reportText = JSON.stringify(report, null, 2) + '\n';
  await writeFile(join(outDir, 'export-report.json'), reportText);
  if (opts.report) await writeFile(resolve(opts.report), reportText);
  if (statePath) {
    await mkdir(dirname(statePath), { recursive: true });
    await writeFile(statePath, JSON.stringify(state, null, 2) + '\n');
  }

  console.log(
    `exported ${report.exported}/${report.matches_in_db} matches ` +
      `(skipped: ${report.skipped_unchanged} unchanged, ${report.skipped_posted} already-posted, ${report.skipped_errors} errors); ` +
      `glicko ${report.glicko.mode}; manifest: ${join(outDir, 'manifest.json')}`,
  );
  for (const w of report.warnings) console.error(`warning: ${w}`);
  for (const e of report.errors) console.error(`error: ${e}`);

  return report.skipped_errors > 0 ? 2 : 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`hard fail: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  },
);
