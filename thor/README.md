# Thor poster — install & operation

`post-result.mjs` is the Thor-side poster for the Thor Plane (one
Cloudflare Worker, two tenants: `arena` + `neon-brass`; contract in
`../CONTRACT.md`). After each match it posts the replay JSONL and then
the match result JSON to the Worker's ingest routes, so the public
ladder on Cloudflare stays a verifiable projection of what the Thor
actually played (every record carries `replay_sha256` +
`final_state_hash`).

- Node >= 20, zero dependencies, single file.
- Exit codes: `0` posted, `2` spooled for later retry (transient
  failure), `1` hard fail (bad input/config, 4xx — needs a human or a
  code fix, spooling would not help).
- The ingest secret is never printed or logged.

## Files

| file | what |
|---|---|
| `post-result.mjs` | the poster (CLI below) |
| `gen-fixture.mjs` | regenerates the deterministic smoke fixture |
| `fixtures/smoke-result.json`, `fixtures/smoke-replay.jsonl` | smoke match used for the first live POST test |
| `test-poster.mjs` | local proof against a stub Worker (evidence in `../evidence/thor-poster-test.*`) |
| `export-results.mjs` / `export-and-post.mjs` | base-server → CONTRACT exporter + sync driver (see `EXPORTER.md`) |
| `test-exporter.mjs` | exporter proof vs real match data (evidence in `../evidence/export-test.*`) |
| `systemd/thor-arena-poster-flush.service` / `.timer` | spool-flush units (templates) |
| `systemd/thor-arena-export.service` / `.path` / `.timer` | export+post sync units (templates) |

## Install on the Thor

Prerequisite: the `thor-plane` Worker is live and you have its URL and
the ingest secret (Workers secret `INGEST_SECRET`). Until Cloudflare
auth is restored, install can wait — the booked slot rebooks.

Node note (probe-verified 2026-12-19): the Thor's system `node` is
v18.19.1; use the nvm Node v24.22.2 the arena service itself uses:
`/home/caseydigennaro/.nvm/versions/node/v24.22.2/bin/node`.

From the Muse VM (copies this directory to `~/thor-arena-poster/`):

```sh
ssh -F ~/workspace/ssh/thor.config thor 'mkdir -p ~/thor-arena-poster'
scp -F ~/workspace/ssh/thor.config \
  ~/workspace/thor-arena-cloudflare/thor/post-result.mjs \
  ~/workspace/thor-arena-cloudflare/thor/gen-fixture.mjs \
  ~/workspace/thor-arena-cloudflare/thor/test-poster.mjs \
  ~/workspace/thor-arena-cloudflare/thor/README.md \
  thor:~/thor-arena-poster/
scp -F ~/workspace/ssh/thor.config -r \
  ~/workspace/thor-arena-cloudflare/thor/fixtures \
  ~/workspace/thor-arena-cloudflare/thor/systemd \
  thor:~/thor-arena-poster/
```

Create the env file on the Thor (fill in the real URL + secret at the
desk; the secret never goes in a repo, chat, or log):

```sh
ssh -F ~/workspace/ssh/thor.config thor
mkdir -p ~/.config/thor-arena
cat > ~/.config/thor-arena/poster.env <<'EOF'
ARENA_CF_URL=https://thor-plane.<account>.workers.dev
ARENA_INGEST_SECRET=<the Worker INGEST_SECRET value>
ARENA_GAME=arena
EOF
chmod 600 ~/.config/thor-arena/poster.env
```

Verify locally on the Thor before any live post:

```sh
cd ~/thor-arena-poster
NODE=/home/caseydigennaro/.nvm/versions/node/v24.22.2/bin/node
$NODE test-poster.mjs        # stub proof, 24 checks, no network beyond localhost
$NODE post-result.mjs --dry-run fixtures/smoke-result.json fixtures/smoke-replay.jsonl
```

## First live POST test (the booked slot's job)

Post the smoke fixture (season `arena-s0-smoke`, `smoke=true` — it is
labeled as a fixture on every public surface and never counts in
headline standings), then verify the public record end to end:

```sh
cd ~/thor-arena-poster
NODE=/home/caseydigennaro/.nvm/versions/node/v24.22.2/bin/node
$NODE post-result.mjs fixtures/smoke-result.json fixtures/smoke-replay.jsonl
echo "exit=$?"   # expect 0

# verify: match record + replay bytes + hashes
curl -s https://thor-plane.<account>.workers.dev/api/arena/matches/arena-smoke-0001
curl -s https://thor-plane.<account>.workers.dev/arena/replays/arena-smoke-0001.jsonl \
  | sha256sum    # expect 7bd8487261d64ce16e4143a570c5dbcedd4410c1772454d46bf613c7a07e462e
```

Re-posting the same fixture is safe: ingest is idempotent on
`match_id` + hash (dedup returns 200).

## Spool flush (systemd user units)

Transient failures (Worker 5xx, network) spool to
`~/.local/state/thor-arena/spool/<match_id>/` and the poster exits 2.
A timer retries them every 5 minutes. Install the templates:

