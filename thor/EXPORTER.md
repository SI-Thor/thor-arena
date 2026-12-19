# Thor Arena result exporter — base ladder → Thor Plane

`export-results.mjs` is the missing seam between the base Thor Arena
ladder server (`~/thor-arena`, data in `~/thor-arena-data/`) and the Thor
Plane poster (`post-result.mjs`). It reads the base server's `db.json` +
`replays/` and emits one CONTRACT-shaped result JSON per match
(`../CONTRACT.md`), so real matches post to the Cloudflare plane the
moment the Worker is live. `export-and-post.mjs` drives exporter + poster
in one idempotent sync. Schema evidence and the full field audit:
`../evidence/export-schema.md`; test evidence: `../evidence/export-test.*`
(22/22 checks, real 18-match batch).

- Node >= 20, zero dependencies.
- Read-only against the data dir; never reads `db.accounts`.
- Exit codes — exporter: `0` all exported · `2` partial (missing/corrupt
  replay, see report) · `1` hard fail. Driver: `0` all posted · `2` some
  pending (poster spool) · `1` hard fail.

## Files

| file | what |
|---|---|
| `export-results.mjs` | exporter CLI (below) |
| `export-and-post.mjs` | sync driver: export, then post unposted matches |
| `test-exporter.mjs` | proof vs real copied data + stub Worker (evidence in `../evidence/export-test.*`) |
| `systemd/thor-arena-export.{service,path,timer}` | install templates (path unit watches `db.json`) |

## Exporter CLI

```sh
node export-results.mjs --data-dir <dir> --out <outbox-dir> \
    [--state <posted.json>] [--only-unposted] \
    [--sim-version <v>] [--season <season_id>] [--report <file>]
```

Outputs in the outbox: `<match_id>.result.json` per match,
`manifest.json` (`[{match_id, result_file, replay_file, replay_sha256}]`,
`replay_file` absolute), and `export-report.json` (counts, Glicko
verification result, per-match derived-field ledger, warnings/errors).
`--state` tracks exported `match_id → {replay_sha256, result_sha256}`;
unchanged matches are never rewritten, and `--only-unposted` skips
anything already in the state file.

## Mapping (base → CONTRACT)

| CONTRACT field | source | derivation |
|---|---|---|
| `match_id` | `matches[id].id` | verbatim `m_<hex>` |
| `season_id` | replay header `rules` | `t<major>.x` → `arena-s<major>` (`t1.0.0` → `arena-s1`, Season 1 "Foundry"); `--season` overrides |
| `played_at` | `matches[id].at` | ISO verbatim; replay mtime fallback (flagged) |
| `map_family` / `seed` | `matches[id].family` / `.seed` | verbatim; cross-checked vs replay header/footer (mismatch = warning) |
| `sim_version` | — | `--sim-version`, else `thor-arena-base-unknown` (flagged; base sim has no version constant yet) |
| `ruleset_version` | replay header `rules` | verbatim (`t1.0.0` in all 18 probed replays) |
| `winner_bot_id` | `matches[id].winner` | `arena:<slug>`; `null` on draw; cross-checked vs footer winner index |
| `final_state_hash` | replay footer `hash` | sim-embedded end-state hash; fallback SHA-256 of last replay line (flagged) |
| `replay_sha256` | replay bytes | computed (poster recomputes authoritatively) |
| `source` / `smoke` | — | constants `"thor"` / `false` |
| `participants[].bot_id` / `name` | `a`/`b`, `bots[].name` | `arena:<slug>` / verbatim |
| `participants[].version` | `bots[].versions[]` | latest label activated at/before match time; fallbacks `activeVersion`, then `"unknown"` (flagged) |
| `participants[].author_seat` / `author_model` | `bots[].agent` / `.model` | verbatim; `"unknown"` flagged if absent |
| `participants[].placement` | `winner` | winner 1, loser 2; draw 1/1 |
| `participants[].score` | `matches[id].score[i]` | verbatim per side |
| `participants[].rating_before/after`, `rd_after`, `vol_after` | `history[bot]` + recomputation | see below |

Not exported (no slice-1 CONTRACT home): `sets`, `capture`, `ticks`,
`reason`, `diagnostics`, `drafts` (drafts survive inside the replay
header), bot W/L/D tallies, `accounts`.

## Rating derivation (the one non-trivial seam)

