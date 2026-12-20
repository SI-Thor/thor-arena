// Thor Plane — Worker (slices 1 + 1b).
//
// One Worker (`thor-plane`), two tenants routed by path prefix:
//   /arena/...          Thor Arena tank ladder (enabled, slice 1)
//   /neon-brass/...     Neon Brass fleet league (enabled, slice 1b)
//   /api/<game>/...     JSON APIs + Thor-posted ingest
//
// Implements PLANE-CONTRACT.md: PER-TENANT ingest secrets + SHA-256
// verification, per-game D1 (shared schema conventions), one R2 bucket with
// tenant prefixes, ratings computed by the Thor and only stored/published
// here. Every match publishes replay_sha256 + final_state_hash so standings
// are verifiable by re-simulation, not merely asserted.
//
// Zero runtime dependencies. Never logs the Authorization header.

const TENANTS = {
  arena: {
    game: "arena",
    displayName: "Thor Arena",
    ladderLabel: "tank ladder",
    enabled: true,
    dbBinding: "ARENA_DB",
    // Per-tenant ingest secret (slice 1b decision): each tenant's poster
    // holds only its own secret, so one tenant's leak cannot write the
    // other's ladder. Arena keeps the original INGEST_SECRET binding name
    // so its poster/env needed no change.
    secretBinding: "INGEST_SECRET",
    r2ReplayPrefix: "arena/replays/",
    htmlBase: "/arena",
    apiBase: "/api/arena",
  },
  "neon-brass": {
    game: "neon-brass",
    displayName: "Neon Brass",
    ladderLabel: "fleet league ladder",
    enabled: true, // slice 1b (2026-12-19): neon-brass-db + NEON_DB live
    dbBinding: "NEON_DB",
    secretBinding: "INGEST_SECRET_NEON_BRASS",
    r2ReplayPrefix: "neon-brass/replays/",
    htmlBase: "/neon-brass",
    apiBase: "/api/neon-brass",
  },
};

const TENANT_ONBOARDING =
  "Tenant onboarding: create the tenant D1 from the migration template " +
  "(core tables + the tenant's extension table), add its D1 binding, set " +
  "its per-tenant ingest secret, flip its registry entry to enabled, then " +
  "POST results to /api/<game>/ingest/replay/:match_id and " +
  "/api/<game>/ingest/match. See docs/PLANE-CONTRACT.md and docs/SLICE1B.md.";

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function nowIso() {
  return new Date().toISOString();
}

function isHex64(s) {
  return typeof s === "string" && /^[0-9a-fA-F]{64}$/.test(s);
}

function toNum(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toInt(v) {
  const n = toNum(v);
  return n === null ? null : Math.trunc(n);
}

// Constant-time string compare (length folded into the accumulator so the
// loop does not early-exit on the first differing byte).
function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const ea = enc.encode(String(a ?? ""));
  const eb = enc.encode(String(b ?? ""));
  let diff = ea.length ^ eb.length;
  const len = Math.max(ea.length, eb.length, 1);
  for (let i = 0; i < len; i++) {
    diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  }
  return diff === 0;
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function checkIngestAuth(request, env, tenant) {
  const expected = env[tenant.secretBinding];
  if (!expected) return { ok: false, status: 500, error: `${tenant.secretBinding} not configured` };
  const header = request.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!m || !timingSafeEqual(m[1], expected)) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  return { ok: true };
}

async function logIngest(db, game, matchId, ok, detail) {
  try {
    await db
      .prepare("INSERT INTO ingest_log (game, match_id, ok, detail, received_at) VALUES (?, ?, ?, ?, ?)")
      .bind(game, matchId ?? null, ok ? 1 : 0, String(detail ?? "").slice(0, 500), nowIso())
      .run();
  } catch {
    // Logging must never break ingest; swallow.
  }
}

function dbFor(env, tenant) {
  return env[tenant.dbBinding];
}

// ---------------------------------------------------------------------------
// Standings / seasons
// ---------------------------------------------------------------------------

async function headlineSeason(db, tenant) {
  const row = await db
    .prepare(
      "SELECT * FROM seasons WHERE game = ? AND season_id NOT LIKE '%smoke%' AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1"
    )
    .bind(tenant.game)
    .first();
  if (row) return row;
  const any = await db
    .prepare("SELECT * FROM seasons WHERE game = ? AND season_id NOT LIKE '%smoke%' ORDER BY started_at DESC LIMIT 1")
    .bind(tenant.game)
    .first();
  return any ?? { season_id: `${tenant.game}-s1`, name: "Season 1", ruleset_version: `${tenant.game}-rules-1` };
}

async function smokeSeason(db, tenant) {
  const row = await db
    .prepare("SELECT * FROM seasons WHERE game = ? AND season_id LIKE '%smoke%' ORDER BY started_at DESC LIMIT 1")
    .bind(tenant.game)
    .first();
  return row ?? { season_id: `${tenant.game}-s0-smoke`, name: "Smoke fixtures (test data)", ruleset_version: `${tenant.game}-rules-0` };
}

// Fold participant rows (oldest first) into per-bot standings. Ratings come
// from the Thor's posted rating_after of each bot's most recent match; the
// Worker never recomputes Glicko.
async function getStandings(db, seasonId, includeSmoke) {
  const { results } = await db
    .prepare(
      `SELECT mp.bot_id, mp.version, mp.placement, mp.score,
              mp.rating_before, mp.rating_after, mp.rd_after, mp.vol_after,
              m.match_id, m.played_at, m.winner_bot_id, m.smoke, b.name
       FROM match_participants mp
       JOIN matches m ON m.match_id = mp.match_id
       JOIN bots b ON b.bot_id = mp.bot_id
       WHERE m.season_id = ? ${includeSmoke ? "" : "AND m.smoke = 0"}
       ORDER BY m.played_at ASC, m.created_at ASC`
    )
    .bind(seasonId)
    .all();

  const byBot = new Map();
  for (const r of results) {
    let s = byBot.get(r.bot_id);
    if (!s) {
      s = {
        bot_id: r.bot_id,
        name: r.name,
        rating: null,
        rd: null,
        vol: null,
        wins: 0,
        matches: 0,
        last_match_at: null,
        last_match_id: null,
        version: r.version,
      };
      byBot.set(r.bot_id, s);
    }
    s.matches += 1;
    if (r.winner_bot_id === r.bot_id) s.wins += 1;
    s.rating = r.rating_after;
    s.rd = r.rd_after;
    s.vol = r.vol_after;
    s.version = r.version;
    s.last_match_at = r.played_at;
    s.last_match_id = r.match_id;
    s.name = r.name;
  }
  return [...byBot.values()].sort((a, b) => {
    const ra = a.rating ?? -Infinity;
    const rb = b.rating ?? -Infinity;
    if (rb !== ra) return rb - ra;
    if (b.wins !== a.wins) return b.wins - a.wins;
    return String(a.name).localeCompare(String(b.name));
  });
}

