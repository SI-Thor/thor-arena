-- Thor Plane core schema, slice 1b (Neon Brass database: neon-brass-db).
-- Same core tables + conventions as migrations/0001_init.sql (Arena), with
-- the Neon Brass extension table swapped in: neon_pmar_traits instead of
-- arena_bot_meta (PLANE-CONTRACT.md "Bot identity").
--
-- Conventions:
--   * Ratings are computed by the Thor (Glicko-2, single authority) and
--     posted; the Worker stores and publishes, never recomputes.
--   * matches.smoke = 1 rows are test fixtures: labeled on every public
--     surface, never counted in headline standings (separate smoke season).
--   * Every match publishes replay_sha256 + final_state_hash so standings
--     are verifiable by re-simulation, not merely asserted.
--   * neon_pmar_traits is the cross-device source of truth for PM-AR bot
--     trait state; the Thor syncs its local store against D1.
--
-- Idempotent-ish: CREATE TABLE IF NOT EXISTS + INSERT OR IGNORE seeds, so
-- re-applying by hand is safe. Wrangler migrations also track applied files.

CREATE TABLE IF NOT EXISTS seasons (
  season_id       TEXT PRIMARY KEY,
  game            TEXT NOT NULL,
  name            TEXT NOT NULL,
  ruleset_version TEXT NOT NULL,
  started_at      TEXT NOT NULL,
  ended_at        TEXT
);

CREATE TABLE IF NOT EXISTS bots (
  bot_id       TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  author_seat  TEXT,
  author_model TEXT,
  created_at   TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS bot_versions (
  bot_id       TEXT NOT NULL,
  version      TEXT NOT NULL,
  artifact_ref TEXT,
  created_at   TEXT NOT NULL,
  notes        TEXT,
  PRIMARY KEY (bot_id, version)
);

CREATE TABLE IF NOT EXISTS matches (
  match_id         TEXT PRIMARY KEY,
  season_id        TEXT NOT NULL,
  played_at        TEXT NOT NULL,
  map_or_scenario  TEXT,
  seed             INTEGER,
  sim_version      TEXT NOT NULL,
  ruleset_version  TEXT NOT NULL,
  winner_bot_id    TEXT,
  replay_sha256    TEXT NOT NULL,
  final_state_hash TEXT NOT NULL,
  replay_key       TEXT NOT NULL,
  source           TEXT NOT NULL,
  smoke            INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS match_participants (
  match_id      TEXT NOT NULL,
  bot_id        TEXT NOT NULL,
  version       TEXT NOT NULL,
  placement     INTEGER,
  score         REAL,
  rating_before REAL,
  rating_after  REAL,
  rd_after      REAL,
  vol_after     REAL,
  PRIMARY KEY (match_id, bot_id)
);

CREATE TABLE IF NOT EXISTS ratings_history (
  bot_id      TEXT NOT NULL,
  match_id    TEXT NOT NULL,
  rating      REAL,
  rd          REAL,
  vol         REAL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (bot_id, match_id)
);

CREATE TABLE IF NOT EXISTS replays (
  match_id    TEXT PRIMARY KEY,
  r2_key      TEXT NOT NULL,
  sha256      TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  uploaded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ingest_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  game        TEXT NOT NULL,
  match_id    TEXT,
  ok          INTEGER NOT NULL,
  detail      TEXT,
  received_at TEXT NOT NULL
);

-- Neon Brass extension (PLANE-CONTRACT.md "Bot identity"): PM-AR trait
-- state per bot version — hypothesis set + strategy-mixture weights as JSON.
CREATE TABLE IF NOT EXISTS neon_pmar_traits (
  bot_id                TEXT NOT NULL,
  version               TEXT NOT NULL,
  trait_hypotheses_json TEXT,
  mixture_weights_json  TEXT,
  updated_at            TEXT NOT NULL,
  PRIMARY KEY (bot_id, version)
);

CREATE INDEX IF NOT EXISTS idx_matches_season ON matches (season_id, smoke, played_at);
CREATE INDEX IF NOT EXISTS idx_participants_bot ON match_participants (bot_id);
CREATE INDEX IF NOT EXISTS idx_ratings_bot ON ratings_history (bot_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_ingest_match ON ingest_log (match_id);

-- Seed seasons: the smoke season holds test fixtures only and is excluded
-- from headline standings; neon-s1 is the first headline season. The
-- Worker treats "current headline season" as the most recently started
-- neon-brass season whose id does not contain 'smoke' and that has not
-- ended. The Neon Brass lane may supersede neon-s1 by inserting its own
-- season row (later started_at) — matches always carry their own
-- ruleset_version, so the seed ruleset label is display-only.
INSERT OR IGNORE INTO seasons (season_id, game, name, ruleset_version, started_at, ended_at)
VALUES ('neon-s0-smoke', 'neon-brass', 'Smoke fixtures (test data)', 'neon-rules-0', '2026-12-19T00:00:00Z', NULL);

INSERT OR IGNORE INTO seasons (season_id, game, name, ruleset_version, started_at, ended_at)
VALUES ('neon-s1', 'neon-brass', 'Season 1', 'neon-rules-1', '2026-12-19T00:00:00Z', NULL);
