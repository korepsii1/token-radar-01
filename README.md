# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/korepsii1/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/korepsii1/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar ranks 199 pre-token DeFi protocols by implied token-launch value, from a sealed DefiLlama snapshot (14 November 2026). Each protocol's value comes from a quadratic size curve fitted on all 88 token-bearing protocols outside the custodial categories (log market cap on log TVL and its square), times a chain-breadth factor, times survival launch odds — the chance a protocol with no token today gains one within two years (0.75 logistic on age in years, size, clamped growth and the category token share, plus 0.25 isotonic curve per category). Radar-6 removed the radar-5 capped growth² value term: it was sign-blind (a TVL crash lifted value like a rally), its coefficient was never significant, and a paired bootstrap could not tell its ladder win from the baseline; the signed-growth and |growth| replacements both failed the ladder outright, so the value model carries no growth term at all. Every term is kept only when it lowers the held-out miss in both leave-one-out and walk-forward tests — the category effect, the age term and the growth terms were tested and rejected. Each row's detail view also carries its bootstrap rank range (P5–P95 across 200 refits). The board covers the full 40-protocol watchlist and adds the early radar below it, with a concrete farm plan for every row and a separate view of the live tokens the market already prices.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=yqqyfpv2&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