async function recentMatches(db, { smoke, limit = 20 }) {
  const { results: matches } = await db
    .prepare(
      `SELECT m.*, r.bytes AS replay_bytes
       FROM matches m LEFT JOIN replays r ON r.match_id = m.match_id
       WHERE m.smoke = ?
       ORDER BY m.played_at DESC, m.created_at DESC
       LIMIT ?`
    )
    .bind(smoke ? 1 : 0, limit)
    .all();
  for (const m of matches) {
    const { results: parts } = await db
      .prepare(
        `SELECT mp.*, b.name FROM match_participants mp
         JOIN bots b ON b.bot_id = mp.bot_id
         WHERE mp.match_id = ? ORDER BY mp.placement ASC`
      )
      .bind(m.match_id)
      .all();
    m.participants = parts;
  }
  return matches;
}

async function getMatch(db, matchId) {
  const match = await db.prepare("SELECT * FROM matches WHERE match_id = ?").bind(matchId).first();
  if (!match) return null;
  const { results: participants } = await db
    .prepare(
      `SELECT mp.*, b.name, b.author_seat, b.author_model
       FROM match_participants mp JOIN bots b ON b.bot_id = mp.bot_id
       WHERE mp.match_id = ? ORDER BY mp.placement ASC`
    )
    .bind(matchId)
    .all();
  const replay = await db.prepare("SELECT * FROM replays WHERE match_id = ?").bind(matchId).first();
  return { match, participants, replay };
}

// ---------------------------------------------------------------------------
// Ingest handlers
// ---------------------------------------------------------------------------

async function ingestReplay(request, env, ctx, tenant, matchId) {
  const db = dbFor(env, tenant);
  const auth = checkIngestAuth(request, env, tenant);
  if (!auth.ok) {
    await logIngest(db, tenant.game, matchId, false, `replay: auth failed (${auth.status})`);
    return jsonResponse({ ok: false, error: auth.error }, auth.status);
  }

  const claimed = (request.headers.get("x-replay-sha256") ?? "").trim().toLowerCase();
  if (!claimed) {
    await logIngest(db, tenant.game, matchId, false, "replay: missing x-replay-sha256");
    return jsonResponse({ ok: false, error: "missing x-replay-sha256 header" }, 400);
  }
  if (!isHex64(claimed)) {
    await logIngest(db, tenant.game, matchId, false, "replay: malformed x-replay-sha256");
    return jsonResponse({ ok: false, error: "x-replay-sha256 must be 64 hex chars" }, 400);
  }

  const body = await request.arrayBuffer();
  if (body.byteLength === 0) {
    await logIngest(db, tenant.game, matchId, false, "replay: empty body");
    return jsonResponse({ ok: false, error: "empty replay body" }, 400);
  }

  const actual = await sha256Hex(body);
  if (!timingSafeEqual(actual, claimed)) {
    await logIngest(db, tenant.game, matchId, false, "replay: sha256 mismatch (422)");
    return jsonResponse(
      { ok: false, error: "sha256 mismatch", claimed_sha256: claimed, actual_sha256: actual },
      422
    );
  }

  const r2Key = `${tenant.r2ReplayPrefix}${matchId}.jsonl`;
  const existing = await db.prepare("SELECT * FROM replays WHERE match_id = ?").bind(matchId).first();
  if (existing) {
    if (existing.sha256.toLowerCase() === actual) {
      // Dedup — but repair a missing R2 object if the row outlived it.
      const head = await env.REPLAYS.head(existing.r2_key);
      if (!head) {
        await env.REPLAYS.put(existing.r2_key, body, {
          httpMetadata: { contentType: "application/x-ndjson" },
          customMetadata: { sha256: actual, match_id: matchId, game: tenant.game },
        });
        await logIngest(db, tenant.game, matchId, true, "replay: dedup, R2 object repaired");
        invalidateReads(request, env, ctx, tenant, { matchId });
        return jsonResponse({ ok: true, dedup: true, repaired: true, match_id: matchId, sha256: actual, bytes: body.byteLength, r2_key: existing.r2_key });
      }
      await logIngest(db, tenant.game, matchId, true, "replay: dedup (same sha)");
      return jsonResponse({ ok: true, dedup: true, match_id: matchId, sha256: actual, bytes: existing.bytes, r2_key: existing.r2_key });
    }
    await logIngest(db, tenant.game, matchId, false, "replay: conflict, different sha for match_id (409)");
    return jsonResponse(
      { ok: false, error: "replay already exists with a different sha256", match_id: matchId, existing_sha256: existing.sha256 },
      409
    );
  }

  await env.REPLAYS.put(r2Key, body, {
    httpMetadata: { contentType: "application/x-ndjson" },
    customMetadata: { sha256: actual, match_id: matchId, game: tenant.game },
  });
  await db
    .prepare("INSERT INTO replays (match_id, r2_key, sha256, bytes, uploaded_at) VALUES (?, ?, ?, ?, ?)")
    .bind(matchId, r2Key, actual, body.byteLength, nowIso())
    .run();
  await logIngest(db, tenant.game, matchId, true, "replay: stored");
  invalidateReads(request, env, ctx, tenant, { matchId });
  return jsonResponse({ ok: true, dedup: false, match_id: matchId, sha256: actual, bytes: body.byteLength, r2_key: r2Key });
}

