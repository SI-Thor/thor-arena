#!/usr/bin/env node
// R2 Ollama-seat generation: node r2-gen-ollama.mjs <specFile> <outFile> [model]
// Runs ON Thor (Ollama 127.0.0.1:11434). node:http no-timeout pattern (fleet-bot.mjs):
// under fleet contention Ollama can take minutes to first byte. Serial, backoff.
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
const [specFile, outFile, modelArg] = process.argv.slice(2);
if (!specFile || !outFile) { console.error("usage: r2-gen-ollama.mjs <spec> <out> [model]"); process.exit(2); }
const model = modelArg || "qwen3.5:9b";
const prompt = readFileSync(specFile, "utf8");
const clean = (t) => t.replace(/^```(?:js|javascript)?\s*/i, "").replace(/```\s*$/, "").trim();

function genOnce() {
  const t0 = Date.now();
  let firstByte = null;
  const payload = JSON.stringify({ model, stream: true, think: false, options: { temperature: 0.4, num_predict: 9000, num_ctx: 16384 },
    messages: [{ role: "system", content: "You are an expert JavaScript game-AI programmer. Output ONLY the JavaScript file content — no markdown fences, no explanation." },
               { role: "user", content: prompt }] });
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: 11434, path: "/api/chat", method: "POST",
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } }, (res) => {
      if (res.statusCode !== 200) { reject(new Error("ollama http " + res.statusCode)); return; }
      let out = "", buf = "", evalCount = 0;
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        if (firstByte === null) { firstByte = Date.now(); console.log(`first byte after ${Math.round((firstByte - t0) / 1000)}s (queue/load wait)`); }
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          try { const j = JSON.parse(line); out += j.message?.content ?? ""; if (j.eval_count) evalCount = j.eval_count; } catch {}
        }
      });
      res.on("end", () => { console.log(`gen ok in ${Math.round((Date.now() - t0) / 1000)}s total, eval_count=${evalCount}`); resolve(out); });
    });
    req.on("error", reject);
    req.end(payload);
  });
}

let out = null;
for (let attempt = 1; attempt <= 4; attempt++) {
  try { out = await genOnce(); break; }
  catch (e) {
    console.error(`attempt ${attempt} failed: ${e.message}`);
    if (attempt === 4) process.exit(1);
    const wait = attempt * 45000;
    console.log(`backoff ${wait / 1000}s (Ollama queue shared with Neon Brass lanes)`);
    await new Promise((r) => setTimeout(r, wait));
  }
}
writeFileSync(outFile + ".raw.txt", out);
const code = clean(out);
if (!code.includes("controller")) { console.error("output unusable (no controller); raw kept"); process.exit(1); }
writeFileSync(outFile, code + "\n");
console.log(`wrote ${outFile} (${code.length} chars), raw at ${outFile}.raw.txt`);
