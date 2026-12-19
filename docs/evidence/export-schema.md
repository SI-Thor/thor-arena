# Exporter schema probe — Thor Arena base server → Thor Plane CONTRACT

Probe: 2026-12-19 ~21:10 UTC, read-only, under booking `2cc2b81`
(agent-inbox `schedule/thor.md`, DONE `40f11a8`). Source: `~/thor-arena-data/`
on the Thor (`db.json` 26,959 B, sha256
`e133219eb306f23e836f3378deff0868ccbe16135eb7094b2dd5c6ee9ae9780c`;
18 replays, 7.3 MB; 18 state files, 16 MB). Copies live only in the VM's
`/tmp/thor-arena-export-probe/`; this file carries schema, counts and hashes
only — no record bodies. (`db.json` also holds an `accounts` table with
credential hashes; the exporter never reads or emits it.)

## Base store shape (`db.json`, top level)

| key | type | notes |
|---|---|---|
| `accounts` | object (2) | owner accounts — **never exported** (holds `keyHash`) |
| `bots` | object (7) | keyed by bot slug |
| `matches` | object (18) | keyed by `m_<12 hex>` |
| `sets` | array (6) | best-of-3 groupings of 3 matches; not part of the CONTRACT match shape |
| `matchCounter` | number | seed counter |
| `history` | object (7) | per-bot rating history: `[{at, rating, match?}]`, first entry is the 1200 seed |

Bot record keys: `name, owner, agent, model, house?, rating, rd, vol, wins,
losses, draws, games, activeVersion, versions[{label, at, smoke}], createdAt`.
Bots: `brawler, holder, random, hunter, house-starter` (house, version
`house`), `coder-siege` (agent `coder-llm-8001`, model `Qwen3-Coder-30B-A3B`,
v2), `qwen-flanker` (agent `ollama`, model `qwen3.5:9b`, v2).

Match record keys: `id, a, b, seed, family, winner, reason, ticks,
score[2], capture[2], diagnostics[2], drafts[2], at`. `a`/`b` are side 0/1;
`score[i]`, `capture[i]`, `diagnostics[i]`, `drafts[i]` align with side i.
`winner` is a bot name or `null` (draw). Families: `nature/city/bridge`
(6 each). Reasons: `hill_locked`, `timeout`. All 18 played
2026-12-19T20:59:09Z–21:05:34Z; no draws in this batch.

Replay (`replays/m_<hex>.jsonl`): line 1 header
`{t:"header", rules:"t1.0.0", seed, family, drafts, draftInfo, map}`;
then per-tick `{t:"tick", n, orders, hash}`; final line
`{t:"end", result:{winner:0|1|-1, reason, ticks, capture, score,
diagnostics, drafts, seed, family}, hash}`. All 18 headers carry
`rules:"t1.0.0"` and every footer carries a 64-hex `hash` (the sim's
end-state hash in its per-tick hash chain; the sim's `verifyReplay`
re-simulates from orders and checks every hash).

States (`states/m_<hex>.json`): `{map, states:[{tick, units, capture,
events}…]}`, one entry per tick. Useful for spectating; the exporter does
not need them (final hash comes from the replay footer).

Server facts (read from `~/thor-arena/server|sim`, unmodified since before
the first match): Glicko-2 in `server/glicko.mjs` (tau 0.5, seed
1200/350/0.06, rating rounded to integer, rd to 0.1, vol to 1e-4 each
step; both sides updated from pre-match snapshots). Ruleset:
`sim/rules.mjs` `RULES_ID = "t1.0.0"`, "Season 1 Foundry". **No sim
version constant exists anywhere in the sim, and the repo has no commits
yet** — sim identity is the one real gap (see below).

## Field mapping: base → CONTRACT ingest (`POST /api/arena/ingest/match`)

