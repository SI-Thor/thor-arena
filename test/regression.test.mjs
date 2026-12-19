
// Regression tests for the 2026-12-19 hang: a controller whose draft loop
// spun forever (random house bot, budget < cheapest kind) froze a ladder
// match. The sim now enforces VM timeouts per call and forfeits repeat
// faulters; these tests pin both behaviours.
import { runMatch, verifyReplay, loadController } from "../sim/arena-sim.mjs";
import { readFileSync } from "node:fs";

let failures = 0;
const check = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"} ${name} ${extra}`); if (!cond) failures++; };

const holder = loadController(readFileSync(new URL("../sdk/house/holder.js", import.meta.url), "utf8"), { seed: 1, side: 1 });

// 1. Infinite tick loop → forfeit, fast, replay still verifies.
const looper = loadController("const controller = { tick(obs) { while (true) {} } };", { seed: 1, side: 0 });
const t0 = Date.now();
const lr = runMatch(looper, holder, { seed: 1, family: "nature" });
check("looping tick forfeits fast", lr.reason === "forfeit" && lr.winner === 1 && Date.now() - t0 < 30000,
  `reason=${lr.reason} ticks=${lr.ticks} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
check("forfeit replay verifies", verifyReplay(lr.replay).ok);

// 2. Infinite draft loop → default draft, match still plays.
const draftLooper = loadController("const controller = { draft() { while (true) {} }, tick(obs) { return obs.me.units.map(u => ({ id: u.id, move: [20, 14] })); } };", { seed: 2, side: 0 });
const dr = runMatch(draftLooper, holder, { seed: 2, family: "city" });
check("looping draft falls back and plays", dr.ticks > 0 && dr.drafts[0].length >= 3, `ticks=${dr.ticks} draft=${dr.drafts[0]}`);

// 3. Random house bot draft terminates across seeds (the original hang).
let draftsOk = true;
for (let s = 1; s <= 200 && draftsOk; s++) {
  const rc = loadController(readFileSync(new URL("../sdk/house/random.js", import.meta.url), "utf8"), { seed: s * 7919, side: 0 });
  const d = rc.draft({ rules: {}, side: 0, seed: s, family: "city" });
  if (!Array.isArray(d) || d.length < 3) draftsOk = false;
}
check("random draft terminates (200 seeds)", draftsOk);

// 4. The exact match that hung the ladder now completes.
const ra = loadController(readFileSync(new URL("../sdk/house/random.js", import.meta.url), "utf8"), { seed: 563353, side: 0 });
const rb = loadController(readFileSync(new URL("../sdk/starter/controller.js", import.meta.url), "utf8"), { seed: 563353, side: 1 });
const t1 = Date.now();
const rr = runMatch(ra, rb, { seed: 563353, family: "city" });
check("hung match (random vs starter, city 563353) completes", rr.ticks > 0 && Date.now() - t1 < 60000,
  `winner=${rr.winner} ${rr.reason} ticks=${rr.ticks} ${((Date.now() - t1) / 1000).toFixed(1)}s`);
check("hung match replay verifies", verifyReplay(rr.replay).ok);

console.log(failures === 0 ? "\nREGRESSION TESTS PASS" : `\n${failures} REGRESSION FAILURES`);
process.exit(failures === 0 ? 0 : 1);
