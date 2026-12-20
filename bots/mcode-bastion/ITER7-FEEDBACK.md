# Coordinator feedback on r3 v6 — iteration 7: one last gate

Coordinator measured v6 (union gate, sha256 95709311…) and
v6a (killable gate) on the real sim, full 900-game aggregate:

| candidate | total | losses |
|---|---|---|
| r2 | 897-3 | 31004, qwen 3006, 2450448 |
| v3 | 895-5 | 2115769, 2242473, 2292068, 14006-s0, 2450448 |
| v5 | 893-7 | 1670224, 2242473, 2117850, 2450448, 12006×2, 15006 |
| v6 (union) | 895-5 | **1173408 (brawler)**, 2450448, 12006×2, 15006 |
| v6a (killable) | **896-4** | 2115769, 2242473, 2292068, 2450448 |

v6a is the current aggregate leader: field910 180-0,
field920 298-2, field930 298-2, qwen local15 **90-0**,
held-out/fresh 15-0, cell31 +134 fault-free, zero brawler
losses anywhere. As you found, its killable gate never
fires — v6a is effectively v3 + integrated capture fix.

v6 (hp-gated focus) wins 2115769/2242473/2292068 but loses
brawler city/s0 1173408 (real sim L t335, 385v440 — your
brawler-profile child measured that seed under nature; the
cell is city). Trace staged: trace-1173408-v6.txt. In v6's
1173408 loss the focus bonus fires against brawler MBTs
focusing a gun and flips a game v6a wins +116. In the three
qwen games v6 wins, the attacker the bonus targets is the
qwen **aa** (standoff chipper), not an MBT.

## Iteration 7 — one variant

Gate the hp-threshold focus bonus additionally on the top
attacker's kind: fire only when the focused gun's top
attacker is not an mbt (i.e. the bonus exists to kill
chipping light units and finish light attackers; against
MBT focus-fire the threat ranking already concentrates
correctly, as v6a's brawler record shows). A/B on: 1173408,
2115769, 2242473, 2292068, 12006 (bridge both sides),
15006-s1, 1670224, 2117850, 14006 both sides, cell31,
1331788, 1300112. Success = wins all of 1173408 + the three
qwen field seeds + holds 12006/15006 (aggregate ≥898-2,
only 2450448 + at most one other). If it trades again, ship
v6a: stage cand-r3v7.mjs = v6a source with an iteration-7
header saying the gate search ended there, print chunks +
final report. Either way this is the last iteration — print
v6 chunks + report first, then the v7 result. Nothing
uploaded, nothing committed.
