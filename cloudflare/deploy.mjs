// Thor Plane Worker deploy — DRY-RUN BY DEFAULT.
//
//   node deploy.mjs                     # print the exact upload metadata, call nothing
//   node deploy.mjs --live              # multipart PUT with COMPLETE bindings
//   node deploy.mjs --live --with-secret  # include secret texts (from env; required live — see below)
//   node deploy.mjs --live --no-subdomain # skip enabling the workers.dev subdomain
//
// Traps obeyed (PLANE-CONTRACT.md / AGENTS.md lessons):
//   * Uploads without full bindings in metadata wipe non-secret bindings —
//     this always sends both D1s + R2 + KV + both secret_texts + ENVIRONMENT.
//   * The module part Content-Type is application/javascript+module and
//     nothing else (application/javascript / -module fail 10021/10162).
//     Multipart shape copied from the proven gitpp spec
//     (~/workspace/cloudflare-next-git-rd/submission/deploy/spec.json) and
//     cf_oauth.py's multipart_put: a JSON "metadata" part + module parts.
//   * Live-verified 2026-12-20: the scripts PUT rejects secret_text declared
//     by name only (error 10021), so every --live deploy sends both secret
//     texts from env (INGEST_SECRET + INGEST_SECRET_NEON_BRASS, per-tenant
//     since slice 1b). Idempotent; rotation = new env values. Never printed.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveToken, cfRequest, cfErrorSummary, verifyTokenAndAccount, readWranglerConfig, PLACEHOLDER } from "./cf-lib.mjs";

const cfDir = path.dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));
const LIVE = args.has("--live");
const WITH_SECRET = args.has("--with-secret");
const NO_SUBDOMAIN = args.has("--no-subdomain");

function buildMetadata(cfg, { includeSecretText }) {
  const secretBinding = (name, envVar) => {
    const b = { type: "secret_text", name };
    if (includeSecretText) b.text = process.env[envVar];
    return b;
  };
  return {
    main_module: "index.js",
    compatibility_date: cfg.compatibilityDate,
    bindings: [
      { type: "d1", name: "ARENA_DB", id: cfg.databaseId },
      { type: "d1", name: "NEON_DB", id: cfg.neonDatabaseId },
      { type: "r2_bucket", name: "REPLAYS", bucket_name: cfg.bucketName },
      { type: "kv_namespace", name: "THOR_PLANE_KV", namespace_id: cfg.kvId },
      secretBinding("INGEST_SECRET", "INGEST_SECRET"),
      secretBinding("INGEST_SECRET_NEON_BRASS", "INGEST_SECRET_NEON_BRASS"),
      { type: "plain_text", name: "ENVIRONMENT", text: cfg.environment },
    ],
  };
}

// Manual multipart body, byte-for-byte the cf_oauth.py multipart_put shape:
// metadata part (application/json) + one part per module file.
function buildMultipart(metadata, files) {
  const boundary = "----thorplane" + Math.random().toString(16).slice(2) + Date.now().toString(16);
  const chunks = [];
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\nContent-Type: application/json\r\n\r\n` +
        JSON.stringify(metadata) +
        "\r\n"
    )
  );
  for (const [name, { filename, content, contentType }] of Object.entries(files)) {
    chunks.push(
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`)
    );
    chunks.push(content);
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

function printDryRun(cfg, metadata, workerBytes) {
  const placeholders = [];
  if (cfg.databaseId === PLACEHOLDER) placeholders.push("ARENA_DB database_id");
  if (cfg.neonDatabaseId === PLACEHOLDER) placeholders.push("NEON_DB database_id");
  if (cfg.kvId === PLACEHOLDER) placeholders.push("THOR_PLANE_KV id");
  console.log(`Thor Plane deploy — DRY RUN (no Cloudflare calls made)

Upload that --live would perform:
  PUT https://api.cloudflare.com/client/v4/accounts/{account_id}/workers/scripts/${cfg.name}
  Content-Type: multipart/form-data; boundary=...
  Parts:
    metadata   application/json                    (below)
    index.js   application/javascript+module       (${workerBytes} bytes, src/index.js)

Metadata JSON (secret_text by name only — no secret values):
${JSON.stringify(metadata, null, 2)}
${placeholders.length ? `\nWARNING: wrangler.toml still has placeholders (${placeholders.join(", ")}).\nRun provision first:  INGEST_SECRET=... INGEST_SECRET_NEON_BRASS=... node provision.mjs --live --write-config\n` : ""}
After a successful PUT, --live also enables the workers.dev subdomain
(POST /accounts/{account_id}/workers/scripts/${cfg.name}/subdomain {"enabled":true})
unless --no-subdomain is given, then prints the public URL.

Every --live deploy sends both secret texts from env (the scripts PUT
rejects name-only secret_text, error 10021 — live-verified 2026-12-20):
  INGEST_SECRET=... INGEST_SECRET_NEON_BRASS=... node deploy.mjs --live --with-secret
`);
}

