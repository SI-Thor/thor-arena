// Thor Plane provisioning — DRY-RUN BY DEFAULT.
//
//   node provision.mjs                          # print the plan, call nothing
//   node provision.mjs --live                   # create D1/R2/KV, apply migrations, set secret
//   node provision.mjs --live --write-config    # ...and patch wrangler.toml placeholders
//   node provision.mjs --live --only-secret     # only (re)set INGEST_SECRET (rotation / post-deploy)
//
// Live mode refuses to run without BOTH the --live flag AND a working token
// check (env CF_API_TOKEN, or the winnings OAuth pair — see cf-lib.mjs).
// INGEST_SECRET comes from the environment and is never printed. As of
// 2026-12-19 Cloudflare auth is dead, so live mode is expected to stop at
// the token check until auth is restored; the dry-run plan is the deliverable
// until then.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveToken, cfRequest, cfErrorSummary, verifyTokenAndAccount, readWranglerConfig, PLACEHOLDER } from "./cf-lib.mjs";

const cfDir = path.dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));
const LIVE = args.has("--live");
const WRITE_CONFIG = args.has("--write-config");
const ONLY_SECRET = args.has("--only-secret");

const DB_NAME = "thor-arena-db";
const BUCKET = "si-thor-plane";
const KV_TITLE = "THOR_PLANE_KV";
const WORKER = "thor-plane";

function printPlan() {
  console.log(`Thor Plane provision — DRY RUN (no Cloudflare calls made)

Live mode would, in order (all idempotent — existing resources are reused):

  0. Token check
       Resolve bearer: env CF_API_TOKEN, else winnings OAuth pair
       (~/workspace/winnings/.oauth-tokens.json, refreshed like cf_oauth.py).
       Verify: GET /accounts (or GET /accounts/{CF_ACCOUNT_ID}).
       Refuses to proceed if the token check fails.
       Also requires env INGEST_SECRET (value never printed).

  1. D1 database "${DB_NAME}"
       GET  /accounts/{account_id}/d1/database?name=${DB_NAME}
       POST /accounts/{account_id}/d1/database   { "name": "${DB_NAME}" }   (if absent)

  2. R2 bucket "${BUCKET}" (one bucket, tenant prefixes inside)
       GET  /accounts/{account_id}/r2/buckets
       POST /accounts/{account_id}/r2/buckets    { "name": "${BUCKET}" }    (if absent)

  3. KV namespace "${KV_TITLE}"
       GET  /accounts/{account_id}/storage/kv/namespaces?per_page=100
       POST /accounts/{account_id}/storage/kv/namespaces { "title": "${KV_TITLE}" } (if absent)

  4. Migrations via the D1 query API
       POST /accounts/{account_id}/d1/database/{database_id}/query  { "sql": "...", "params": [] }
       Applies migrations/*.sql statement-by-statement (idempotent DDL) and
       records each file in d1_migrations so a later
       \`wrangler d1 migrations apply ARENA_DB --remote\` stays consistent.

  5. Worker secret INGEST_SECRET (value from env INGEST_SECRET, never printed)
       PUT  /accounts/{account_id}/workers/scripts/${WORKER}/secrets
            { "name": "INGEST_SECRET", "text": "<env>", "type": "secret_text" }
       The secrets API needs the Worker to exist. On first provision the
       Worker does not exist yet, so this step warns and points at:
         node deploy.mjs --live --with-secret      # bootstrap deploy incl. secret
       Rotation afterwards:
         INGEST_SECRET=... node provision.mjs --live --only-secret

  6. Report ids. With --write-config, patch wrangler.toml:
       database_id "${PLACEHOLDER}" -> created D1 id
       kv id       "${PLACEHOLDER}" -> created KV namespace id

Then deploy:
  node deploy.mjs            # dry-run: prints exact upload metadata
  node deploy.mjs --live     # multipart PUT with complete bindings

Run for real (once Cloudflare auth is restored):
  INGEST_SECRET='<choose-a-long-random-secret>' node provision.mjs --live --write-config
`);
}

async function ensureD1(token, accountId) {
  const list = await cfRequest(token, "GET", `/accounts/${accountId}/d1/database?name=${DB_NAME}`);
  if (!list.ok) throw new Error(`D1 list failed: ${cfErrorSummary(list)}`);
  const found = (list.json.result ?? []).find((d) => d.name === DB_NAME);
  if (found) {
    console.log(`D1 ${DB_NAME}: exists (${found.uuid})`);
    return found.uuid;
  }
  const created = await cfRequest(token, "POST", `/accounts/${accountId}/d1/database`, { body: { name: DB_NAME } });
  if (!created.ok) throw new Error(`D1 create failed: ${cfErrorSummary(created)}`);
  console.log(`D1 ${DB_NAME}: created (${created.json.result.uuid})`);
  return created.json.result.uuid;
}

async function ensureR2(token, accountId) {
  const list = await cfRequest(token, "GET", `/accounts/${accountId}/r2/buckets`);
  if (!list.ok) throw new Error(`R2 list failed: ${cfErrorSummary(list)}`);
  const buckets = list.json.result?.buckets ?? [];
  if (buckets.some((b) => b.name === BUCKET)) {
    console.log(`R2 ${BUCKET}: exists`);
    return;
  }
  const created = await cfRequest(token, "POST", `/accounts/${accountId}/r2/buckets`, { body: { name: BUCKET } });
  if (!created.ok) throw new Error(`R2 create failed: ${cfErrorSummary(created)}`);
  console.log(`R2 ${BUCKET}: created`);
}

