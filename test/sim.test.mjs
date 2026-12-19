// Sim correctness tests: determinism, replay verification, rules sanity.
import { runMatch, verifyReplay, loadController } from "../sim/arena-sim.mjs";

const rusher = {
  draft: () => ["mbt", "mbt", "scout", "engineer"],
  tick(obs) {
    const orders = [];
    const hill = { x: obs.hill.x + obs.hill.w / 2, y: obs.hill.y + obs.hill.h / 2 };
    for (const u of obs.me.units) {
      const e = obs.enemies[0];
      if (e) orders.push({ id: u.id, fire: e.id, move: [e.x, e.y] });
      else orders.push({ id: u.id, move: [hill.x, hill.y] });
    }
    return orders;
  },
};
const holder = {
  draft: () => ["mbt", "aa", "support", "scout"],
  tick(obs) {
    const orders = [];
    for (const u of obs.me.units) {
      const e = obs.enemies.find((v) => Math.hypot(v.x - u.x, v.y - u.y) <= obs.rules.kinds[u.kind].range);
      if (e) orders.push({ id: u.id, fire: e.id });
    }
    return orders;
  },
};

let failures = 0;
const check = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"} ${name} ${extra}`); if (!cond) failures++; };

for (const family of ["nature", "city", "bridge"]) {
  const r1 = runMatch(rusher, holder, { seed: 42, family });
  const r2 = runMatch(rusher, holder, { seed: 42, family });
  check(`${family}: match completes`, r1.ticks > 0 && r1.reason !== null, `winner=${r1.winner} reason=${r1.reason} ticks=${r1.ticks}`);
  check(`${family}: deterministic (same seed, same replay)`, r1.replay === r2.replay);
  const v = verifyReplay(r1.replay);
  check(`${family}: replay verifies`, v.ok, v.ok ? `${v.checked} ticks` : v.error);
  check(`${family}: no controller exceptions`, r1.diagnostics.every((d) => d.exceptions === 0));
  console.log(`  diag: ${JSON.stringify(r1.diagnostics)}`);
}

// Tampered replay must fail verification.
const r = runMatch(rusher, holder, { seed: 7, family: "nature" });
const tampered = r.replay.replace('"n":10', '"n":10,"orders":[[],[]],"x":1').replace(/"hash":"[0-9a-f]{64}"/, '"hash":"' + "0".repeat(64) + '"');
check("tampered replay rejected", !verifyReplay(tampered).ok);

// VM-loaded controller works and cannot see the host.
const src = `const controller = { draft: () => ["mbt","scout","drone"], tick(obs) { return obs.me.units.map(u => ({ id: u.id, move: [20, 14] })); } };`;
const loaded = loadController(src, { seed: 3, side: 0 });
const rm = runMatch(loaded, holder, { seed: 3, family: "city" });
check("vm controller plays a match", rm.ticks > 0, `ticks=${rm.ticks}`);
check("vm match replay verifies", verifyReplay(rm.replay).ok);

console.log(failures === 0 ? "\nCORE TESTS PASS" : `\n${failures} FAILURES`);