| CONTRACT field | base source | derivation / gap |
|---|---|---|
| `match_id` | `matches[id].id` | verbatim `m_<hex>` |
| `season_id` | replay header `rules` | `t1.0.0` → `arena-s1` (Season 1 "Foundry"; D1 seeds `arena-s1`). Rule: `t<major>.…` → `arena-s<major>`; `--season` overrides |
| `played_at` | `matches[id].at` | ISO verbatim; fallback replay mtime (flagged) if absent |
| `map_family` | `matches[id].family` | verbatim; cross-checked vs replay header |
| `seed` | `matches[id].seed` | verbatim; cross-checked vs replay header/footer |
| `sim_version` | — **absent** | `"thor-arena-base-unknown"` (flagged derived). `--sim-version` stamps a real value once the base publishes one; sim files predate all 18 matches unmodified, so the first published commit of this tree identifies the sim retroactively |
| `ruleset_version` | replay header `rules` | verbatim `t1.0.0` (present in all 18) |
| `winner_bot_id` | `matches[id].winner` | namespaced `arena:<slug>`; `null` on draw (Worker accepts null). Cross-checked vs footer `result.winner` index (0→a, 1→b, −1→draw) |
| `final_state_hash` | replay footer `hash` | sim-embedded end-state hash (present in all 18). Fallback if absent: SHA-256 of the canonical last replay line (flagged derived) |
| `replay_sha256` | replay file bytes | computed by exporter (poster recomputes authoritatively) |
| `source` | — | constant `"thor"` |
| `smoke` | — | constant `false` (these are ranked ladder matches; bot *version* smoke tests in `versions[].smoke` are a different thing and are not exported as matches) |
| `participants[].bot_id` | `a` / `b` | `arena:<slug>` (names already slugs; exporter slugifies defensively) |
| `participants[].name` | `bots[name].name` | verbatim |
| `participants[].version` | `bots[name].versions[]` | **derived**: latest `label` with `at ≤ match.at` (version actually fielded); fallback `activeVersion`, then `"unknown"` (flagged) |
| `participants[].author_seat` | `bots[name].agent` | verbatim; `"unknown"` flagged if absent |
| `participants[].author_model` | `bots[name].model` | verbatim; `"unknown"` flagged if absent |
| `participants[].placement` | `winner` | **derived**: winner 1, loser 2; draw → 1/1 (tied) |
| `participants[].score` | `matches[id].score[i]` | verbatim per side |
| `participants[].rating_before` | rating chain | **derived**: chain rating before this match (= previous match's `rating_after`; seed 1200). Proven equal to `history` chain (below) |
| `participants[].rating_after` | `history[bot]` entry for match | verbatim from history; cross-checked against recomputation |
| `participants[].rd_after` / `vol_after` | — not stored per match | **derived by exact recomputation**: replay the server's own Glicko-2 (tau 0.5, seed 1200/350/0.06, per-step rounding, pre-match snapshots) over the chronological match sequence. Proof: recomputed `rating_after` equals the stored history rating for **18/18 matches**, and final recomputed `{rating, rd, vol}` equals the stored bot record for **7/7 bots** (e.g. holder 1227/186.2/0.06). If a future db fails this check, exporter falls back to history ratings + Glicko defaults rd 350 / vol 0.06, flagged `derived-default` — never silent |

Not exported (no CONTRACT home in slice 1): `sets`, `capture`, `ticks`,
`reason`, `diagnostics`, `drafts`, `accounts`, bot W/L/D tallies. Drafts
are preserved inside the replay header, so no information is lost to
re-simulation. (`arena_bot_meta.draft_style` could carry drafts later;
out of scope for the match ingest shape.)

## Gaps, honestly

1. **sim_version** is the only fabricated-looking field, and it is labeled
   as unknown rather than invented. Fix at the source: base server stamps
   a `SIM_VERSION` (and ideally embeds it in the replay header next to
   `rules`); exporter `--sim-version` then carries it, including
   retroactively for these 18 (sim tree unmodified since before match 1).
2. **rd/vol per match** are recomputed, not read. The recomputation is
   exact today (proof above) because the server's update is deterministic
   and fully specified in `glicko.mjs`; the exporter re-verifies on every
   run and degrades loudly if the base ever changes its math.
3. **Version-at-match-time** relies on `versions[].at` timestamps; correct
   for this batch (each fleet bot has one version, activated before its
   first match). A bot re-versioned mid-batch would still resolve
   correctly by the `at ≤ match.at` rule.
4. Season row in D1 (`arena-s1`) carries placeholder
   `ruleset_version 'arena-rules-1'`; match records carry the real
   `t1.0.0`. Cosmetic mismatch for the Worker lane to align at go-live.
