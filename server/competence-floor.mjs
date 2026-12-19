// Thor Arena competence floor — the engagement gate behind version activation.
//
// Round 1's smoke test was legality-only (no exceptions, few timeouts, not
// eliminated before 300 ticks), and three inert bots passed it because their
// opponents won by hill lock, not elimination (docs/ROUND2-DIAGNOSTICS.md).
// The floor extends legality with competence, in three tiers:
//
//   draft     — draft() returns a legal squad at every swept seed/family.
//               The sweep uses ladder-style seeds because a seed-dependent
//               draft bug (gemma-raider budgeted against the match seed)
//               is invisible at small seeds and invalid at ladder seeds.
//   alive     — the squad actually moves (moveTicks > 0) in every battery
//               game, and no battery game falls back to the default draft.
//   competent — aggregate engagement bars over the battery: average damage,
//               median damage vs random, engaged rate, damage share, and a
//               wins-or-hill-specialist bar against random. Thresholds sit
//               in the empty band between the round-1 inert cluster (avg
//               damage 0-3.2, engaged 0-23%, share 0-0.02) and the weakest
//               real bot (hunter: 119.7, 91%, 0.33); see the diagnostics doc.
//
// Battery: 30 games vs random + 30 vs house-starter, ladder-style seeds
// (500000 + (n+1)*7919, mirroring playSet's derivation), families cycling
// nature/city/bridge, candidate side alternating. Games run serially through
// the MatchRunner. Wall-clock timeouts are NOT gated here: timeout counts
// are load-sensitive (a parallel battery run inflated one bot's timeouts
// from 0 to 41 with identical play), so the timeout bar stays on the
// 3-game Tier-0 legality smoke only. Battery timeouts are reported in
// metrics for information.
//
// This module is pure computation plus runner orchestration: it never
// touches the filesystem or the ladder db. sweepDrafts runs inside the
// match worker (a pathological draft() must not block the HTTP thread);
// runFloor drives the battery from the main thread / audit tool.

import { KINDS, DRAFT_BUDGET, SQUAD_MIN, SQUAD_MAX, publicRules } from "../sim/rules.mjs";
import { MAP_FAMILIES } from "../sim/maps.mjs";
import { loadController } from "../sim/arena-sim.mjs";

export const DRAFT_SWEEP_SEEDS = [1, 1000, 20261225, 500000, 5007919, 5015838, 5023757, 5031676, 5039595];
export const BATTERY_GAMES_PER_OPPONENT = 30;
export const BATTERY_OPPONENTS = ["random", "house-starter"];
export const FLOOR_THRESHOLDS = {
  avgDamage: 50,          // mean candidate damage across the battery
  engagedRate: 0.6,       // share of games with damage > 25 or capture > 25
  damageShare: 0.15,      // mean of own/(own+opp) per game (0/0 counts as 0)
  winDrawVsRandom: 3,     // wins+draws vs random, out of 30
  hillAvgCaptureVsRandom: 200, // hill-specialist path (with engagedRate bar)
};
export const ENGAGED_DAMAGE = 25;
export const ENGAGED_CAPTURE = 25;

// Draft legality, mirroring the sim's validateDraft (sim/arena-sim.mjs):
// an array of SQUAD_MIN-SQUAD_MAX known kinds costing at most DRAFT_BUDGET.
// Object.hasOwn (not truthiness) so "__proto__" is an unknown kind, not a hit.
export function validateDraftShape(draft) {
  if (!Array.isArray(draft)) return { ok: false, reason: "draft is not an array" };
  for (const k of draft) {
    if (!Object.hasOwn(KINDS, k)) return { ok: false, reason: `unknown vehicle kind ${safeStr(k)}` };
  }
  if (draft.length < SQUAD_MIN || draft.length > SQUAD_MAX) {
    return { ok: false, reason: `squad must be ${SQUAD_MIN}-${SQUAD_MAX} vehicles (got ${draft.length})` };
  }
  const cost = draft.reduce((s, k) => s + KINDS[k].cost, 0);
  if (cost > DRAFT_BUDGET) return { ok: false, reason: `draft costs ${cost}, budget is ${DRAFT_BUDGET}`, cost };
  return { ok: true, cost };
}

function safeStr(v) {
  try { return JSON.stringify(v) ?? String(v); } catch { return "[unprintable]"; }
}
function safeDraft(draft) {
  if (!Array.isArray(draft)) return null;
  return draft.map((k) => { try { return String(k); } catch { return "[unprintable]"; } });
}

// Call draft() exactly as the sim does (fresh load per seed, side 0,
// h = {rules, side, seed, family}) across the sweep grid. A controller
// without draft() is legal — the sim's default draft applies. A draft()
// that throws, or a load that throws, fails that cell.
export function sweepDrafts(source) {
  const results = [];
  for (const seed of DRAFT_SWEEP_SEEDS) {
    for (const family of MAP_FAMILIES) {
      try {
        const ctrl = loadController(source, { seed, side: 0 });
        if (typeof ctrl.draft !== "function") {
          results.push({ seed, family, ok: true, note: "no draft(); sim default applies" });
          continue;
        }
        const got = ctrl.draft({ rules: publicRules(), side: 0, seed, family });
        const v = validateDraftShape(got);
        const cell = { seed, family, ok: v.ok, draft: safeDraft(got) };
        if (v.cost !== undefined) cell.cost = v.cost;
        if (!v.ok) cell.reason = v.reason;
        results.push(cell);
      } catch (e) {
        results.push({ seed, family, ok: false, error: String(e?.message || e) });
      }
    }
  }
  return results;
}

