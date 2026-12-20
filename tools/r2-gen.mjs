#!/usr/bin/env node
// R2 Coder-seat generation: node r2-gen.mjs <specFile> <outFile>
// Runs ON Thor (coder endpoint 127.0.0.1:8001). Serial, backoff on busy.
import { readFileSync, writeFileSync } from "node:fs";
const [specFile, outFile] = process.argv.slice(2);
if (!specFile || !outFile) { console.error("usage: r2-gen.mjs <spec> <out>"); process.exit(2); }
const prompt = readFileSync(specFile, "utf8");
const clean = (t) => t.replace(/^```(?:js|javascript)?\s*/i, "").replace(/```\s*$/, "").trim();
async function gen() {
  const t0 = Date.now();
  const res = await fetch("http://127.0.0.1:8001/v1/chat/completions", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "Qwen3-Coder-30B-A3B-Instruct", temperature: 0.4, max_tokens: 7000,
      messages: [{ role: "system", content: "You are an expert JavaScript game-AI programmer. Output ONLY the JavaScript file content — no markdown fences, no explanation." },
                 { role: "user", content: prompt }] }),
  });
  if (!res.ok) throw new Error("coder http " + res.status + " " + (await res.text()).slice(0, 200));
  const j = await res.json();
  console.log(`gen ok in ${Math.round((Date.now()-t0)/1000)}s, finish=${j.choices[0].finish_reason}, tokens=${JSON.stringify(j.usage||{})}`);
  return j.choices[0].message.content;
}
let out = null;
for (let attempt = 1; attempt <= 4; attempt++) {
  try { out = await gen(); break; }
  catch (e) {
    console.error(`attempt ${attempt} failed: ${e.message}`);
    if (attempt === 4) process.exit(1);
    const wait = attempt * 30000;
    console.log(`backoff ${wait/1000}s (endpoint may be shared/busy)`);
    await new Promise(r => setTimeout(r, wait));
  }
}
const code = clean(out);
if (!code.includes("controller")) { writeFileSync(outFile + ".raw.txt", out); console.error("output unusable (no controller)"); process.exit(1); }
writeFileSync(outFile, code + "\n");
console.log(`wrote ${outFile} (${code.length} chars)`);
