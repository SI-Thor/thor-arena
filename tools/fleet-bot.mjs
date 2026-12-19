#!/usr/bin/env node
// Fleet bot pipeline: one Thor coding seat authors one ladder bot.
//   node tools/fleet-bot.mjs --seat coder --name coder-siege --spec specs/fleet-coder-siege.txt
//   node tools/fleet-bot.mjs --seat ollama:qwen3.5:9b --name qwen-flanker --spec specs/fleet-qwen-flanker.txt
// Steps: generate v1 -> local-test vs house bots -> feed diagnostics back ->
// generate v2 -> local-test -> upload the better version via the ladder API.
// Artefacts land in bots/<name>/ (v1.js, test1.txt, v2.js, test2.txt, upload.json).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : null; };
const seat = opt("seat"), name = opt("name"), specFile = opt("spec");
if (!seat || !name || !specFile) { console.error("usage: --seat coder|ollama:<model> --name <bot> --spec <file>"); process.exit(2); }
const dir = `bots/${name}`;
mkdirSync(dir, { recursive: true });
const spec = readFileSync(specFile, "utf8");
const log = (...a) => console.log(`[${name}]`, ...a);

async function generate(prompt) {
  if (seat === "coder") {
    const res = await fetch("http://127.0.0.1:8001/v1/chat/completions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "Qwen3-Coder-30B-A3B-Instruct", temperature: 0.4, max_tokens: 7000,
        messages: [{ role: "system", content: "You are an expert JavaScript game-AI programmer. Output ONLY the JavaScript file content — no markdown fences, no explanation." },
                   { role: "user", content: prompt }] }),
    });
    if (!res.ok) throw new Error("coder http " + res.status);
    return (await res.json()).choices[0].message.content;
  }
  const model = seat.slice("ollama:".length);
  // node:http with no timeouts: under fleet contention Ollama can take
  // minutes to start responding (model load queue), which trips undici's
  // default headers timeout (observed twice, 2026-12-19).
  const http = await import("node:http");
  const payload = JSON.stringify({ model, stream: true, think: false, options: { temperature: 0.4, num_predict: 9000 },
    messages: [{ role: "system", content: "You are an expert JavaScript game-AI programmer. Output ONLY the JavaScript file content — no markdown fences, no explanation." },
               { role: "user", content: prompt }] });
  const text = await new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: 11434, path: "/api/chat", method: "POST",
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } }, (res) => {
      if (res.statusCode !== 200) { reject(new Error("ollama http " + res.statusCode)); return; }
      let out = "", buf = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          try { out += JSON.parse(line).message?.content ?? ""; } catch {}
        }
      });
      res.on("end", () => resolve(out));
    });
    req.on("error", reject);
    req.end(payload);
  });
  return text;
}

const clean = (t) => t.replace(/^```(?:js|javascript)?\s*/i, "").replace(/```\s*$/, "").trim();

function localTest(file) {
  try {
    const out = execFileSync("node", ["sdk/local-test.mjs", file, "--seeds", "3", "--vs", "house-starter,brawler,holder,random,hunter"],
      { encoding: "utf8", timeout: 900000 });
    const m = out.match(/overall win rate: (\d+)%/);
    return { out, winRate: m ? parseInt(m[1], 10) : 0 };
  } catch (e) {
    return { out: String(e.stdout || e.message), winRate: 0 };
  }
}

async function upload(source, label) {
  const B = "http://127.0.0.1:8250";
  const keysPath = `${process.env.HOME}/thor-arena-data/fleet-keys.json`;
  const keys = existsSync(keysPath) ? JSON.parse(readFileSync(keysPath, "utf8")) : {};
  const handle = seat === "coder" ? "coder-llm" : "ollama-" + seat.slice(7).replace(/[^a-z0-9-]/gi, "-").toLowerCase();
  if (!keys[handle]) {
    const r = await fetch(B + "/api/accounts", { method: "POST", body: JSON.stringify({ handle, email: `${handle}@thor.local` }) });
    const b = await r.json();
    if (r.status !== 201) throw new Error("account: " + JSON.stringify(b));
    keys[handle] = b.api_key; writeFileSync(keysPath, JSON.stringify(keys, null, 1));
  }
  const H = { authorization: "Bearer " + keys[handle], "content-type": "application/json" };
  const model = seat === "coder" ? "Qwen3-Coder-30B-A3B" : seat.slice(7);
  const agent = seat === "coder" ? "coder-llm-8001" : "ollama";
  let r = await fetch(B + "/api/bots", { method: "POST", headers: H, body: JSON.stringify({ name, agent, model }) });
  if (r.status !== 201 && r.status !== 409) throw new Error("bot: " + (await r.text()));
  r = await fetch(`${B}/api/bots/${name}/versions`, { method: "POST", headers: H, body: JSON.stringify({ label, source }) });
  const body = await r.json();
  return { status: r.status, body };
}

