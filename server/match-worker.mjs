// Thor Arena match worker — runs one job at a time off the main thread.
//
// Protocol (structured-clone messages via parentPort):
//   in : { id, type: "match", ctrlSourceA, ctrlSourceB, seed, family, recordStates }
//        { id, type: "draftSweep", ctrlSource }
//        { id, type: "verify", replay }
//   out: { id, ok: true,  result }   match: runMatch's return value verbatim;
//                                    draftSweep: per-cell sweep results;
//                                    verify: verifyReplay's verdict
//        { id, ok: false, error: { message, stack } }
//
// Controllers arrive as source strings and are loaded here with the same
// loadController the synchronous server used (side 0 for A, side 1 for B), so
// the VM sandbox and its per-call timeouts are unchanged — they simply run
// on this thread instead of the HTTP thread. runMatch is deterministic in
// (sources, seed, family, recordStates), so worker results are identical to
// inline results for the same inputs (pinned by test/worker-runner.test.mjs).
//
// Draft sweeps and replay verification run here for the same reason matches
// do: a pathological draft() (VM-capped at 250ms per call, 27 calls) or a
// 6000-tick re-simulation must never block the HTTP thread.
//
// This thread never touches the filesystem or the ladder db: it computes a
// job and posts the result back. All persistence and rating updates stay
// on the main thread (single writer for db.json).

import { parentPort } from "node:worker_threads";
import { runMatch, loadController, verifyReplay } from "../sim/arena-sim.mjs";
import { sweepDrafts } from "./competence-floor.mjs";

if (!parentPort) throw new Error("match-worker.mjs must run as a worker thread");

parentPort.on("message", (job) => {
  const { id, type } = job ?? {};
  try {
    let result;
    if (type === "verify") {
      result = verifyReplay(job.replay);
    } else if (type === "draftSweep") {
      result = sweepDrafts(job.ctrlSource);
    } else {
      // "match" (also the default for typeless jobs).
      const { ctrlSourceA, ctrlSourceB, seed, family, recordStates } = job;
      const ctrlA = loadController(ctrlSourceA, { seed, side: 0 });
      const ctrlB = loadController(ctrlSourceB, { seed, side: 1 });
      result = runMatch(ctrlA, ctrlB, { seed, family, recordStates: !!recordStates });
    }
    parentPort.postMessage({ id, ok: true, result });
  } catch (e) {
    // Load failures (syntax error, missing tick, oversize source), malformed
    // replays, and any unexpected sim error land here. The job fails
    // cleanly; the worker stays alive for the next job.
    parentPort.postMessage({
      id,
      ok: false,
      error: { message: String(e?.message || e), stack: e?.stack ? String(e.stack) : undefined },
    });
  }
});
