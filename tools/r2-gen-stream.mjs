// Streaming variant of r2-gen.mjs: same CLI (specFile outFile), same system
// prompt, same clean() fence-strip and controller check. SSE streaming keeps
// the connection alive during long generations under GPU contention (the
// non-streaming fetch was timing out: "fetch failed" after ~5 min).
import { readFileSync, writeFileSync } from 'node:fs';

const [specFile, outFile] = process.argv.slice(2);
if (!specFile || !outFile) { console.error('usage: r2-gen-stream.mjs <spec> <out>'); process.exit(2); }
const prompt = readFileSync(specFile, 'utf8');
const clean = (t) => t.replace(/^```(?:js|javascript)?\s*/i, '').replace(/```\s*$/, '').trim();

async function gen() {
  const t0 = Date.now();
  const res = await fetch('http://127.0.0.1:8001/v1/chat/completions', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'Qwen3-Coder-30B-A3B-Instruct', temperature: 0.4, max_tokens: 7000, stream: true,
      messages: [
        { role: 'system', content: 'You are an expert JavaScript game-AI programmer. Output ONLY the JavaScript file content — no markdown fences, no explanation.' },
        { role: 'user', content: prompt },
      ],
    }),
  });
  if (!res.ok) throw new Error('coder http ' + res.status + ' ' + (await res.text()).slice(0, 200));
  let text = '', buf = '', finish = null;
  const dec = new TextDecoder();
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const j = JSON.parse(data);
        text += j.choices?.[0]?.delta?.content || '';
        if (j.choices?.[0]?.finish_reason) finish = j.choices[0].finish_reason;
      } catch {}
    }
  }
  console.log(`gen ok in ${Math.round((Date.now() - t0) / 1000)}s, finish=${finish}, chars=${text.length}`);
  return text;
}

let out = null;
for (let attempt = 1; attempt <= 4; attempt++) {
  try { out = await gen(); break; }
  catch (e) {
    console.error(`attempt ${attempt} failed: ${e.message}`);
    if (attempt === 4) process.exit(1);
    const wait = attempt * 30000;
    console.log(`backoff ${wait / 1000}s (endpoint may be shared/busy)`);
    await new Promise(r => setTimeout(r, wait));
  }
}
const code = clean(out);
if (!code.includes('controller')) { writeFileSync(outFile + '.raw.txt', out); console.error('output unusable (no controller)'); process.exit(1); }
writeFileSync(outFile, code + '\n');
console.log(`wrote ${outFile} (${code.length} chars)`);