export function batterySeed(n) { return 500000 + (n + 1) * 7919; }

export function batteryPlan() {
  const plan = [];
  for (const opponent of BATTERY_OPPONENTS) {
    for (let n = 0; n < BATTERY_GAMES_PER_OPPONENT; n++) {
      plan.push({ opponent, seed: batterySeed(n), family: MAP_FAMILIES[n % MAP_FAMILIES.length], candidateSide: n % 2 });
    }
  }
  return plan;
}

// Reduce one runMatch result to the candidate's battery record. Draft
// validity comes from the replay header's draftInfo: "controller" (the
// controller's own legal draft) and "default" (no draft() defined) are
// valid; anything else means the sim fell back after an invalid draft.
export function gameRecord(result, candidateSide, opponent) {
  const d = result.diagnostics[candidateSide];
  const od = result.diagnostics[1 - candidateSide];
  let draftInfo = null;
  try { draftInfo = JSON.parse(result.replay.split("\n")[0]).draftInfo?.[candidateSide] ?? null; } catch { /* header unreadable: treated invalid below */ }
  return {
    opponent, seed: result.seed, family: result.family, candidateSide,
    result: result.winner === candidateSide ? "W" : result.winner === -1 ? "D" : "L",
    reason: result.reason, ticks: result.ticks,
    damage: d.damage, oppDamage: od.damage, capture: result.capture[candidateSide],
    moveTicks: d.moveTicks, shots: d.shots, hits: d.hits,
    exceptions: d.exceptions, timeouts: d.timeouts,
    draftValid: draftInfo === "controller" || draftInfo === "default",
    draftInfo,
  };
}

function errorRecord(job, e) {
  // A battery job that rejects (load failure at that seed, worker timeout)
  // is a defect in the candidate, not a missing data point: it counts as a
  // zero-activity loss with an invalid draft.
  return {
    opponent: job.opponent, seed: job.seed, family: job.family, candidateSide: job.candidateSide,
    result: "L", reason: "error", ticks: 0, damage: 0, oppDamage: 0, capture: 0,
    moveTicks: 0, shots: 0, hits: 0, exceptions: 0, timeouts: 0,
    draftValid: false, draftInfo: null, error: String(e?.message || e),
  };
}

const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function computeMetrics(games) {
  const vsRandom = games.filter((g) => g.opponent === "random");
  const vsHouse = games.filter((g) => g.opponent === "house-starter");
  const engaged = (g) => g.damage > ENGAGED_DAMAGE || g.capture > ENGAGED_CAPTURE;
  const tally = (gs) => ({
    wins: gs.filter((g) => g.result === "W").length,
    draws: gs.filter((g) => g.result === "D").length,
    losses: gs.filter((g) => g.result === "L").length,
    winDraw: gs.filter((g) => g.result !== "L").length,
    avgDamage: mean(gs.map((g) => g.damage)),
    medianDamage: median(gs.map((g) => g.damage)),
    avgCapture: mean(gs.map((g) => g.capture)),
  });
  return {
    games: games.length,
    avgDamage: mean(games.map((g) => g.damage)),
    medianDamageVsRandom: median(vsRandom.map((g) => g.damage)),
    engagedGames: games.filter(engaged).length,
    engagedRate: games.length ? games.filter(engaged).length / games.length : 0,
    damageShare: mean(games.map((g) => (g.damage + g.oppDamage > 0 ? g.damage / (g.damage + g.oppDamage) : 0))),
    avgCapture: mean(games.map((g) => g.capture)),
    zeroMoveGames: games.filter((g) => g.moveTicks === 0).length,
    invalidDrafts: games.filter((g) => !g.draftValid).length,
    errorGames: games.filter((g) => g.error).length,
    totalTimeouts: games.reduce((s, g) => s + g.timeouts, 0),
    totalExceptions: games.reduce((s, g) => s + g.exceptions, 0),
    vsRandom: tally(vsRandom),
    vsHouseStarter: tally(vsHouse),
  };
}

const r3 = (x) => Math.round(x * 1000) / 1000;
function roundMetrics(m) {
  return {
    ...m,
    avgDamage: r3(m.avgDamage), medianDamageVsRandom: r3(m.medianDamageVsRandom),
    engagedRate: r3(m.engagedRate), damageShare: r3(m.damageShare), avgCapture: r3(m.avgCapture),
    vsRandom: { ...m.vsRandom, avgDamage: r3(m.vsRandom.avgDamage), medianDamage: r3(m.vsRandom.medianDamage), avgCapture: r3(m.vsRandom.avgCapture) },
    vsHouseStarter: { ...m.vsHouseStarter, avgDamage: r3(m.vsHouseStarter.avgDamage), medianDamage: r3(m.vsHouseStarter.medianDamage), avgCapture: r3(m.vsHouseStarter.avgCapture) },
  };
}

