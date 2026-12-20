# Coordinator feedback on r3 v4 — iteration 5: v4 rejected, rebuild from v3

Coordinator measured staged cand-r3v4.mjs (sha256 f105b2b2…) on
the real sim. v4 is a net regression vs v3 and is rejected as
the candidate base. Evidence:

| battery | r2 | v3 | v4 |
|---|---|---|---|
| cell31 fault-free | L −40 | W +134 | W +134 |
| held-out / fresh | 14-1 / — | 15-0 / 15-0 | 15-0 / 15-0 |
| field 910000 (180) | 180-0 | 180-0 | 180-0 |
| field 920000 (300) | 300-0 | 298-2 | **297-3** |
| field 930000 (300) | 299-1 | 298-2 | 299-1 |
| qwen local 1-15 (90) | 89-1 | 89-1 | **86-4** |

v4 losses: 920000: brawler city/s0 1173408 (v3 W +116, r2 W
+99), brawler nature/s0 1300112 (v3 W +59), qwen bridge/s1
2242473. 930000: only the shared coder-siege 2450448. Qwen
local: nature/s0 3006, bridge/s0 12006, nature/s1 14006,
nature/s1 15006. Target seeds: 2115769 W +39 ✓, 2292068 W +51
✓, 14006-s0 W +30 ✓ — but 14006-s1 regressed to L −95 (v3 W
+39) and 2242473 still L −120 (your sandbox reported W t1304
hill-lock for v4a; the real sim disagrees — validate sandbox
fidelity before trusting its margins).

## What broke (coordinator traces staged in ~/arena-r3/mcode-bastion/)

- **14006 nature/s1 (trace-14006s1-v4.txt):** identical to v3
  until t214, then kill order flips: v3 kills mbt#5 t279 then
  mbt#2 t295 and locks the hill with mbt#6+engineer; v4 kills
  mbt#6 t298, mbt#2 t346, mbt#5 t474 — concentrating on the
  focused gun's attackers killed the wrong MBT first and left
  mbt#5+mbt#2+aa standing.
- **2242473 bridge/s1 (trace-2242473-v4.txt):** your anchor
  mbt#5 dies FIRST (t227, dealt only 80; v3: mbt#6 died t240,
  mbt#5 dealt 192). The generalized standoff/focus changes
  expose the anchor on bridge/s1.
- **Brawler seeds 1173408/1300112:** the focus change also
  costs the brawler matchup — the matchup round 3 exists to
  fix. Any focus rule must be A/B'd against the brawler
  batteries, not only qwen seeds.

## Iteration 5 direction

Build v5 from the **v3 base** (cand-r3v3.mjs) plus **only** the
integrated capture-race fix (the change that recovered
2115769: simulate capture accumulation with per-unit death
times, weakest-first). Then re-derive the focus problem from
the traces with a narrower rule, A/B each candidate rule
against v3+capture-fix on: the five target seeds (2115769,
2242473, 14006-s0, 14006-s1, 2292068), brawler 1173408 +
1300112, cell31, and a brawler city/s0 sweep — before staging.
A focus rule that trades brawler wins for qwen wins is a
regression, not a fix. If no narrow rule beats v3+capture-fix
on all of those, ship v3+capture-fix and say so.

Targets (unchanged): cell31 ≥ +100 fault-free; held-out 15-0;
fresh 15-0; field 910000 180-0; field 920000 300-0; field
930000 ≥ 299-1 (only shared 2450448 may remain); qwen local15
90-0 (89-1 floor with no loss r2 doesn't share); seeds
1331788, 14006-s1, 2115769, 2242473, 14006-s0, 2292068 all WIN.

Print v4 chunks + report first (30 chunks), then build v5
(stage cand-r3v5.mjs). Stop spending time on death-order
extraction — coordinator traces carry the death orders; report
margins + mechanism instead. Nothing uploaded, nothing
committed.