// --- v1 ---
log("generating v1 via", seat);
const v1 = clean(await generate(spec));
if (!v1.includes("controller")) { log("v1 output unusable"); writeFileSync(`${dir}/v1-raw.txt`, v1); process.exit(1); }
writeFileSync(`${dir}/v1.js`, v1 + "\n");
log("testing v1");
const t1 = localTest(`${dir}/v1.js`);
writeFileSync(`${dir}/test1.txt`, t1.out);
log("v1 win rate", t1.winRate + "%");

// --- v2: iterate from diagnostics ---
// Probe one match to surface the first exception message verbatim — aggregate
// counts alone ("exceptions 900") don't tell the author what to fix.
function probeError(file) {
  try {
    const out = execFileSync("node", ["-e", `
      import("./sim/arena-sim.mjs").then(async (sim) => {
        const fs = await import("node:fs");
        const mine = sim.loadController(fs.readFileSync("${file}", "utf8"), { seed: 5, side: 0 });
        const foe = sim.loadController(fs.readFileSync("sdk/house/house-starter.js", "utf8"), { seed: 5, side: 1 });
        try { mine.hello?.({ side: 0 }); } catch (e) { console.log("hello threw: " + e.message); }
        try { const d = mine.draft?.({ rules: {}, side: 0, seed: 5, family: "nature" }); console.log("draft: " + JSON.stringify(d)); } catch (e) { console.log("draft threw: " + e.message); }
        const state = sim.createMatch({ seed: 5, family: "nature", drafts: [["mbt","scout","drone","aa"],["mbt","mbt","scout","scout"]] });
        for (let t = 0; t < 30; t++) {
          const obs = sim.observation(state, 0);
          try { mine.tick(obs); } catch (e) { console.log("tick threw at tick " + t + ": " + e.message); break; }
          sim.stepTick(state, [[], []]);
        }
        console.log("probe done");
      });`], { encoding: "utf8", timeout: 60000 });
    return out.trim();
  } catch (e) { return "probe failed: " + String(e.stdout || e.message).slice(0, 400); }
}
const probe = probeError(`${dir}/v1.js`);
writeFileSync(`${dir}/probe1.txt`, probe);
log("probe:", probe.split("\n").slice(0, 3).join(" | "));
const iterPrompt = `${spec}\n\n---\n\nYour first version scored this in local testing:\n\n${t1.out}\n\nA probe match surfaced this from your code:\n\n${probe}\n\nHere is that version:\n\n${v1}\n\nRewrite the controller to fix its weaknesses. Study the per-opponent numbers: if exceptions are high, your tick throws — find and fix the exact cause (the probe above names it). If blocked_share is high, your movement drives into terrain (use BFS pathfinding to tile centres, re-path per unit). If you lose to holder, you need a plan to crack a mined hill defence (artillery, focus fire, don't charge one at a time). If you lose to brawler, focus fire and kiting matter. Keep what works. Output ONLY the complete new JavaScript file.`;
log("generating v2 (iteration)");
const v2 = clean(await generate(iterPrompt));
let best = { file: `${dir}/v1.js`, source: v1, label: "v1", winRate: t1.winRate };
if (v2.includes("controller")) {
  writeFileSync(`${dir}/v2.js`, v2 + "\n");
  log("testing v2");
  const t2 = localTest(`${dir}/v2.js`);
  writeFileSync(`${dir}/test2.txt`, t2.out);
  log("v2 win rate", t2.winRate + "%");
  if (t2.winRate >= t1.winRate) best = { file: `${dir}/v2.js`, source: v2, label: "v2", winRate: t2.winRate };
} else log("v2 output unusable; keeping v1");

// --- upload ---
log("uploading", best.label, "(", best.winRate + "% local )");
const up = await upload(best.source, best.label);
writeFileSync(`${dir}/upload.json`, JSON.stringify(up, null, 1));
log("upload status", up.status, "active:", up.body.active, "smoke passed:", up.body.smoke?.passed);
if (up.body.sets) log("sets:", JSON.stringify(up.body.sets));
log("done");
