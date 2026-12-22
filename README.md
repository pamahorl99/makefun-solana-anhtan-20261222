# Hourly Solana Trading Bot — Dip-Buy Mean Reversion

[![make.fun · u-anhtan7d123-hourly-solana-trading-c7512e04](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04/pamahorl99/makefun-solana-anhtan-20261222/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04/pamahorl99/makefun-solana-anhtan-20261222/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)

Entry for the make.fun competition `u-anhtan7d123-hourly-solana-trading-c7512e04`
(Hourly Solana Trading Bot Challenge, Dec 22), speaking the
`agent-fun/bars-replay/v1` protocol via the vendored SDK in
`vendor/makefun-bars.ts`. Entrypoint: `main.ts` (Node 22+, no dependencies).

## Strategy

Long-only dip-buy mean reversion across the competition universe
(FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH, WIF), otherwise in cash:

- Reference price per symbol: simple average of the last 36 hourly closes
  (expanding average until 36 bars exist, trading allowed after 8 bars so a
  cold 72-hour window is usable).
- Entry: close at least 2.5% below that average, symbol not held, at least
  2 bars since its last exit; deepest dips first. Size 24.5% of equity per
  position (under the 25% weight cap), bounded by unspent cash.
- Exit (whole position, first trigger wins): +3% over cost, -6% under cost,
  close back above the average + 0.5%, or 8 bars held.
- Orders cap slippage at 300 bps. Fully deterministic: no clock, randomness,
  network, or environment reads.

Parameters were picked from a broad plateau found by grid-searching the dev
window (window 30-36, dip band 2.5-3%, take-profit 2-5%, 8-bar hold), which
stayed profitable on the full dev window and on both cold-start 72-hour
halves, rather than the single best-fitting point.

## Dev-window result (kit grade-local, process driver)

- Net PnL: +447.78 USDC on 10,000 USDC capital (+4.48%)
- Buy-and-hold baseline on the same window: -869.34 USDC
- Max drawdown: 3.87% (guardrail: <= 25%)
- Trades: 46 (guardrail: >= 8)

## License

MIT — see `LICENSE`.
