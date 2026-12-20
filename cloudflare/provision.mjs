// Thor Plane provisioning — DRY-RUN BY DEFAULT.
//
//   node provision.mjs                          # print the plan, call nothing
//   node provision.mjs --live                   # create D1/R2/KV (both tenants), apply migrations, set secrets
//   node provision.mjs --live --write-config    # ...and patch wrangler.toml placeholders
//   node provision.mjs --live --only-secret     # only (re)set ingest secrets (rotation / post-deploy)
//
// Live mode refuses to run without BOTH the --live flag AND a working token
// check (env CF_API_TOKEN, or the winnings OAuth pair — see cf-lib.mjs).
// Ingest secrets come from the environment and are never printed:
// INGEST_SECRET (arena) and INGEST_SECRET_NEON_BRASS (neon-brass) —
// per-tenant secrets since slice 1b, so one tenant's leak cannot write the
// other's ladder. Everything is idempotent: existing resources are reused,
// applied migrations are skipped.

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
const NEON_DB_NAME = "neon-brass-db";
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
       Also requires env INGEST_SECRET + INGEST_SECRET_NEON_BRASS (values never printed).

  1. D1 databases "${DB_NAME}" (arena) and "${NEON_DB_NAME}" (neon-brass)
       GET  /accounts/{account_id}/d1/database?name=<name>
       POST /accounts/{account_id}/d1/database   { "name": "<name>" }   (if absent)

  2. R2 bucket "${BUCKET}" (one bucket, tenant prefixes inside)
       GET  /accounts/{account_id}/r2/buckets
       POST /accounts/{account_id}/r2/buckets    { "name": "${BUCKET}" }    (if absent)

  3. KV namespace "${KV_TITLE}"
       GET  /accounts/{account_id}/storage/kv/namespaces?per_page=100
       POST /accounts/{account_id}/storage/kv/namespaces { "title": "${KV_TITLE}" } (if absent)

  4. Migrations via the D1 query API (per tenant)
       POST /accounts/{account_id}/d1/database/{database_id}/query  { "sql": "...", "params": [] }
       Applies migrations/*.sql to ${DB_NAME} and migrations-neon/*.sql to
       ${NEON_DB_NAME}, statement-by-statement (idempotent DDL), recording
       each file in d1_migrations so a later
       \`wrangler d1 migrations apply <BINDING> --remote\` stays consistent.

  5. Worker secrets (per-tenant; values from env, never printed)
       PUT  /accounts/{account_id}/workers/scripts/${WORKER}/secrets
            { "name": "INGEST_SECRET", "text": "<env INGEST_SECRET>", "type": "secret_text" }
            { "name": "INGEST_SECRET_NEON_BRASS", "text": "<env INGEST_SECRET_NEON_BRASS>", "type": "secret_text" }
       The secrets API needs the Worker to exist. On first provision the
       Worker does not exist yet, so this step warns and points at:
         node deploy.mjs --live --with-secret      # bootstrap deploy incl. secrets
       Rotation afterwards (either secret):
         INGEST_SECRET=... INGEST_SECRET_NEON_BRASS=... node provision.mjs --live --only-secret

  6. Report ids. With --write-config, patch wrangler.toml:
       ARENA_DB database_id "${PLACEHOLDER}" -> created D1 id
       NEON_DB  database_id "${PLACEHOLDER}" -> created D1 id
       kv id       "${PLACEHOLDER}" -> created KV namespace id

Then deploy:
  node deploy.mjs            # dry-run: prints exact upload metadata
  node deploy.mjs --live     # multipart PUT with complete bindings

Run for real:
  INGEST_SECRET='<arena-secret>' INGEST_SECRET_NEON_BRASS='<neon-secret>' node provision.mjs --live --write-config
`);
}

async function ensureD1(token, accountId, name) {
  const list = await cfRequest(token, "GET", `/accounts/${accountId}/d1/database?name=${name}`);
  if (!list.ok) throw new Error(`D1 list failed: ${cfErrorSummary(list)}`);
  const found = (list.json.result ?? []).find((d) => d.name === name);
  if (found) {
    console.log(`D1 ${name}: exists (${found.uuid})`);
    return found.uuid;
  }
  const created = await cfRequest(token, "POST", `/accounts/${accountId}/d1/database`, { body: { name } });
  if (!created.ok) throw new Error(`D1 create failed: ${cfErrorSummary(created)}`);
  console.log(`D1 ${name}: created (${created.json.result.uuid})`);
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
  if (!created.ok) {
    // The bucket list is paginated; on accounts with many buckets ours can
    // sit past the first page and look absent. Create then 409s with
    // 10004 "already exists, and you own it" — that is existence proof.
    const codes = (created.json?.errors ?? []).map((e) => e.code);
    if (created.status === 409 && codes.includes(10004)) {
      console.log(`R2 ${BUCKET}: exists (create 409/10004; list page missed it)`);
      return;
    }
    throw new Error(`R2 create failed: ${cfErrorSummary(created)}`);
  }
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

async function applyMigrations(token, accountId, dbId, migDirName, label) {
  await d1Query(
    token,
    accountId,
    dbId,
    "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)"
  );
  const appliedRes = await d1Query(token, accountId, dbId, "SELECT name FROM d1_migrations");
  const applied = new Set((appliedRes?.[0]?.results ?? []).map((r) => r.name));
  const migDir = path.join(cfDir, migDirName);
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    if (applied.has(file)) {
      console.log(`${label} migration ${file}: already applied, skipping`);
      continue;
    }
    const statements = splitStatements(fs.readFileSync(path.join(migDir, file), "utf8"));
    for (const stmt of statements) {
      await d1Query(token, accountId, dbId, stmt);
    }
    await d1Query(token, accountId, dbId, `INSERT INTO d1_migrations (name) VALUES ('${file.replaceAll("'", "''")}')`);
    console.log(`${label} migration ${file}: applied (${statements.length} statements)`);
  }
}

async function setSecret(token, accountId, name, envVar) {
  const secret = process.env[envVar];
  if (!secret) {
    console.log(`${name}: skipped (env ${envVar} not set)`);
    return false;
  }
  const r = await cfRequest(token, "PUT", `/accounts/${accountId}/workers/scripts/${WORKER}/secrets`, {
    body: { name, text: secret, type: "secret_text" },
  });
  if (r.ok) {
    console.log(`${name}: set on Worker (value not printed)`);
    return true;
  }
  console.log(`${name}: not set — ${cfErrorSummary(r)}`);
  console.log("  The Worker probably does not exist yet. Bootstrap with:");
  console.log("    INGEST_SECRET=... INGEST_SECRET_NEON_BRASS=... node deploy.mjs --live --with-secret");
  console.log("  then rotate any time with:");
  console.log("    INGEST_SECRET=... INGEST_SECRET_NEON_BRASS=... node provision.mjs --live --only-secret");
  return false;
}

async function setSecrets(token, accountId) {
  const arena = await setSecret(token, accountId, "INGEST_SECRET", "INGEST_SECRET");
  const neon = await setSecret(token, accountId, "INGEST_SECRET_NEON_BRASS", "INGEST_SECRET_NEON_BRASS");
  return arena && neon;
}

function writeConfig(dbId, kvId, neonDbId) {
  const tomlPath = path.join(cfDir, "wrangler.toml");
  let toml = fs.readFileSync(tomlPath, "utf8");
  // Patch each placeholder inside its own [[d1_databases]] block. The
  // tempered spans ((?!\[\[)...) may not cross into the next block —
  // without that, patching ARENA_DB (already filled) would scan forward
  // and stamp the arena id over NEON_DB's placeholder. (Bit us 2026-12-20;
  // caught in the commit diff before deploy.)
  const patchBlock = (binding, id) => {
    const within = `(?:(?!\\[\\[)[\\s\\S])*?`;
    const re = new RegExp(`(\\[\\[d1_databases\\]\\]${within}binding\\s*=\\s*"${binding}"${within}database_id\\s*=\\s*)"${PLACEHOLDER}"`);
    toml = toml.replace(re, `$1"${id}"`);
  };
  patchBlock("ARENA_DB", dbId);
  patchBlock("NEON_DB", neonDbId);
  toml = toml.replace(`id = "${PLACEHOLDER}"`, `id = "${kvId}"`);
  fs.writeFileSync(tomlPath, toml);
  console.log(`wrangler.toml: placeholders patched (ARENA_DB=${dbId}, NEON_DB=${neonDbId}, kv id=${kvId})`);
}

async function main() {
  if (!LIVE) {
    printPlan();
    return;
  }

  if (!process.env.INGEST_SECRET || !process.env.INGEST_SECRET_NEON_BRASS) {
    console.error("Refusing --live: env INGEST_SECRET and INGEST_SECRET_NEON_BRASS must both be set (per-tenant secrets; values are never printed).");
    console.error("  INGEST_SECRET='<arena-secret>' INGEST_SECRET_NEON_BRASS='<neon-secret>' node provision.mjs --live --write-config");
    process.exit(2);
  }

  const { token, source } = await resolveToken();
  console.log(`token: present (source: ${source}; value not printed)`);
  const { accountId, accountName } = await verifyTokenAndAccount(token);
  console.log(`token check: OK (account ${accountId}${accountName ? ` "${accountName}"` : ""})`);

  if (ONLY_SECRET) {
    const ok = await setSecrets(token, accountId);
    process.exit(ok ? 0 : 1);
  }

  const dbId = await ensureD1(token, accountId, DB_NAME);
  const neonDbId = await ensureD1(token, accountId, NEON_DB_NAME);
  await ensureR2(token, accountId);
  const kvId = await ensureKv(token, accountId);
  await applyMigrations(token, accountId, dbId, "migrations", "arena");
  await applyMigrations(token, accountId, neonDbId, "migrations-neon", "neon-brass");
  await setSecrets(token, accountId);

  console.log("\nProvisioned ids:");
  console.log(`  D1 ${DB_NAME}: ${dbId}`);
  console.log(`  D1 ${NEON_DB_NAME}: ${neonDbId}`);
  console.log(`  KV ${KV_TITLE}: ${kvId}`);
  console.log(`  R2 ${BUCKET}: (bucket name is the id)`);
  if (WRITE_CONFIG) {
    writeConfig(dbId, kvId, neonDbId);
  } else {
    const cfg = readWranglerConfig(cfDir);
    if (cfg.databaseId === PLACEHOLDER || cfg.neonDatabaseId === PLACEHOLDER || cfg.kvId === PLACEHOLDER) {
      console.log("wrangler.toml still has placeholders — re-run with --write-config or patch by hand.");
    }
  }
  console.log("\nNext: node deploy.mjs --live --with-secret   (first deploy; later deploys omit --with-secret)");
}

main().catch((e) => {
  console.error(`provision failed: ${e.message}`);
  process.exit(1);
});
