// Thor Arena match runner — a FIFO job queue feeding one worker thread.
// Job types: "match" (runMatch), "draftSweep" (competence-floor draft
// legality), "verify" (verifyReplay). All share the one serial queue, so
// ordering and failure semantics below apply uniformly.
//
// Why one worker: ladder ratings are order-sensitive. The synchronous
// server applied games strictly in play order, and this runner preserves
// that exactly — jobs execute serially in submission order, and the caller
// (server.mjs) applies ratings/db updates on the main thread in the same
// order the jobs were submitted. Scaling to N workers later is possible,
// but only behind an ordered-apply barrier (results buffered and applied
// in submission order); without it, completion order would race and rating
// history would stop being reproducible. N=1 keeps the semantics identical
// to the synchronous server while still freeing the HTTP thread.
//
// Failure policy (deliberate choices, mirrored in server.mjs):
// - A job that errors inside the worker (e.g. a controller that fails to
//   load) rejects with that error. The worker stays alive.
// - A job that exceeds timeoutMs, or a worker that crashes/exits mid-job,
//   rejects the in-flight job, the worker is terminated, and a fresh
//   worker is spawned lazily for the next job. Queued jobs are unaffected.
// - Nothing is persisted by the runner: a rejected job means the caller
//   never applies the game, so db.json is never half-updated by a failure.
//   The caller surfaces the rejection as HTTP 500 (or a failed smoke test),
//   exactly where the synchronous code would have thrown.

import { Worker } from "node:worker_threads";

const DEFAULT_TIMEOUT_MS = 120_000; // generous: legit matches run in <1s; see below

export class MatchRunner {
  #worker = null;
  #workerOnline = false; // current worker finished starting up
  #generation = 0; // increments per spawn; stale worker events are ignored
  #queue = []; // pending jobs, FIFO
  #current = null; // in-flight job or null
  #nextId = 1;
  #closed = false;
  #timeoutMs;
  #workerUrl;
  stats = { submitted: 0, completed: 0, failed: 0, timeouts: 0, respawns: 0 };

  constructor({ timeoutMs = DEFAULT_TIMEOUT_MS, workerUrl = new URL("./match-worker.mjs", import.meta.url) } = {}) {
    // The timeout is a hang guard, not a match budget: per-call VM timeouts
    // inside loadController already bound controller behaviour (a looping
    // controller forfeits in ~3s), and the sim itself is bounded by
    // MAX_TICKS. 120s leaves two orders of magnitude of headroom over the
    // slowest legitimate match while still recovering a wedged worker.
    this.#timeoutMs = timeoutMs;
    this.#workerUrl = workerUrl;
  }

  // Submit a match job: { ctrlSourceA, ctrlSourceB, seed, family, recordStates }.
  // Resolves with runMatch's result; rejects on load/sim error, timeout, or
  // worker crash. Jobs run serially in submission order.
  run(job) {
    return this.#submit({ type: "match", ...job });
  }

  // Submit a draft-legality sweep for one controller source (competence
  // floor, server/competence-floor.mjs). Resolves with the per-cell results.
  runDraftSweep(ctrlSource) {
    return this.#submit({ type: "draftSweep", ctrlSource });
  }

  // Submit a replay verification. Resolves with verifyReplay's verdict.
  runVerify(replay) {
    return this.#submit({ type: "verify", replay });
  }

  #submit(job) {
    if (this.#closed) return Promise.reject(new Error("match runner is closed"));
    this.stats.submitted++;
    return new Promise((resolve, reject) => {
      this.#queue.push({ ...job, id: this.#nextId++, resolve, reject, timer: null });
      this.#pump();
    });
  }

  get pending() { return this.#queue.length + (this.#current ? 1 : 0); }

  async close() {
    this.#closed = true;
    const err = new Error("match runner closed");
    for (const job of this.#queue.splice(0)) { this.stats.failed++; job.reject(err); }
    if (this.#current) {
      clearTimeout(this.#current.timer);
      this.stats.failed++;
      this.#current.reject(err);
      this.#current = null;
    }
    const w = this.#worker;
    this.#worker = null;
    this.#generation++;
    if (w) await w.terminate();
  }

  #spawn() {
    const gen = ++this.#generation;
    const worker = new Worker(this.#workerUrl);
    this.#worker = worker;
    this.#workerOnline = false;
    worker.once("online", () => {
      if (gen !== this.#generation) return;
      this.#workerOnline = true;
      // The job timeout is a match-execution budget: it starts when the
      // worker is actually able to run, not while it is still spawning.
      if (this.#current && !this.#current.timer) this.#armTimer(this.#current);
    });
    worker.on("message", (msg) => {
      if (gen !== this.#generation) return; // event from a replaced worker
      const job = this.#current;
      if (!job || msg?.id !== job.id) return; // stray/late message
      this.#current = null;
      clearTimeout(job.timer);
      if (msg.ok) {
        this.stats.completed++;
        job.resolve(msg.result);
      } else {
        this.stats.failed++;
        const err = new Error(msg.error?.message || "match worker error");
        if (msg.error?.stack) err.stack = msg.error.stack;
        job.reject(err);
      }
      this.#pump();
    });
    worker.on("error", (e) => this.#onWorkerDown(gen, e));
    worker.on("exit", (code) => {
      if (code !== 0) this.#onWorkerDown(gen, new Error(`match worker exited with code ${code}`));
      else if (gen === this.#generation) { this.#worker = null; this.#workerOnline = false; this.#pump(); }
    });
  }

  #onWorkerDown(gen, cause) {
    if (gen !== this.#generation) return;
    this.#worker = null;
    this.#workerOnline = false;
    this.#generation++; // invalidate the dead worker's remaining events
    const job = this.#current;
    this.#current = null;
    if (job) {
      clearTimeout(job.timer);
      this.stats.failed++;
      console.error(`[match-runner] worker down during job ${job.id}: ${cause.message}; respawning`);
      job.reject(cause);
    } else {
      console.error(`[match-runner] worker down while idle: ${cause.message}; respawning on next job`);
    }
    this.stats.respawns++;
    this.#pump();
  }

  #pump() {
    if (this.#closed || this.#current || this.#queue.length === 0) return;
    if (!this.#worker) this.#spawn();
    const job = this.#queue.shift();
    this.#current = job;
    if (this.#workerOnline) this.#armTimer(job); // else armed on "online"
    const { resolve, reject, timer, ...payload } = job;
    if (payload.type === "match") payload.recordStates = !!payload.recordStates;
    this.#worker.postMessage(payload);
  }

  #armTimer(job) {
    job.timer = setTimeout(() => {
      // Wedged worker (should not happen given VM timeouts, but a hung
      // match must never hang the ladder): kill it, fail this job, respawn.
      this.stats.timeouts++;
      console.error(`[match-runner] job ${job.id} exceeded ${this.#timeoutMs}ms; terminating worker`);
      const w = this.#worker;
      this.#worker = null;
      this.#workerOnline = false;
      this.#generation++;
      this.#current = null;
      this.stats.failed++;
      this.stats.respawns++;
      const detail = job.type === "match" ? ` (seed ${job.seed}, family ${job.family})` : "";
      job.reject(new Error(`${job.type} job timed out after ${this.#timeoutMs}ms${detail}`));
      if (w) w.terminate().catch(() => {});
      this.#pump();
    }, this.#timeoutMs);
  }
}