async function main() {
  const cfg = readWranglerConfig(cfDir);
  const workerSource = fs.readFileSync(path.join(cfDir, "src", "index.js"));

  if (!LIVE) {
    printDryRun(cfg, buildMetadata(cfg, { includeSecretText: false }), workerSource.length);
    return;
  }

  if (cfg.databaseId === PLACEHOLDER || cfg.neonDatabaseId === PLACEHOLDER || cfg.kvId === PLACEHOLDER) {
    console.error("Refusing --live: wrangler.toml still has REPLACE_AT_PROVISION placeholders.");
    console.error("  INGEST_SECRET=... INGEST_SECRET_NEON_BRASS=... node provision.mjs --live --write-config");
    process.exit(2);
  }
  // Live-verified 2026-12-20: the scripts PUT rejects a secret_text
  // binding declared by name only (HTTP 400, error 10021 "invalid or
  // missing text property"). Name-only preservation works on the
  // settings PATCH, not on script upload. So every --live deploy sends
  // both secret texts from env (idempotent; rotation = new env values).
  if (!process.env.INGEST_SECRET || !process.env.INGEST_SECRET_NEON_BRASS) {
    console.error("Refusing --live: env INGEST_SECRET and INGEST_SECRET_NEON_BRASS must both be set (values are never printed).");
    process.exit(2);
  }

  const { token, source } = await resolveToken();
  console.log(`token: present (source: ${source}; value not printed)`);
  const { accountId, accountName } = await verifyTokenAndAccount(token);
  console.log(`token check: OK (account ${accountId}${accountName ? ` "${accountName}"` : ""})`);

  const metadata = buildMetadata(cfg, { includeSecretText: true });
  const { body, contentType } = buildMultipart(metadata, {
    "index.js": { filename: "index.js", content: workerSource, contentType: "application/javascript+module" },
  });

  console.log(`uploading Worker ${cfg.name} (${workerSource.length} bytes, complete bindings, secret text from env)...`);
  const put = await cfRequest(token, "PUT", `/accounts/${accountId}/workers/scripts/${cfg.name}`, { body, contentType });
  if (!put.ok) {
    console.error(`Worker upload failed: ${cfErrorSummary(put)}`);
    process.exit(1);
  }
  console.log("Worker upload: OK");

  if (!NO_SUBDOMAIN) {
    const sub = await cfRequest(token, "POST", `/accounts/${accountId}/workers/scripts/${cfg.name}/subdomain`, {
      body: { enabled: true, previews_enabled: false },
    });
    if (!sub.ok) {
      console.log(`workers.dev subdomain enable: ${cfErrorSummary(sub)} (Worker is deployed; enable manually if needed)`);
    } else {
      const acct = await cfRequest(token, "GET", `/accounts/${accountId}/workers/subdomain`);
      const subdomain = acct.json?.result?.subdomain;
      console.log(subdomain ? `public URL: https://${cfg.name}.${subdomain}.workers.dev/arena/` : "workers.dev subdomain enabled");
    }
  }

  console.log("\nSmoke the live plane:");
  console.log("  curl https://<worker-url>/api/health");
  console.log("  curl https://<worker-url>/arena/");
  console.log("  curl https://<worker-url>/neon-brass/");
  console.log("Then point the Thor poster at it (ARENA_CF_URL=https://<worker-url>).");
}

main().catch((e) => {
  console.error(`deploy failed: ${e.message}`);
  process.exit(1);
});