```sh
mkdir -p ~/.config/systemd/user
cp ~/thor-arena-poster/systemd/thor-arena-poster-flush.service ~/.config/systemd/user/
cp ~/thor-arena-poster/systemd/thor-arena-poster-flush.timer   ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now thor-arena-poster-flush.timer
systemctl --user list-timers | grep thor-arena-poster
```

The service runs `post-result.mjs --flush-spool` with the nvm Node
path (systemd user units do not load nvm). Exit 2 from a flush just
means "still spooled, will retry"; exit 1 leaves the entry in the
spool for inspection (`error.json` says why).

Optional path unit (flush promptly when a spool entry appears, instead
of waiting for the timer): watch `~/.local/state/thor-arena/spool`
with `PathModified=` pointing at the flush service. The 5-minute
timer is sufficient for slice 1; add the path unit only if spool
latency ever matters.

## How the ladder server should call it

The base arena build (probe-verified 2026-12-19) runs as
`thor-arena.service` on port 8250, code in `~/thor-arena`, data in
`~/thor-arena-data/` (`db.json`, `replays/<match_id>.jsonl`,
`states/`). Integration seam: **after a match completes and ratings
are computed**, the server (or a thin adapter reading `db.json`)
writes one CONTRACT-shaped result JSON per match and invokes the
poster fire-and-forget. The poster must never block the ladder:

1. Write the result JSON (shape in `../CONTRACT.md`:
   `match_id, season_id, played_at, map_family, seed, sim_version,
   ruleset_version, winner_bot_id, final_state_hash, replay_sha256,
   source: "thor", smoke, participants[{bot_id, name, version,
   author_seat, author_model, placement, score, rating_before,
   rating_after, rd_after, vol_after}]`) to e.g.
   `~/thor-arena-data/outbox/<match_id>.json`. Glicko fields come from
   the server's own rating update — the Thor is the single rating
   authority; the Worker never recomputes. `replay_sha256` may be
   omitted or stale: the poster recomputes it from the replay bytes
   and sends the computed value.
2. Spawn the poster detached, log the exit code, move on:

```js
import { spawn } from 'node:child_process';

function postToPlane(matchId) {
  const node = '/home/caseydigennaro/.nvm/versions/node/v24.22.2/bin/node';
  const child = spawn(node, [
    '/home/caseydigennaro/thor-arena-poster/post-result.mjs',
    `/home/caseydigennaro/thor-arena-data/outbox/${matchId}.json`,
    `/home/caseydigennaro/thor-arena-data/replays/${matchId}.jsonl`,
  ], { detached: true, stdio: 'ignore' });
  child.on('exit', (code) => {
    // 0 posted · 2 spooled (timer will flush) · 1 hard fail (log it)
    console.log(`poster ${matchId}: exit ${code}`);
  });
  child.unref();
}
```

Match IDs: the base server names replays `m_<hex>.jsonl`; the
`match_id` in the result JSON must be that same id (without the
extension) so replay and match posts line up. Bot ids must be
namespaced slugs (`arena:<slug>`) per the contract's identity pattern.

## Neon Brass reuse

Same poster, second tenant — no code change:

```sh
mkdir -p ~/.config/neon-brass
cat > ~/.config/neon-brass/poster.env <<'EOF'
ARENA_CF_URL=https://thor-plane.<account>.workers.dev
ARENA_INGEST_SECRET=<same plane ingest secret>
ARENA_GAME=neon-brass
EOF
chmod 600 ~/.config/neon-brass/poster.env

THOR_POSTER_ENV_FILE=~/.config/neon-brass/poster.env \
THOR_POSTER_SPOOL_DIR=~/.local/state/neon-brass/spool \
  $NODE ~/thor-arena-poster/post-result.mjs <result.json> <replay.jsonl>
```

Payload shapes are identical (contract slice 1b): `map_family`
carries the scenario name, participants carry PM-AR version refs in
`version`, ratings are whatever the Neon Brass league computed. Give
Neon Brass its own flush timer copy (`neon-brass-poster-flush.*`)
pointing at its env/spool so the two tenants' retries never mix.

## Configuration reference

| var | default | meaning |
|---|---|---|
| `ARENA_CF_URL` | — (required) | Worker base URL, no path |
| `ARENA_INGEST_SECRET` | — (required) | bearer secret for ingest |
| `ARENA_GAME` | `arena` | tenant slug (`arena` / `neon-brass`) |
| `THOR_POSTER_ENV_FILE` | `~/.config/thor-arena/poster.env` | env file path |
| `THOR_POSTER_SPOOL_DIR` | `~/.local/state/thor-arena/spool` | spool directory |
| `THOR_POSTER_BACKOFF_MS` | `500` | base retry backoff (3 attempts, doubling) |
| `THOR_POSTER_TIMEOUT_MS` | `15000` | per-request timeout |

Process env overrides the env file. `--dry-run` prints both requests
with the secret redacted and sends nothing; it works without config
so shapes can be inspected before the Worker exists.