async function ingestMatch(request, env, ctx, tenant) {
  const db = dbFor(env, tenant);
  const auth = checkIngestAuth(request, env, tenant);
  if (!auth.ok) {
    await logIngest(db, tenant.game, null, false, `match: auth failed (${auth.status})`);
    return jsonResponse({ ok: false, error: auth.error }, auth.status);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    await logIngest(db, tenant.game, null, false, "match: invalid JSON");
    return jsonResponse({ ok: false, error: "invalid JSON body" }, 400);
  }

  const fail = async (status, error, extra = {}) => {
    await logIngest(db, tenant.game, payload?.match_id ?? null, false, `match: ${error} (${status})`);
    return jsonResponse({ ok: false, error, ...extra }, status);
  };

  const matchId = payload.match_id;
  if (!matchId || typeof matchId !== "string") return fail(400, "match_id is required");
  if (!payload.season_id) return fail(400, "season_id is required");
  if (!payload.sim_version) return fail(400, "sim_version is required");
  if (!payload.ruleset_version) return fail(400, "ruleset_version is required");
  if (!payload.final_state_hash) return fail(400, "final_state_hash is required");
  if (!isHex64(payload.replay_sha256 ?? "")) return fail(400, "replay_sha256 must be 64 hex chars");
  if (!Array.isArray(payload.participants) || payload.participants.length === 0)
    return fail(400, "participants must be a non-empty array");
  for (const p of payload.participants) {
    if (!p.bot_id || p.version === undefined || p.version === null || p.version === "")
      return fail(400, "each participant needs bot_id and version");
  }
  const participantIds = new Set(payload.participants.map((p) => p.bot_id));
  if (payload.winner_bot_id && !participantIds.has(payload.winner_bot_id))
    return fail(400, "winner_bot_id is not among participants");

  const replaySha = payload.replay_sha256.toLowerCase();
  const source = payload.source ?? "thor";
  // Smoke fixtures can never pollute headline standings: the flag is forced
  // on for the smoke season and for smoke-fixture sources, whatever the
  // payload claims.
  const smoke =
    payload.smoke === true || source === "smoke-fixture" || String(payload.season_id).includes("smoke")
      ? 1
      : 0;
  const playedAt = payload.played_at ?? nowIso();
  const createdAt = nowIso();

  // Idempotent on match_id.
  const existing = await db.prepare("SELECT * FROM matches WHERE match_id = ?").bind(matchId).first();
  if (existing) {
    if (existing.replay_sha256.toLowerCase() === replaySha && existing.final_state_hash === payload.final_state_hash) {
      await logIngest(db, tenant.game, matchId, true, "match: dedup (same hashes)");
      return jsonResponse({ ok: true, dedup: true, match_id: matchId });
    }
    return fail(409, "match already exists with different hashes", {
      existing_replay_sha256: existing.replay_sha256,
      existing_final_state_hash: existing.final_state_hash,
    });
  }

  const season = await db.prepare("SELECT * FROM seasons WHERE season_id = ?").bind(payload.season_id).first();
  if (!season) return fail(409, "unknown season_id", { season_id: payload.season_id });

  // The replay must already be in R2 with the claimed hash.
  const replay = await db.prepare("SELECT * FROM replays WHERE match_id = ?").bind(matchId).first();
  if (!replay) return fail(409, "replay not ingested yet (POST the replay first)");
  if (replay.sha256.toLowerCase() !== replaySha)
    return fail(409, "replay_sha256 does not match the stored replay", { stored_sha256: replay.sha256 });
  const head = await env.REPLAYS.head(replay.r2_key);
  if (!head) return fail(409, "replay row exists but R2 object is missing");

  const statements = [];
  for (const p of payload.participants) {
    const version = String(p.version);
    statements.push(
      db
        .prepare(
          `INSERT INTO bots (bot_id, name, author_seat, author_model, created_at, status)
           VALUES (?, ?, ?, ?, ?, 'active')
           ON CONFLICT(bot_id) DO UPDATE SET
             name = excluded.name,
             author_seat = COALESCE(excluded.author_seat, bots.author_seat),
             author_model = COALESCE(excluded.author_model, bots.author_model)`
        )
        .bind(p.bot_id, p.name ?? p.bot_id, p.author_seat ?? null, p.author_model ?? null, createdAt)
    );
    statements.push(
      db
        .prepare("INSERT OR IGNORE INTO bot_versions (bot_id, version, artifact_ref, created_at, notes) VALUES (?, ?, ?, ?, ?)")
        .bind(p.bot_id, version, p.artifact_ref ?? null, createdAt, p.notes ?? null)
    );
    if (tenant.game === "arena" && (p.draft_style || p.smoke_status || p.smoke_seeds)) {
      statements.push(
        db
          .prepare(
            `INSERT INTO arena_bot_meta (bot_id, version, draft_style, smoke_status, smoke_seeds)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(bot_id, version) DO UPDATE SET
               draft_style = COALESCE(excluded.draft_style, arena_bot_meta.draft_style),
               smoke_status = COALESCE(excluded.smoke_status, arena_bot_meta.smoke_status),
               smoke_seeds = COALESCE(excluded.smoke_seeds, arena_bot_meta.smoke_seeds)`
          )
          .bind(
            p.bot_id,
            version,
            p.draft_style ?? null,
            p.smoke_status ?? null,
            p.smoke_seeds === undefined || p.smoke_seeds === null
              ? null
              : typeof p.smoke_seeds === "string"
                ? p.smoke_seeds
                : JSON.stringify(p.smoke_seeds)
          )
      );
    }
    // Neon Brass extension (PLANE-CONTRACT "Bot identity"): PM-AR trait
    // state per bot version. D1 is the cross-device source of truth; the
    // Thor syncs its local store against it. Participants may carry
    // trait_hypotheses_json / mixture_weights_json as JSON strings, or
    // trait_hypotheses / mixture_weights as objects (stringified here).
    if (tenant.game === "neon-brass") {
      const asJson = (v) => (v === undefined || v === null ? null : typeof v === "string" ? v : JSON.stringify(v));
      const traitHypotheses = asJson(p.trait_hypotheses_json ?? p.trait_hypotheses);
      const mixtureWeights = asJson(p.mixture_weights_json ?? p.mixture_weights);
      if (traitHypotheses !== null || mixtureWeights !== null) {
        statements.push(
          db
            .prepare(
              `INSERT INTO neon_pmar_traits (bot_id, version, trait_hypotheses_json, mixture_weights_json, updated_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(bot_id, version) DO UPDATE SET
                 trait_hypotheses_json = COALESCE(excluded.trait_hypotheses_json, neon_pmar_traits.trait_hypotheses_json),
                 mixture_weights_json = COALESCE(excluded.mixture_weights_json, neon_pmar_traits.mixture_weights_json),
                 updated_at = excluded.updated_at`
            )
            .bind(p.bot_id, version, traitHypotheses, mixtureWeights, createdAt)
        );
      }
    }
  }

  statements.push(
    db
      .prepare(
        `INSERT INTO matches (match_id, season_id, played_at, map_or_scenario, seed, sim_version,
           ruleset_version, winner_bot_id, replay_sha256, final_state_hash, replay_key, source, smoke, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        matchId,
        payload.season_id,
        playedAt,
        payload.map_family ?? payload.map_or_scenario ?? null,
        toInt(payload.seed),
        payload.sim_version,
        payload.ruleset_version,
        payload.winner_bot_id ?? null,
        replaySha,
        payload.final_state_hash,
        replay.r2_key,
        source,
        smoke,
        createdAt
      )
  );

  for (const p of payload.participants) {
    statements.push(
      db
        .prepare(
          `INSERT INTO match_participants (match_id, bot_id, version, placement, score,
             rating_before, rating_after, rd_after, vol_after)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          matchId,
          p.bot_id,
          String(p.version),
          toInt(p.placement),
          toNum(p.score),
          toNum(p.rating_before),
          toNum(p.rating_after),
          toNum(p.rd_after),
          toNum(p.vol_after)
        )
    );
    statements.push(
      db
        .prepare("INSERT OR REPLACE INTO ratings_history (bot_id, match_id, rating, rd, vol, recorded_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(p.bot_id, matchId, toNum(p.rating_after), toNum(p.rd_after), toNum(p.vol_after), playedAt)
    );
  }

  statements.push(
    db
      .prepare("INSERT INTO ingest_log (game, match_id, ok, detail, received_at) VALUES (?, ?, 1, ?, ?)")
      .bind(tenant.game, matchId, `match: stored (smoke=${smoke}, source=${source})`, createdAt)
  );

  await db.batch(statements);
  invalidateReads(request, env, ctx, tenant, {
    matchId,
    seasonId: payload.season_id,
    botIds: payload.participants.map((p) => p.bot_id),
  });
  return jsonResponse({ ok: true, dedup: false, match_id: matchId, smoke: smoke === 1, participants: payload.participants.length });
}

// ---------------------------------------------------------------------------
// HTML rendering
// ---------------------------------------------------------------------------

