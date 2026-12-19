#!/usr/bin/env node
// Ask the Thor's Coder LLM (:8001) to write one controller from a spec.
// Usage: node gen-bot.mjs <spec-file> <out-file>
// The spec file contains the full prompt (API doc + bot spec).
import { readFileSync, writeFileSync } from "node:fs";

const [specFile, outFile] = process.argv.slice(2);
const prompt = readFileSync(specFile, "utf8");
const res = await fetch("http://127.0.0.1:8001/v1/chat/completions", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    model: "Qwen3-Coder-30B-A3B-Instruct",
    messages: [
      { role: "system", content: "You are an expert JavaScript game-AI programmer. You write complete, correct, self-contained controller files. Output ONLY the JavaScript file content — no markdown fences, no explanation." },
      { role: "user", content: prompt },
    ],
    temperature: 0.4,
    max_tokens: 6000,
  }),
});
if (!res.ok) { console.error("coder llm http", res.status, await res.text()); process.exit(1); }
const data = await res.json();
let text = data.choices?.[0]?.message?.content ?? "";
text = text.replace(/^```(?:js|javascript)?\s*/i, "").replace(/```\s*$/, "").trim();
if (!text.includes("controller")) { console.error("output does not look like a controller:\n", text.slice(0, 500)); process.exit(1); }
writeFileSync(outFile, text + "\n");
console.log(`wrote ${outFile} (${text.length} chars)`);
