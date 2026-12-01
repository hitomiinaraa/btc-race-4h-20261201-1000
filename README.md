[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/hitomiinaraa/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/hitomiinaraa/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

# BTC scalp race bot

A long-only bot for the 1-minute cbBTC/USDC replay. It first secures the
20-trade race guardrail with small 100 USDC pace trades, whose round trips
pay only about 15 bps in fees, slippage and pool impact. With the pace
secured it waits for a 95-bar breakout that is not stretched more than
50 bps above its 60-bar EMA, then buys 65% of cash (capped so entry impact
stays near 10 bps) and rides the move with a volatility-scaled trailing
stop (100 bps floor) and a 60 bps hard stop. Wide exits keep multi-hour
trends intact through ordinary pullbacks, while the cheap pace trades keep
drawdown near zero in flat or falling windows.

## Run it

```
node main.ts
```

Bounty: https://make.fun/bounty/btc-race-4h-20261201-1000