function pageShell(title, bodyHtml) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — Thor Plane</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
         margin: 0; padding: 1rem; line-height: 1.45; }
  main { max-width: 880px; margin: 0 auto; }
  header h1 { font-size: 1.5rem; margin: 0.2rem 0; }
  header p.sub { margin: 0.2rem 0 1rem; opacity: 0.75; }
  nav a { display: inline-block; padding: 0.5rem 0.8rem; margin: 0 0.4rem 0.8rem 0;
          border: 1px solid currentColor; border-radius: 0.5rem; text-decoration: none; }
  h2 { font-size: 1.15rem; margin: 1.6rem 0 0.5rem; }
  .tablewrap { overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; min-width: 520px; }
  th, td { text-align: left; padding: 0.45rem 0.6rem; border-bottom: 1px solid rgba(128,128,128,0.35); vertical-align: top; }
  th { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em; opacity: 0.75; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.78rem; word-break: break-all; }
  .small { font-size: 0.85rem; opacity: 0.8; }
  .badge { display: inline-block; padding: 0.05rem 0.45rem; border-radius: 1rem;
           border: 1px solid currentColor; font-size: 0.75rem; }
  .badge.smoke { background: rgba(255, 170, 0, 0.18); }
  .card { border: 1px solid rgba(128,128,128,0.4); border-radius: 0.6rem; padding: 0.8rem 1rem; margin: 0.6rem 0; }
  .trust { border-left: 4px solid rgba(128,128,128,0.5); padding: 0.4rem 0.8rem; margin: 1rem 0; }
  a { color: inherit; }
  td a, .card a { text-decoration: underline; }
  footer { margin-top: 2.5rem; font-size: 0.8rem; opacity: 0.7; }
</style>
</head>
<body>
<main>
${bodyHtml}
<footer>Thor Plane · ratings computed on the Thor (Glicko-2) and published here · standings are verifiable: download a replay, re-simulate with the published sim version, check both hashes.</footer>
</main>
</body>
</html>`;
}

function standingsTable(standings, tenant) {
  if (standings.length === 0) return `<p class="small">No matches yet.</p>`;
  const rows = standings
    .map(
      (s, i) => `<tr>
        <td>${i + 1}</td>
        <td><a href="${tenant.htmlBase}/bots/${encodeURIComponent(s.bot_id)}">${esc(s.name)}</a><br><span class="mono small">${esc(s.bot_id)}</span></td>
        <td>${s.rating === null ? "—" : esc(Math.round(s.rating))}</td>
        <td>${s.rd === null ? "—" : esc(Math.round(s.rd))}</td>
        <td>${s.wins}</td>
        <td>${s.matches}</td>
        <td class="small">${esc(s.last_match_at ?? "—")}</td>
      </tr>`
    )
    .join("\n");
  return `<div class="tablewrap"><table>
    <thead><tr><th>#</th><th>Bot</th><th>Rating</th><th>RD</th><th>Wins</th><th>Matches</th><th>Last played</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

function matchCard(m, tenant) {
  const parts = (m.participants ?? [])
    .map(
      (p) =>
        `<a href="${tenant.htmlBase}/bots/${encodeURIComponent(p.bot_id)}">${esc(p.name)}</a> <span class="small">(v${esc(p.version)}${p.placement ? `, #${esc(p.placement)}` : ""})</span>`
    )
    .join(" vs ");
  const winner = (m.participants ?? []).find((p) => p.bot_id === m.winner_bot_id);
  return `<div class="card">
    <div><a href="${tenant.htmlBase}/matches/${encodeURIComponent(m.match_id)}"><strong>${esc(m.match_id)}</strong></a>
      ${m.smoke ? `<span class="badge smoke">smoke</span>` : ""}
      <span class="small">${esc(m.played_at)} · ${esc(m.map_or_scenario ?? "—")} · seed ${esc(m.seed ?? "—")}</span></div>
    <div>${parts || '<span class="small">participants unavailable</span>'}</div>
    <div class="small">Winner: ${winner ? esc(winner.name) : "draw / none"} · sim ${esc(m.sim_version)} · ruleset ${esc(m.ruleset_version)} · source ${esc(m.source)}</div>
    <div class="small"><a href="${tenant.htmlBase}/replays/${encodeURIComponent(m.match_id)}.jsonl">Download replay (.jsonl)</a>${m.replay_bytes ? ` · ${esc(m.replay_bytes)} bytes` : ""}</div>
    <div class="mono">replay_sha256: ${esc(m.replay_sha256)}</div>
    <div class="mono">final_state_hash: ${esc(m.final_state_hash)}</div>
  </div>`;
}

async function ladderPage(env, tenant) {
  const db = dbFor(env, tenant);
  const season = await headlineSeason(db, tenant);
  const sSeason = await smokeSeason(db, tenant);
  const standings = await getStandings(db, season.season_id, false);
  const smokeStandings = await getStandings(db, sSeason.season_id, true);
  const headlineMatches = await recentMatches(db, { smoke: false, limit: 20 });
  const smokeMatches = await recentMatches(db, { smoke: true, limit: 20 });

  const body = `
<header>
  <h1>${esc(tenant.displayName)} — ${esc(tenant.ladderLabel)}</h1>
  <p class="sub">Thor-posted results, published on the Thor Plane. Season: <strong>${esc(season.name)}</strong> (<span class="mono">${esc(season.season_id)}</span>, ruleset ${esc(season.ruleset_version)}).</p>
</header>
<nav>
  <a href="${tenant.htmlBase}/">Ladder</a>
  <a href="${tenant.apiBase}/ladder">Ladder JSON</a>
  <a href="${tenant.apiBase}/matches">Matches JSON</a>
  <a href="${tenant.apiBase}/stats">Stats JSON</a>
  <a href="/api/health">Plane health</a>
</nav>
<div class="trust">
  <strong>Verifiable standings.</strong> Every match below publishes its
  <span class="mono">replay_sha256</span> (SHA-256 of the exact replay bytes) and
  <span class="mono">final_state_hash</span> (simulator end-state hash), plus sim and
  ruleset versions. Download a replay, re-simulate, and check both hashes.
</div>

<h2>Headline standings</h2>
${standingsTable(standings, tenant)}

<h2>Recent matches</h2>
${headlineMatches.length ? headlineMatches.map((m) => matchCard(m, tenant)).join("\n") : '<p class="small">No headline matches yet. Results appear here as the Thor posts them.</p>'}

<h2>Smoke fixtures <span class="badge smoke">smoke</span></h2>
<p class="small">Test data only — smoke fixtures run in the separate smoke season
(<span class="mono">${esc(sSeason.season_id)}</span>) and are <strong>never counted</strong>
in the headline standings above. They exist to prove the ingest → publish path end to end.</p>
${smokeStandings.length ? standingsTable(smokeStandings, tenant) : '<p class="small">No smoke fixtures ingested yet.</p>'}
${smokeMatches.map((m) => matchCard(m, tenant)).join("\n")}
<p class="small">Generated ${esc(nowIso())} · environment ${esc(env.ENVIRONMENT ?? "production")}</p>`;

  return htmlResponse(pageShell(`${tenant.displayName} ladder`, body));
}

