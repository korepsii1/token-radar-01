# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/korepsii1/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/korepsii1/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar ranks 199 pre-token DeFi protocols by implied token-launch value, from a sealed DefiLlama snapshot (14 November 2026). Each protocol's value comes from a quadratic size curve fitted on all 88 token-bearing protocols outside the custodial categories (log market cap on log TVL and its square), times a chain-breadth factor, times logistic launch odds (age, size, 7-day growth, and the category's own token record). Every term is kept only when it lowers the held-out miss in both leave-one-out and walk-forward tests — the category effect, the growth terms and the age term were tested and rejected. The board covers the full 40-protocol watchlist and adds the early radar below it, with a concrete farm plan for every row and a separate view of the live tokens the market already prices.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=yqqyfpv2&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