async function ensureKv(token, accountId) {
  const list = await cfRequest(token, "GET", `/accounts/${accountId}/storage/kv/namespaces?per_page=100`);
  if (!list.ok) throw new Error(`KV list failed: ${cfErrorSummary(list)}`);
  const found = (list.json.result ?? []).find((n) => n.title === KV_TITLE);
  if (found) {
    console.log(`KV ${KV_TITLE}: exists (${found.id})`);
    return found.id;
  }
  const created = await cfRequest(token, "POST", `/accounts/${accountId}/storage/kv/namespaces`, { body: { title: KV_TITLE } });
  if (!created.ok) throw new Error(`KV create failed: ${cfErrorSummary(created)}`);
  console.log(`KV ${KV_TITLE}: created (${created.json.result.id})`);
  return created.json.result.id;
}

async function d1Query(token, accountId, dbId, sql) {
  const r = await cfRequest(token, "POST", `/accounts/${accountId}/d1/database/${dbId}/query`, { body: { sql, params: [] } });
  if (!r.ok) throw new Error(`D1 query failed (${sql.slice(0, 60)}...): ${cfErrorSummary(r)}`);
  return r.json.result;
}

function splitStatements(sql) {
  // Our migrations use one statement per block separated by ";\n"; comments
  // ride along inside chunks (SQLite accepts them). No semicolons appear
  // inside string literals in these files.
  return sql
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter((s) => s.replace(/--.*$/gm, "").trim().length > 0);
}

async function applyMigrations(token, accountId, dbId) {
  await d1Query(
    token,
    accountId,
    dbId,
    "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)"
  );
  const appliedRes = await d1Query(token, accountId, dbId, "SELECT name FROM d1_migrations");
  const applied = new Set((appliedRes?.[0]?.results ?? []).map((r) => r.name));
  const migDir = path.join(cfDir, "migrations");
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    if (applied.has(file)) {
      console.log(`migration ${file}: already applied, skipping`);
      continue;
    }
    const statements = splitStatements(fs.readFileSync(path.join(migDir, file), "utf8"));
    for (const stmt of statements) {
      await d1Query(token, accountId, dbId, stmt);
    }
    await d1Query(token, accountId, dbId, `INSERT INTO d1_migrations (name) VALUES ('${file.replaceAll("'", "''")}')`);
    console.log(`migration ${file}: applied (${statements.length} statements)`);
  }
}

async function setSecret(token, accountId) {
  const secret = process.env.INGEST_SECRET;
  const r = await cfRequest(token, "PUT", `/accounts/${accountId}/workers/scripts/${WORKER}/secrets`, {
    body: { name: "INGEST_SECRET", text: secret, type: "secret_text" },
  });
  if (r.ok) {
    console.log("INGEST_SECRET: set on Worker (value not printed)");
    return true;
  }
  console.log(`INGEST_SECRET: not set — ${cfErrorSummary(r)}`);
  console.log("  The Worker probably does not exist yet. Bootstrap with:");
  console.log("    INGEST_SECRET=... node deploy.mjs --live --with-secret");
  console.log("  then rotate any time with:");
  console.log("    INGEST_SECRET=... node provision.mjs --live --only-secret");
  return false;
}

function writeConfig(dbId, kvId) {
  const tomlPath = path.join(cfDir, "wrangler.toml");
  let toml = fs.readFileSync(tomlPath, "utf8");
  toml = toml.replace(`database_id = "${PLACEHOLDER}"`, `database_id = "${dbId}"`);
  toml = toml.replace(`id = "${PLACEHOLDER}"`, `id = "${kvId}"`);
  fs.writeFileSync(tomlPath, toml);
  console.log(`wrangler.toml: placeholders patched (database_id=${dbId}, kv id=${kvId})`);
}

async function main() {
  if (!LIVE) {
    printPlan();
    return;
  }

  if (!process.env.INGEST_SECRET) {
    console.error("Refusing --live: env INGEST_SECRET is not set (needed for the secret step; value is never printed).");
    console.error("  INGEST_SECRET='<choose-a-long-random-secret>' node provision.mjs --live --write-config");
    process.exit(2);
  }

  const { token, source } = await resolveToken();
  console.log(`token: present (source: ${source}; value not printed)`);
  const { accountId, accountName } = await verifyTokenAndAccount(token);
  console.log(`token check: OK (account ${accountId}${accountName ? ` "${accountName}"` : ""})`);

  if (ONLY_SECRET) {
    const ok = await setSecret(token, accountId);
    process.exit(ok ? 0 : 1);
  }

  const dbId = await ensureD1(token, accountId);
  await ensureR2(token, accountId);
  const kvId = await ensureKv(token, accountId);
  await applyMigrations(token, accountId, dbId);
  await setSecret(token, accountId);

  console.log("\nProvisioned ids:");
  console.log(`  D1 ${DB_NAME}: ${dbId}`);
  console.log(`  KV ${KV_TITLE}: ${kvId}`);
  console.log(`  R2 ${BUCKET}: (bucket name is the id)`);
  if (WRITE_CONFIG) {
    writeConfig(dbId, kvId);
  } else {
    const cfg = readWranglerConfig(cfDir);
    if (cfg.databaseId === PLACEHOLDER || cfg.kvId === PLACEHOLDER) {
      console.log("wrangler.toml still has placeholders — re-run with --write-config or patch by hand.");
    }
  }
  console.log("\nNext: node deploy.mjs --live --with-secret   (first deploy; later deploys omit --with-secret)");
}

main().catch((e) => {
  console.error(`provision failed: ${e.message}`);
  process.exit(1);
});