async function botPage(env, tenant, botId) {
  const db = dbFor(env, tenant);
  const bot = await db.prepare("SELECT * FROM bots WHERE bot_id = ?").bind(botId).first();
  if (!bot) {
    return htmlResponse(
      pageShell("Bot not found", `<header><h1>Bot not found</h1><p class="sub">No bot with id <span class="mono">${esc(botId)}</span>.</p></header><nav><a href="${tenant.htmlBase}/">Back to ladder</a></nav>`),
      404
    );
  }
  // Per-tenant extension table: Arena joins arena_bot_meta, Neon Brass
  // joins neon_pmar_traits. (Joining the other tenant's table would fail:
  // each DB carries only its own extension.)
  const isNeon = tenant.game === "neon-brass";
  const { results: versions } = await db
    .prepare(
      isNeon
        ? `SELECT bv.*, t.trait_hypotheses_json, t.mixture_weights_json, t.updated_at AS traits_updated_at
           FROM bot_versions bv LEFT JOIN neon_pmar_traits t ON t.bot_id = bv.bot_id AND t.version = bv.version
           WHERE bv.bot_id = ? ORDER BY bv.created_at ASC`
        : `SELECT bv.*, m.draft_style, m.smoke_status, m.smoke_seeds
           FROM bot_versions bv LEFT JOIN arena_bot_meta m ON m.bot_id = bv.bot_id AND m.version = bv.version
           WHERE bv.bot_id = ? ORDER BY bv.created_at ASC`
    )
    .bind(botId)
    .all();
  const { results: history } = await db
    .prepare("SELECT * FROM ratings_history WHERE bot_id = ? ORDER BY recorded_at DESC LIMIT 50")
    .bind(botId)
    .all();
  const { results: matches } = await db
    .prepare(
      `SELECT m.*, mp.placement, mp.score, mp.rating_before, mp.rating_after, mp.version
       FROM match_participants mp JOIN matches m ON m.match_id = mp.match_id
       WHERE mp.bot_id = ? ORDER BY m.played_at DESC LIMIT 50`
    )
    .bind(botId)
    .all();
  const latest = history[0];

  const truncJson = (v) => {
    if (v === null || v === undefined || v === "") return "—";
    const s = String(v);
    return s.length > 140 ? `${s.slice(0, 140)}…` : s;
  };
  const versionRows = versions
    .map(
      (v) =>
        isNeon
          ? `<tr><td>${esc(v.version)}</td><td class="mono">${esc(v.artifact_ref ?? "—")}</td>
        <td class="mono small">${esc(truncJson(v.trait_hypotheses_json))}</td><td class="mono small">${esc(truncJson(v.mixture_weights_json))}</td>
        <td class="small">${esc(v.traits_updated_at ?? v.created_at)}</td></tr>`
          : `<tr><td>${esc(v.version)}</td><td class="mono">${esc(v.artifact_ref ?? "—")}</td>
        <td>${esc(v.draft_style ?? "—")}</td><td>${esc(v.smoke_status ?? "—")}</td>
        <td class="small">${esc(v.created_at)}</td></tr>`
    )
    .join("\n");
  const historyRows = history
    .map(
      (h) => `<tr><td><a href="${tenant.htmlBase}/matches/${encodeURIComponent(h.match_id)}">${esc(h.match_id)}</a></td>
        <td>${h.rating === null ? "—" : esc(Math.round(h.rating))}</td>
        <td>${h.rd === null ? "—" : esc(Math.round(h.rd))}</td>
        <td>${h.vol === null ? "—" : esc(Number(h.vol).toFixed(3))}</td>
        <td class="small">${esc(h.recorded_at)}</td></tr>`
    )
    .join("\n");
  const matchRows = matches
    .map(
      (m) => `<tr><td><a href="${tenant.htmlBase}/matches/${encodeURIComponent(m.match_id)}">${esc(m.match_id)}</a> ${m.smoke ? '<span class="badge smoke">smoke</span>' : ""}</td>
        <td>${esc(m.placement ?? "—")}</td><td>${esc(m.score ?? "—")}</td>
        <td>${m.rating_before === null ? "—" : esc(Math.round(m.rating_before))} → ${m.rating_after === null ? "—" : esc(Math.round(m.rating_after))}</td>
        <td class="small">${esc(m.played_at)}</td>
        <td><a href="${tenant.htmlBase}/replays/${encodeURIComponent(m.match_id)}.jsonl">replay</a></td></tr>`
    )
    .join("\n");

  const body = `
<header>
  <h1>${esc(bot.name)}</h1>
  <p class="sub"><span class="mono">${esc(bot.bot_id)}</span> · status ${esc(bot.status)} · created ${esc(bot.created_at)}</p>
</header>
<nav><a href="${tenant.htmlBase}/">Back to ladder</a></nav>
<p>Author seat: <strong>${esc(bot.author_seat ?? "—")}</strong> · author model: <strong>${esc(bot.author_model ?? "—")}</strong>
${latest ? ` · current rating <strong>${esc(Math.round(latest.rating))}</strong> (RD ${esc(Math.round(latest.rd))})` : ""}</p>

<h2>Versions</h2>
<div class="tablewrap"><table><thead><tr><th>Version</th><th>Artifact</th><th>${isNeon ? "PM-AR trait hypotheses" : "Draft style"}</th><th>${isNeon ? "Mixture weights" : "Smoke status"}</th><th>${isNeon ? "Traits updated" : "Created"}</th></tr></thead>
<tbody>${versionRows || '<tr><td colspan="5" class="small">No versions recorded.</td></tr>'}</tbody></table></div>

<h2>Rating history</h2>
<div class="tablewrap"><table><thead><tr><th>Match</th><th>Rating</th><th>RD</th><th>Vol</th><th>Recorded</th></tr></thead>
<tbody>${historyRows || '<tr><td colspan="5" class="small">No rated matches yet.</td></tr>'}</tbody></table></div>

<h2>Matches</h2>
<div class="tablewrap"><table><thead><tr><th>Match</th><th>Place</th><th>Score</th><th>Rating</th><th>Played</th><th>Replay</th></tr></thead>
<tbody>${matchRows || '<tr><td colspan="6" class="small">No matches yet.</td></tr>'}</tbody></table></div>`;

  return htmlResponse(pageShell(bot.name, body));
}