// Tier verdicts from a draft sweep + battery records. Comparisons use
// unrounded metrics; the returned metrics are rounded for storage/display.
export function evaluateFloor(sweep, games) {
  const m = computeMetrics(games);
  const failures = [];
  const T = FLOOR_THRESHOLDS;

  const draftOk = sweep.length > 0 && sweep.every((r) => r.ok);
  for (const r of sweep.filter((r) => !r.ok)) {
    failures.push(r.error
      ? `draft: seed ${r.seed} ${r.family}: ${r.error}`
      : `draft: seed ${r.seed} ${r.family}: ${r.reason}${r.draft ? ` (draft: ${r.draft.join(", ")})` : ""}`);
  }

  const aliveOk = games.length > 0 && m.zeroMoveGames === 0 && m.invalidDrafts === 0;
  if (games.length === 0) failures.push("alive: battery did not run (controller failed to load)");
  if (m.zeroMoveGames > 0) failures.push(`alive: moveTicks 0 in ${m.zeroMoveGames}/${games.length} battery games (squad never moves)`);
  if (m.invalidDrafts > 0) failures.push(`alive: invalid draft fell back to default in ${m.invalidDrafts}/${games.length} battery games`);
  for (const g of games.filter((g) => g.error)) {
    failures.push(`alive: battery game vs ${g.opponent} seed ${g.seed} ${g.family} errored: ${g.error}`);
  }

  let competentOk = true;
  const bar = (ok, msg) => { if (!ok) { competentOk = false; failures.push(`competent: ${msg}`); } };
  bar(m.avgDamage >= T.avgDamage, `avg damage ${r3(m.avgDamage)} < ${T.avgDamage}`);
  bar(m.medianDamageVsRandom > 0, `median damage vs random ${r3(m.medianDamageVsRandom)} is not > 0`);
  bar(m.engagedRate >= T.engagedRate, `engaged rate ${r3(m.engagedRate)} < ${T.engagedRate} (${m.engagedGames}/${games.length} games with damage > ${ENGAGED_DAMAGE} or capture > ${ENGAGED_CAPTURE})`);
  bar(m.damageShare >= T.damageShare, `damage share ${r3(m.damageShare)} < ${T.damageShare}`);
  const hillPath = m.vsRandom.avgCapture >= T.hillAvgCaptureVsRandom && m.engagedRate >= T.engagedRate;
  bar(m.vsRandom.winDraw >= T.winDrawVsRandom || hillPath,
    `vs random: wins+draws ${m.vsRandom.winDraw}/${BATTERY_GAMES_PER_OPPONENT} < ${T.winDrawVsRandom} and hill-specialist path not met (avg capture vs random ${r3(m.vsRandom.avgCapture)} < ${T.hillAvgCaptureVsRandom} or engaged rate < ${T.engagedRate})`);

  const tiers = { draft: draftOk, alive: aliveOk, competent: competentOk };
  return { passed: draftOk && aliveOk && competentOk, tiers, metrics: roundMetrics(m), failures };
}

// Full floor for one candidate source: draft sweep (in the worker), then
// the 60-game battery serially through the runner. The battery runs even
// when the sweep fails (fuller diagnostics for the author); it is skipped
// only when the controller cannot load at all.
export async function runFloor(source, { runner, opponents }) {
  const t0 = performance.now();
  let sweep;
  try {
    sweep = await runner.runDraftSweep(source);
  } catch (e) {
    sweep = [{ seed: null, family: null, ok: false, error: `draft sweep job failed: ${String(e?.message || e)}` }];
  }
  const loadFailed = sweep.length > 0 && sweep.every((r) => r.error);
  const games = [];
  if (!loadFailed) {
    for (const job of batteryPlan()) {
      const oppSource = opponents[job.opponent];
      try {
        const r = await runner.run(job.candidateSide === 0
          ? { ctrlSourceA: source, ctrlSourceB: oppSource, seed: job.seed, family: job.family, recordStates: false }
          : { ctrlSourceA: oppSource, ctrlSourceB: source, seed: job.seed, family: job.family, recordStates: false });
        games.push(gameRecord(r, job.candidateSide, job.opponent));
      } catch (e) {
        games.push(errorRecord(job, e));
      }
    }
  }
  const ev = evaluateFloor(sweep, games);
  return {
    passed: ev.passed, tiers: ev.tiers, metrics: ev.metrics, failures: ev.failures,
    draftSweep: sweep, games, batteryMs: Math.round(performance.now() - t0),
  };
}

// A bot is provisional when the latest floor audit failed it and its active
// version was never floor-passed at upload (round-1 versions predate the
// floor; house bots carry smoke: null). Ratings and history are untouched —
// provisional is a display flag until a floor-passing version replaces it.
export function isProvisional(bot, audit) {
  const a = audit?.[bot.name];
  if (!a || a.passed !== false) return false;
  const active = (bot.versions || []).find((v) => v.label === bot.activeVersion);
  return active?.smoke?.floor?.passed !== true;
}
