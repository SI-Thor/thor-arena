#!/usr/bin/env node
// gen-fixture.mjs — deterministic smoke-match fixture generator (zero deps).
//
// Writes, next to this script:
//   fixtures/smoke-replay.jsonl   (~40 lines of tick events)
//   fixtures/smoke-result.json    (ingest match payload)
//
// The result's replay_sha256 is computed from the exact replay bytes
// written, and final_state_hash is the SHA-256 of a canonical final-state
// string that is also embedded in the replay's final line
// (`final_state_canonical`), so any verifier can recompute both hashes.
//
// Deterministic: same output bytes on every run. No secrets involved.

import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(here, 'fixtures');

const MATCH_ID = 'arena-smoke-0001';
const SEASON_ID = 'arena-s0-smoke';
const PLAYED_AT = '2026-12-19T21:00:00Z';
const SEED = 42;
const SIM_VERSION = '0.1.0-smoke';
const RULESET_VERSION = 'arena-s0';
const MAP_FAMILY = 'smoke-arena';
const TICKS = 38;

const BRAWLER = 'arena:smoke-brawler';
const HOLDER = 'arena:smoke-holder';

// Deterministic mini-simulation: the brawler closes on the holder and
// trades fire; the holder stays put. Positions/hp are pure functions of
// the tick number, so the replay is byte-stable.
function tickState(tick) {
  // Brawler starts at x=10, advances 2/tick toward the holder at x=90,
  // stopping at range 12 (x=78) from tick 34 on.
  const brawlerX = Math.min(10 + 2 * tick, 78);
  const brawlerY = 50 + ((tick * 7) % 5) - 2;
  const holderX = 90;
  const holderY = 50;
  // Fire starts once in range (tick >= 20). Brawler deals 4/tick,
  // holder returns 1/tick. At the tick cap the holder is down to
  // 24 hp against the brawler's 81, so the brawler wins on remaining hp.
  const inRange = tick >= 20;
  const shots = inRange ? tick - 19 : 0;
  const holderHp = Math.max(100 - 4 * shots, 0);
  const brawlerHp = Math.max(100 - shots, 0);
  return { brawlerX, brawlerY, holderX, holderY, holderHp, brawlerHp, inRange };
}

// Canonical final-state string: stable key order, no whitespace variance.
// This exact string is hashed into final_state_hash and embedded in the
// replay so the hash is independently recomputable.
function canonicalFinalState(final) {
  return JSON.stringify({
    match_id: MATCH_ID,
    tick: TICKS,
    winner_bot_id: BRAWLER,
    bots: [
      { bot_id: BRAWLER, x: final.brawlerX, y: final.brawlerY, hp: final.brawlerHp },
      { bot_id: HOLDER, x: final.holderX, y: final.holderY, hp: final.holderHp },
    ],
  });
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

async function main() {
  const lines = [];
  lines.push(
    JSON.stringify({
      type: 'match_start',
      match_id: MATCH_ID,
      season_id: SEASON_ID,
      seed: SEED,
      sim_version: SIM_VERSION,
      ruleset_version: RULESET_VERSION,
      map_family: MAP_FAMILY,
      bots: [BRAWLER, HOLDER],
    }),
  );
  for (let tick = 1; tick <= TICKS; tick++) {
    const s = tickState(tick);
    lines.push(
      JSON.stringify({
        type: 'tick',
        tick,
        bots: [
          { bot_id: BRAWLER, x: s.brawlerX, y: s.brawlerY, hp: s.brawlerHp },
          { bot_id: HOLDER, x: s.holderX, y: s.holderY, hp: s.holderHp },
        ],
        events: s.inRange
          ? [
              { bot_id: BRAWLER, action: 'fire', target: HOLDER },
              { bot_id: HOLDER, action: 'fire', target: BRAWLER },
            ]
          : [{ bot_id: BRAWLER, action: 'move' }],
      }),
    );
  }
  const final = tickState(TICKS);
  const finalStateCanonical = canonicalFinalState(final);
  const finalStateHash = sha256Hex(finalStateCanonical);
  lines.push(
    JSON.stringify({
      type: 'match_end',
      tick: TICKS,
      winner_bot_id: BRAWLER,
      final_state_canonical: finalStateCanonical,
      final_state_hash: finalStateHash,
    }),
  );

  const replayText = lines.join('\n') + '\n';
  const replaySha256 = sha256Hex(replayText);

  // Plausible Glicko-2 fields for two fresh 1500/350/0.06 bots: the
  // winner gains rating and sheds RD, the loser mirrors. (The Thor is
  // the rating authority; this fixture only needs plausible values.)
  const result = {
    match_id: MATCH_ID,
    season_id: SEASON_ID,
    played_at: PLAYED_AT,
    map_family: MAP_FAMILY,
    seed: SEED,
    sim_version: SIM_VERSION,
    ruleset_version: RULESET_VERSION,
    winner_bot_id: BRAWLER,
    final_state_hash: finalStateHash,
    replay_sha256: replaySha256,
    source: 'smoke-fixture',
    smoke: true,
    participants: [
      {
        bot_id: BRAWLER,
        name: 'Smoke Brawler',
        version: '1',
        author_seat: 'fixture',
        author_model: 'fixture-generator',
        placement: 1,
        score: 87,
        rating_before: 1500,
        rating_after: 1578.4,
        rd_after: 282.1,
        vol_after: 0.0598,
      },
      {
        bot_id: HOLDER,
        name: 'Smoke Holder',
        version: '1',
        author_seat: 'fixture',
        author_model: 'fixture-generator',
        placement: 2,
        score: 42,
        rating_before: 1500,
        rating_after: 1421.6,
        rd_after: 282.1,
        vol_after: 0.0598,
      },
    ],
  };

  await mkdir(fixturesDir, { recursive: true });
  await writeFile(join(fixturesDir, 'smoke-replay.jsonl'), replayText);
  await writeFile(
    join(fixturesDir, 'smoke-result.json'),
    JSON.stringify(result, null, 2) + '\n',
  );

  console.log(`wrote fixtures/smoke-replay.jsonl (${lines.length} lines)`);
  console.log(`  replay_sha256:    ${replaySha256}`);
  console.log(`wrote fixtures/smoke-result.json`);
  console.log(`  final_state_hash: ${finalStateHash}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