async function matchPage(env, tenant, matchId) {
  const db = dbFor(env, tenant);
  const found = await getMatch(db, matchId);
  if (!found) {
    return htmlResponse(
      pageShell("Match not found", `<header><h1>Match not found</h1><p class="sub">No match with id <span class="mono">${esc(matchId)}</span>.</p></header><nav><a href="${tenant.htmlBase}/">Back to ladder</a></nav>`),
      404
    );
  }
  const { match: m, participants, replay } = found;
  const winner = participants.find((p) => p.bot_id === m.winner_bot_id);
  const partRows = participants
    .map(
      (p) => `<tr><td><a href="${tenant.htmlBase}/bots/${encodeURIComponent(p.bot_id)}">${esc(p.name)}</a><br><span class="mono small">${esc(p.bot_id)}</span></td>
        <td>${esc(p.version)}</td><td>${esc(p.placement ?? "—")}</td><td>${esc(p.score ?? "—")}</td>
        <td>${p.rating_before === null ? "—" : esc(Math.round(p.rating_before))} → ${p.rating_after === null ? "—" : esc(Math.round(p.rating_after))}</td>
        <td>${p.rd_after === null ? "—" : esc(Math.round(p.rd_after))}</td>
        <td>${p.vol_after === null ? "—" : esc(Number(p.vol_after).toFixed(3))}</td></tr>`
    )
    .join("\n");

  const body = `
<header>
  <h1>Match <span class="mono">${esc(m.match_id)}</span> ${m.smoke ? '<span class="badge smoke">smoke</span>' : ""}</h1>
  <p class="sub">${esc(m.played_at)} · season <span class="mono">${esc(m.season_id)}</span> · source ${esc(m.source)}</p>
</header>
<nav><a href="${tenant.htmlBase}/">Back to ladder</a> <a href="${tenant.apiBase}/matches/${encodeURIComponent(m.match_id)}">Match JSON</a></nav>
${m.smoke ? '<p><span class="badge smoke">smoke fixture</span> <span class="small">Test data — not counted in headline standings.</span></p>' : ""}
<p>Map/scenario: <strong>${esc(m.map_or_scenario ?? "—")}</strong> · seed <strong>${esc(m.seed ?? "—")}</strong> ·
sim <strong>${esc(m.sim_version)}</strong> · ruleset <strong>${esc(m.ruleset_version)}</strong> ·
winner: <strong>${winner ? esc(winner.name) : "draw / none"}</strong></p>

<h2>Verification</h2>
<div class="card">
  <div class="mono">replay_sha256: ${esc(m.replay_sha256)}</div>
  <div class="mono">final_state_hash: ${esc(m.final_state_hash)}</div>
  <div class="small">Replay: <a href="${tenant.htmlBase}/replays/${encodeURIComponent(m.match_id)}.jsonl">download .jsonl</a>${replay ? ` · ${esc(replay.bytes)} bytes · stored at <span class="mono">${esc(replay.r2_key)}</span>` : ""}</div>
  <p class="small">Re-simulate the replay with sim ${esc(m.sim_version)} / ruleset ${esc(m.ruleset_version)} and check both hashes.</p>
</div>

<h2>Participants</h2>
<div class="tablewrap"><table><thead><tr><th>Bot</th><th>Version</th><th>Place</th><th>Score</th><th>Rating</th><th>RD</th><th>Vol</th></tr></thead>
<tbody>${partRows}</tbody></table></div>`;

  return htmlResponse(pageShell(`Match ${m.match_id}`, body));
}

// ---------------------------------------------------------------------------
// JSON API handlers
// ---------------------------------------------------------------------------

async function ladderApi(env, tenant, url) {
  const db = dbFor(env, tenant);
  const requested = url.searchParams.get("season");
  let season;
  if (requested) {
    season = await db.prepare("SELECT * FROM seasons WHERE season_id = ? AND game = ?").bind(requested, tenant.game).first();
    if (!season) return jsonResponse({ ok: false, error: "unknown season", season_id: requested }, 404);
  } else {
    season = await headlineSeason(db, tenant);
  }
  const includeSmoke = season.season_id.includes("smoke");
  const standings = await getStandings(db, season.season_id, includeSmoke);
  return jsonResponse({
    ok: true,
    game: tenant.game,
    season: { season_id: season.season_id, name: season.name, ruleset_version: season.ruleset_version, smoke: includeSmoke },
    generated_at: nowIso(),
    standings,
  });
}