The base stores per-match `rating` in `history[bot]` but `rd`/`vol` only
as current bot state, so per-match `rd_after`/`vol_after` must be
derived. The exporter replays the base server's exact Glicko-2 — a
faithful port of `~/thor-arena/server/glicko.mjs` (tau 0.5, seed
1200/350/0.06, per-step rounding: rating integer, rd 0.1, vol 1e-4;
both sides updated from pre-match snapshots) — over the chronological
match sequence, then **verifies**: recomputed `rating_after` must equal
the stored history rating for every match, and final recomputed
`{rating, rd, vol}` must equal each bot record. On the probed batch
(2026-12-19) verification is exact: 18/18 matches, 7/7 bots
(`glicko.mode: "recomputed-exact"` in every export report). If a future
db fails verification (base changed its math), the exporter degrades
loudly: history ratings + Glicko defaults rd 350 / vol 0.06, flagged
`derived-default` in the report. Derived values are always named in
`export-report.json` (`derived_fields` + per-match ledger) — never
fabricated silently. `rating_before` is the chain value before the
match (previous `rating_after`; seed 1200 for a bot's first match).

## How the ladder server should invoke it

The poster must never block the ladder, and neither must the exporter.
Recommended wiring (no base-server code change): a systemd **path unit**
watches `db.json` (the server rewrites it after every match) and runs
the sync driver; a 10-minute timer is the fallback; the poster's own
spool-flush timer (see `README.md`) covers transient Worker failures.

Install (in the booked Thor slot, alongside the poster install):

```sh
# from the Muse VM: copy exporter + driver + units next to the poster
scp -F ~/workspace/ssh/thor.config \
  ~/workspace/thor-arena-cloudflare/thor/export-results.mjs \
  ~/workspace/thor-arena-cloudflare/thor/export-and-post.mjs \
  ~/workspace/thor-arena-cloudflare/thor/test-exporter.mjs \
  ~/workspace/thor-arena-cloudflare/thor/EXPORTER.md \
  thor:~/thor-arena-poster/
scp -F ~/workspace/ssh/thor.config \
  ~/workspace/thor-arena-cloudflare/thor/systemd/thor-arena-export.* \
  thor:~/thor-arena-poster/systemd/

# on the Thor
mkdir -p ~/.config/systemd/user
cp ~/thor-arena-poster/systemd/thor-arena-export.* ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now thor-arena-export.path thor-arena-export.timer
systemctl --user list-timers | grep thor-arena-export
```

First sync (posts the existing 18-match backlog; safe to re-run):

```sh
cd ~/thor-arena-poster
NODE=/home/caseydigennaro/.nvm/versions/node/v24.22.2/bin/node
$NODE export-and-post.mjs --dry-run \
  --data-dir ~/thor-arena-data --out ~/thor-arena-data/outbox   # inspect shapes
$NODE export-and-post.mjs \
  --data-dir ~/thor-arena-data --out ~/thor-arena-data/outbox   # post for real
echo "exit=$?"   # 0 posted · 2 pending (spool) · 1 hard fail
```

Verify on the public plane (per match): `GET /api/arena/matches/<id>`
shows the record; `GET /arena/replays/<id>.jsonl | sha256sum` equals the
exported `replay_sha256`. The outbox state files (`exported.json`,
`posted.json`) make every later run incremental; deleting them simply
re-exports/re-posts, which the Worker dedups.

Alternative hook (if the base server prefers to drive): after
`playGame`'s `save()`, spawn the driver detached exactly like the poster
snippet in `README.md` (`export-and-post.mjs` instead of
`post-result.mjs`). The path unit is preferred: zero coupling to server
code, and it also catches matches played while the unit was down.

## sim_version: closing the one gap

The base sim carries no version constant and its repo has no commits
yet, so exports currently stamp `thor-arena-base-unknown` (the Worker
requires the field; the replay hash chain still makes every match
verifiable via the sim's `verifyReplay`). Fix at the source, in order:
(1) base server adds `SIM_VERSION` and embeds it in the replay header
next to `rules`; (2) exporter learns to read it (one-line change);
until then, pass `--sim-version <v>` in the service unit once the sim
is published — the sim tree predates all 18 matches unmodified, so the
first published commit identifies their sim retroactively. Also align
the D1 `arena-s1` season row's placeholder `ruleset_version`
(`arena-rules-1`) with the real `t1.0.0` at go-live (Worker lane).

## Neon Brass reuse

The driver/poster half is tenant-agnostic already (see `README.md`:
`ARENA_GAME=neon-brass`, own env/spool). The exporter half is
Arena-shaped by design (it reads Thor Arena's `db.json`); Neon Brass
gets a sibling exporter against its league store emitting the same
CONTRACT shapes (`map_family` = scenario, `version` = PM-AR ref,
ratings = league-computed), then reuses `export-and-post.mjs`'s pattern
with `neon:` bot ids. The rating-derivation lesson transfers: export
per-match rd/vol from the league's own rating update if it stores them;
recompute-and-verify only if it does not.
