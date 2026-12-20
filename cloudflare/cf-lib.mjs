// Shared Cloudflare API helpers for provision.mjs / deploy.mjs.
//
// Token sources (never printed):
//   1. env CF_API_TOKEN
//   2. the winnings OAuth pair at ~/workspace/winnings/.oauth-tokens.json
//      (same file + refresh flow as ~/workspace/winnings/cf_oauth.py;
//      override path with env CF_OAUTH_TOKENS)
//
// These helpers only touch the network when a caller explicitly runs in
// --live mode. Dry-runs never call resolveToken()/cfRequest().

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const CF_API = "https://api.cloudflare.com/client/v4";
// Wrangler's public PKCE client id (same as cf_oauth.py).
const OAUTH_CLIENT_ID = "54d11594-84e4-41aa-b438-e81b8fa78ee7";
const UA = "thor-plane-provision/0.1 (node)";

export function defaultTokensPath() {
  return process.env.CF_OAUTH_TOKENS ?? path.join(os.homedir(), "workspace", "winnings", ".oauth-tokens.json");
}

async function refreshOAuthToken(tokensPath, data) {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: data.refresh_token,
    client_id: OAUTH_CLIENT_ID,
  });
  const res = await fetch("https://dash.cloudflare.com/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": UA, accept: "application/json" },
    body,
  });
  const fresh = await res.json().catch(() => null);
  if (!res.ok || !fresh?.access_token) {
    throw new Error(
      `OAuth token refresh failed (HTTP ${res.status}). Cloudflare auth is currently dead; ` +
        `restore it (browser PKCE re-mint or a fresh CF_API_TOKEN) and re-run with --live.`
    );
  }
  fresh.obtained_at = Date.now() / 1000;
  if (!fresh.refresh_token) fresh.refresh_token = data.refresh_token;
  fs.writeFileSync(tokensPath, JSON.stringify(fresh), { mode: 0o600 });
  return fresh.access_token;
}

// Returns { token, source }. Throws with an actionable message if no usable
// token exists. Never logs the token value.
export async function resolveToken() {
  if (process.env.CF_API_TOKEN) {
    return { token: process.env.CF_API_TOKEN, source: "env CF_API_TOKEN" };
  }
  const tokensPath = defaultTokensPath();
  if (fs.existsSync(tokensPath)) {
    const data = JSON.parse(fs.readFileSync(tokensPath, "utf8"));
    const obtained = data.obtained_at ?? 0;
    const expiresIn = data.expires_in ?? 3600;
    if (Date.now() / 1000 - obtained > expiresIn - 300) {
      const token = await refreshOAuthToken(tokensPath, data);
      return { token, source: `winnings OAuth pair (${tokensPath}, refreshed)` };
    }
    if (data.access_token) return { token: data.access_token, source: `winnings OAuth pair (${tokensPath})` };
  }
  throw new Error(
    "No Cloudflare token available. Set env CF_API_TOKEN, or restore the winnings OAuth pair " +
      `at ${tokensPath}. (Cloudflare auth was verified dead 2026-12-19; this is expected until it is restored.)`
  );
}

export async function cfRequest(token, method, apiPath, { body, contentType } = {}) {
  const url = apiPath.startsWith("http") ? apiPath : `${CF_API}${apiPath}`;
  const headers = { authorization: `Bearer ${token}`, "user-agent": UA, accept: "application/json" };
  let payload;
  if (body !== undefined) {
    if (Buffer.isBuffer(body) || typeof body === "string") {
      payload = body;
      if (contentType) headers["content-type"] = contentType;
    } else {
      payload = JSON.stringify(body);
      headers["content-type"] = "application/json";
    }
  }
  const res = await fetch(url, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* leave null */
  }
  return { status: res.status, ok: res.ok && json?.success !== false, json, text: text.slice(0, 2000) };
}

export function cfErrorSummary(r) {
  const errs = r.json?.errors?.map((e) => `${e.code ?? "?"}: ${e.message ?? ""}`).join("; ");
  return `HTTP ${r.status}${errs ? ` — ${errs}` : ` — ${r.text.slice(0, 300)}`}`;
}

// Verify the token works and resolve the account id (env CF_ACCOUNT_ID wins).
export async function verifyTokenAndAccount(token) {
  if (process.env.CF_ACCOUNT_ID) {
    const r = await cfRequest(token, "GET", `/accounts/${process.env.CF_ACCOUNT_ID}`);
    if (!r.ok) throw new Error(`Token check failed for CF_ACCOUNT_ID: ${cfErrorSummary(r)}`);
    return { accountId: process.env.CF_ACCOUNT_ID, accountName: r.json.result?.name ?? "" };
  }
  const r = await cfRequest(token, "GET", "/accounts?per_page=5");
  if (!r.ok || !Array.isArray(r.json?.result) || r.json.result.length === 0) {
    throw new Error(`Token check failed (GET /accounts): ${cfErrorSummary(r)}`);
  }
  const first = r.json.result[0];
  return { accountId: first.id, accountName: first.name ?? "" };
}

// Minimal wrangler.toml reader for the fields provision/deploy need.
export function readWranglerConfig(cfDir) {
  const toml = fs.readFileSync(path.join(cfDir, "wrangler.toml"), "utf8");
  const grab = (re) => {
    const m = re.exec(toml);
    return m ? m[1] : null;
  };
  // Per-binding D1 ids: find each [[d1_databases]] block by its binding.
  // Tempered spans keep the match inside one block.
  const d1Id = (binding) => {
    const within = `(?:(?!\\[\\[)[\\s\\S])*?`;
    return grab(new RegExp(`\\[\\[d1_databases\\]\\]${within}binding\\s*=\\s*"${binding}"${within}database_id\\s*=\\s*"([^"]+)"`));
  };
  return {
    raw: toml,
    name: grab(/^name\s*=\s*"([^"]+)"/m),
    compatibilityDate: grab(/^compatibility_date\s*=\s*"([^"]+)"/m),
    databaseName: grab(/database_name\s*=\s*"([^"]+)"/),
    databaseId: d1Id("ARENA_DB"),
    neonDatabaseId: d1Id("NEON_DB"),
    bucketName: grab(/bucket_name\s*=\s*"([^"]+)"/),
    kvId: grab(/\[\[kv_namespaces\]\][\s\S]*?\bid\s*=\s*"([^"]+)"/),
    environment: grab(/ENVIRONMENT\s*=\s*"([^"]+)"/) ?? "production",
  };
}

export const PLACEHOLDER = "REPLACE_AT_PROVISION";