// GET /api/<game>/matches — recent matches, newest first (maintenance
// round 1, 2026-12-19). Tenant-generic: same shape for every game so
// shells (e.g. the Neon Brass spectate PWA) can render a match browser
// without a deploy-time data bundle. Smoke fixtures are excluded unless
// ?include_smoke=1; ?season= filters to one season (404 if unknown);
// ?limit= defaults to 20 and clamps to 1..100.
async function matchesListApi(env, tenant, url) {
  const db = dbFor(env, tenant);
  const rawLimit = url.searchParams.get("limit");
  let limit = rawLimit === null ? 20 : toInt(rawLimit);
  if (limit === null) limit = 20;
  limit = Math.min(100, Math.max(1, limit));
  const includeSmoke = ["1", "true"].includes((url.searchParams.get("include_smoke") ?? "").toLowerCase());
  const seasonFilter = url.searchParams.get("season");
  if (seasonFilter) {
    const season = await db
      .prepare("SELECT season_id FROM seasons WHERE season_id = ? AND game = ?")
      .bind(seasonFilter, tenant.game)
      .first();
    if (!season) return jsonResponse({ ok: false, error: "unknown season", season_id: seasonFilter }, 404);
  }
  const clauses = [];
  const binds = [];
  if (!includeSmoke) clauses.push("m.smoke = 0");
  if (seasonFilter) {
    clauses.push("m.season_id = ?");
    binds.push(seasonFilter);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const { results: matches } = await db
    .prepare(
      `SELECT m.match_id, m.season_id, m.played_at, m.created_at, m.map_or_scenario, m.seed,
              m.sim_version, m.ruleset_version, m.winner_bot_id, m.replay_sha256,
              m.final_state_hash, m.source, m.smoke, r.bytes AS replay_bytes
       FROM matches m LEFT JOIN replays r ON r.match_id = m.match_id
       ${where}
       ORDER BY m.played_at DESC, m.created_at DESC, m.match_id DESC
       LIMIT ?`
    )
    .bind(...binds, limit)
    .all();
  // Participants for the whole page in one query (placement order).
  const byMatch = new Map();
  if (matches.length) {
    const placeholders = matches.map(() => "?").join(",");
    const { results: parts } = await db
      .prepare(
        `SELECT mp.match_id, mp.bot_id, mp.version, mp.placement, mp.score, mp.rating_after, b.name
         FROM match_participants mp JOIN bots b ON b.bot_id = mp.bot_id
         WHERE mp.match_id IN (${placeholders})
         ORDER BY mp.placement ASC`
      )
      .bind(...matches.map((m) => m.match_id))
      .all();
    for (const p of parts) {
      if (!byMatch.has(p.match_id)) byMatch.set(p.match_id, []);
      byMatch.get(p.match_id).push(p);
    }
  }
  const out = matches.map((m) => {
    const participants = (byMatch.get(m.match_id) ?? []).map((p) => ({
      bot_id: p.bot_id,
      name: p.name,
      version: p.version,
      placement: p.placement,
      score: p.score,
      rating_after: p.rating_after,
    }));
    return {
      match_id: m.match_id,
      season_id: m.season_id,
      played_at: m.played_at,
      created_at: m.created_at,
      map_family: m.map_or_scenario,
      seed: m.seed,
      sim_version: m.sim_version,
      ruleset_version: m.ruleset_version,
      winner_bot_id: m.winner_bot_id,
      bot_a: participants[0]?.bot_id ?? null,
      bot_b: participants[1]?.bot_id ?? null,
      participants,
      replay_sha256: m.replay_sha256,
      final_state_hash: m.final_state_hash,
      replay_bytes: m.replay_bytes,
      replay_url: `${tenant.htmlBase}/replays/${encodeURIComponent(m.match_id)}.jsonl`,
      source: m.source,
      smoke: m.smoke === 1,
      headline: m.smoke !== 1,
    };
  });
  return jsonResponse({
    ok: true,
    game: tenant.game,
    count: out.length,
    limit,
    season: seasonFilter ?? null,
    include_smoke: includeSmoke,
    generated_at: nowIso(),
    matches: out,
  });
}

async function matchApi(env, tenant, matchId) {
  const db = dbFor(env, tenant);
  const found = await getMatch(db, matchId);
  if (!found) return jsonResponse({ ok: false, error: "match not found", match_id: matchId }, 404);
  const { match: m, participants, replay } = found;
  return jsonResponse({
    ok: true,
    game: tenant.game,
    match: {
      match_id: m.match_id,
      season_id: m.season_id,
      played_at: m.played_at,
      map_or_scenario: m.map_or_scenario,
      seed: m.seed,
      sim_version: m.sim_version,
      ruleset_version: m.ruleset_version,
      winner_bot_id: m.winner_bot_id,
      replay_sha256: m.replay_sha256,
      final_state_hash: m.final_state_hash,
      source: m.source,
      smoke: m.smoke === 1,
      created_at: m.created_at,
    },
    participants: participants.map((p) => ({
      bot_id: p.bot_id,
      name: p.name,
      version: p.version,
      author_seat: p.author_seat,
      author_model: p.author_model,
      placement: p.placement,
      score: p.score,
      rating_before: p.rating_before,
      rating_after: p.rating_after,
      rd_after: p.rd_after,
      vol_after: p.vol_after,
    })),
    replay: replay
      ? {
          r2_key: replay.r2_key,
          sha256: replay.sha256,
          bytes: replay.bytes,
          uploaded_at: replay.uploaded_at,
          download_url: `${tenant.htmlBase}/replays/${encodeURIComponent(m.match_id)}.jsonl`,
        }
      : null,
  });
}

async function statsApi(env, tenant) {
  const db = dbFor(env, tenant);
  const one = async (sql, ...binds) => {
    const row = await db.prepare(sql).bind(...binds).first();
    return row?.n ?? 0;
  };
  const [bots, matches, matchesSmoke, replays, seasons, ingestOk, ingestFail] = await Promise.all([
    one("SELECT COUNT(*) AS n FROM bots"),
    one("SELECT COUNT(*) AS n FROM matches"),
    one("SELECT COUNT(*) AS n FROM matches WHERE smoke = 1"),
    one("SELECT COUNT(*) AS n FROM replays"),
    one("SELECT COUNT(*) AS n FROM seasons"),
    one("SELECT COUNT(*) AS n FROM ingest_log WHERE ok = 1"),
    one("SELECT COUNT(*) AS n FROM ingest_log WHERE ok = 0"),
  ]);
  return jsonResponse({
    ok: true,
    game: tenant.game,
    bots,
    matches,
    matches_smoke: matchesSmoke,
    matches_headline: matches - matchesSmoke,
    replays,
    seasons,
    ingest_ok: ingestOk,
    ingest_fail: ingestFail,
  });
}

async function healthApi(env) {
  const tenants = [];
  let allOk = true;
  for (const t of Object.values(TENANTS)) {
    let dbStatus = "unbound";
    const db = env[t.dbBinding];
    if (db) {
      try {
        await db.prepare("SELECT 1 AS n").first();
        dbStatus = "ok";
      } catch {
        dbStatus = "unreachable";
      }
    }
    if (t.enabled && dbStatus !== "ok") allOk = false;
    tenants.push({
      game: t.game,
      display_name: t.displayName,
      enabled: t.enabled,
      html_base: t.htmlBase,
      api_base: t.apiBase,
      db: dbStatus,
      ingest_secret_configured: Boolean(env[t.secretBinding]),
    });
  }
  const byGame = Object.fromEntries(tenants.map((t) => [t.game, t.db]));
  return jsonResponse(
    {
      ok: allOk,
      service: "thor-plane",
      environment: env.ENVIRONMENT ?? "production",
      tenants,
      arena_db: byGame["arena"] ?? "unbound",
      neon_db: byGame["neon-brass"] ?? "unbound",
      time: nowIso(),
    },
    allOk ? 200 : 503
  );
}

async function replayDownload(env, tenant, matchId) {
  const db = dbFor(env, tenant);
  const replay = await db.prepare("SELECT * FROM replays WHERE match_id = ?").bind(matchId).first();
  const key = replay?.r2_key ?? `${tenant.r2ReplayPrefix}${matchId}.jsonl`;
  const obj = await env.REPLAYS.get(key);
  if (!obj) return jsonResponse({ ok: false, error: "replay not found", match_id: matchId }, 404);
  const sha = replay?.sha256 ?? obj.customMetadata?.sha256 ?? "";
  const headers = new Headers();
  headers.set("content-type", "application/x-ndjson");
  if (sha) headers.set("x-replay-sha256", sha);
  headers.set("content-disposition", `attachment; filename="${matchId}.jsonl"`);
  if (obj.size !== undefined) headers.set("content-length", String(obj.size));
  headers.set("x-replay-match-id", matchId);
  return new Response(obj.body, { status: 200, headers });
}

// ---------------------------------------------------------------------------
// Read cache (maintenance round 1 CPU trim)
//
// Page renders are the plane's CPU tail (standings fold + HTML build:
// p99 ~36 ms measured 2026-12-20, vs ingest p99 10-14 ms). Public reads
// change only when the Thor posts, so GET responses for ladder/match/
// stats surfaces are cached in KV (THOR_PLANE_KV, 60 s TTL — KV's
// minimum; cross-colo, unlike the per-colo Cache API, which measured
// near-useless from a colo-rotating client). Repeat reads then cost a
// KV get instead of D1 folds + rendering. Ingest deletes the tenant's
// main read keys (KV deletes propagate in seconds; unlisted query
// variants converge within the TTL). Ingest, health, and replay
// downloads are never cached.
// ---------------------------------------------------------------------------

const READ_CACHE_FRESH_MS = 30_000; // serve as HIT below this age
const READ_CACHE_TTL = 300; // KV expiration; stale entries refresh in background

function readCacheKey(url) {
  return `readcache:${url.pathname}${url.search}`;
}

async function storeReadCache(kv, key, res) {
  const body = await res.clone().text();
  await kv
    .put(
      key,
      JSON.stringify({
        contentType: res.headers.get("content-type") ?? "text/plain",
        body,
        storedAt: Date.now(),
      }),
      { expirationTtl: READ_CACHE_TTL }
    )
    .catch(() => {});
}

async function cachedRead(request, env, ctx, producer) {
  const kv = env.THOR_PLANE_KV;
  const key = readCacheKey(new URL(request.url));
  if (kv) {
    const hit = await kv.get(key, "json").catch(() => null);
    if (hit && typeof hit.body === "string") {
      const age = Date.now() - (hit.storedAt ?? 0);
      if (age > READ_CACHE_FRESH_MS) {
        // Stale-while-revalidate: serve the stale body now, refresh in
        // the background so no reader pays the render tail.
        ctx.waitUntil(
          (async () => {
            const fresh = await producer();
            if (fresh.status === 200) await storeReadCache(kv, key, fresh);
          })()
        );
      }
      return new Response(hit.body, {
        status: 200,
        headers: { "content-type": hit.contentType, "x-plane-cache": age > READ_CACHE_FRESH_MS ? "HIT-STALE" : "HIT" },
      });
    }
  }
  const res = await producer();
  if (kv && res.status === 200) ctx.waitUntil(storeReadCache(kv, key, res));
  const out = new Response(res.body, res);
  out.headers.set("x-plane-cache", "MISS");
  return out;
}

// Best-effort invalidation after a successful ingest: delete the main
// read surfaces for this tenant. Fire-and-forget via waitUntil; never
// blocks the ingest response.
function invalidateReads(request, env, ctx, tenant, { matchId, seasonId, botIds } = {}) {
  const kv = env.THOR_PLANE_KV;
  if (!kv) return;
  const paths = [
    `${tenant.htmlBase}/`,
    `${tenant.apiBase}/ladder`,
    `${tenant.apiBase}/stats`,
    `${tenant.apiBase}/matches`,
    `${tenant.apiBase}/matches?include_smoke=1`,
  ];
  if (seasonId) {
    paths.push(`${tenant.apiBase}/ladder?season=${encodeURIComponent(seasonId)}`);
    paths.push(`${tenant.apiBase}/matches?season=${encodeURIComponent(seasonId)}`);
    paths.push(`${tenant.apiBase}/matches?season=${encodeURIComponent(seasonId)}&include_smoke=1`);
  }
  if (matchId) {
    paths.push(`${tenant.htmlBase}/matches/${encodeURIComponent(matchId)}`);
    paths.push(`${tenant.apiBase}/matches/${encodeURIComponent(matchId)}`);
  }
  for (const botId of botIds ?? []) {
    paths.push(`${tenant.htmlBase}/bots/${encodeURIComponent(botId)}`);
  }
  ctx.waitUntil(Promise.all(paths.map((p) => kv.delete(`readcache:${p}`).catch(() => {}))));
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

function tenantDisabledResponse(tenant) {
  return jsonResponse(
    {
      ok: false,
      error: "tenant_not_onboarded",
      tenant: tenant.game,
      display_name: tenant.displayName,
      onboarding: TENANT_ONBOARDING,
    },
    501
  );
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();
    const segments = path.split("/").filter((s) => s !== "").map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });

    try {
      if (path === "/" && method === "GET") {
        return Response.redirect(new URL("/arena/", url).toString(), 302);
      }

      // Plane-level health.
      if (path === "/api/health") {
        if (method !== "GET") return jsonResponse({ ok: false, error: "method not allowed" }, 405);
        return healthApi(env);
      }

      // Tenant routing: /<game>/... and /api/<game>/...
      let tenant = null;
      let rest = [];
      let isApi = false;
      if (segments[0] === "api" && segments[1] && TENANTS[segments[1]]) {
        tenant = TENANTS[segments[1]];
        rest = segments.slice(2);
        isApi = true;
      } else if (segments[0] && TENANTS[segments[0]]) {
        tenant = TENANTS[segments[0]];
        rest = segments.slice(1);
      }

      if (!tenant) {
        return path.startsWith("/api/")
          ? jsonResponse({ ok: false, error: "not found", path }, 404)
          : htmlResponse(pageShell("Not found", `<header><h1>Not found</h1><p class="sub">Nothing at <span class="mono">${esc(path)}</span>.</p></header><nav><a href="/arena/">Thor Arena ladder</a></nav>`), 404);
      }

      if (!tenant.enabled) return tenantDisabledResponse(tenant);

      if (isApi) {
        // POST /api/<game>/ingest/replay/:match_id
        if (rest[0] === "ingest" && rest[1] === "replay" && rest[2]) {
          if (method !== "POST") return jsonResponse({ ok: false, error: "method not allowed" }, 405);
          return ingestReplay(request, env, ctx, tenant, rest[2]);
        }
        // POST /api/<game>/ingest/match
        if (rest[0] === "ingest" && rest[1] === "match" && rest.length === 2) {
          if (method !== "POST") return jsonResponse({ ok: false, error: "method not allowed" }, 405);
          return ingestMatch(request, env, ctx, tenant);
        }
        if (rest[0] === "ladder" && rest.length === 1) {
          if (method !== "GET") return jsonResponse({ ok: false, error: "method not allowed" }, 405);
          return cachedRead(request, env, ctx, () => ladderApi(env, tenant, url));
        }
        if (rest[0] === "matches" && rest.length === 1) {
          if (method !== "GET") return jsonResponse({ ok: false, error: "method not allowed" }, 405);
          return cachedRead(request, env, ctx, () => matchesListApi(env, tenant, url));
        }
        if (rest[0] === "matches" && rest[1]) {
          if (method !== "GET") return jsonResponse({ ok: false, error: "method not allowed" }, 405);
          return cachedRead(request, env, ctx, () => matchApi(env, tenant, rest[1]));
        }
        if (rest[0] === "stats" && rest.length === 1) {
          if (method !== "GET") return jsonResponse({ ok: false, error: "method not allowed" }, 405);
          return cachedRead(request, env, ctx, () => statsApi(env, tenant));
        }
        return jsonResponse({ ok: false, error: "not found", path }, 404);
      }

      // HTML tenant routes.
      if (method !== "GET") return jsonResponse({ ok: false, error: "method not allowed" }, 405);
      if (rest.length === 0) return cachedRead(request, env, ctx, () => ladderPage(env, tenant));
      if (rest[0] === "bots" && rest[1]) return cachedRead(request, env, ctx, () => botPage(env, tenant, rest[1]));
      if (rest[0] === "matches" && rest[1]) return cachedRead(request, env, ctx, () => matchPage(env, tenant, rest[1]));
      if (rest[0] === "replays" && rest[1]) {
        const file = rest[1];
        const matchId = file.endsWith(".jsonl") ? file.slice(0, -".jsonl".length) : file;
        return replayDownload(env, tenant, matchId);
      }
      return htmlResponse(
        pageShell("Not found", `<header><h1>Not found</h1><p class="sub">Nothing at <span class="mono">${esc(path)}</span>.</p></header><nav><a href="${tenant.htmlBase}/">Back to ladder</a></nav>`),
        404
      );
    } catch (err) {
      // Never echo request headers (Authorization) into logs or responses.
      console.error("thor-plane error", method, path, err?.message ?? "unknown");
      return jsonResponse({ ok: false, error: "internal error" }, 500);
    }
  },
};
