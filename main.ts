// Dip-buy mean reversion for hourly Solana bars (agent-fun/bars-replay/v1).
//
// Idea: on hourly bars these liquid Solana tokens over-extend below their
// recent average during broad sell-offs and snap back part-way within hours.
// The bot only buys a deep dip, holds briefly, and otherwise sits in cash,
// so it can profit (or lose little) in windows where buy-and-hold bleeds.
//
// Rules, per symbol, decided on each bar close and filled at the next open:
//   - Reference: simple average of the last 36 closes (expanding average
//     while fewer than 36 bars have been seen, so a cold 72-hour final
//     window is tradeable after the first 8 bars).
//   - Entry: close at least 2.5% below that average, symbol not already held,
//     and at least 2 bars since its last exit (cooldown against churn).
//     Deepest dips are bought first when several symbols signal together.
//   - Size: 24.5% of equity per position (just under the 25% weight cap),
//     never more than the cash left unspent in the same reply.
//   - Exit (whole position, whichever comes first): value up 3% over cost,
//     value down 6% under cost, close back above the average + 0.5%
//     (reversion complete), or 8 bars held (time stop: the snap-back thesis
//     is stale after that, and exiting recycles capital into fresh dips).
//
// Parameters were chosen on the dev window by grid search and picked from a
// broad plateau (window 30-36, band 2.5-3%, take-profit 2-5%, hold 8) that
// stayed profitable on the full dev window and on both cold-start 72-hour
// halves of it, rather than the single best-fitting point.
//
// Deterministic: no clock, no randomness, no network, float arithmetic only
// on ratios of closes. Orders cap slippage at 300 bps so a normal hourly
// gap still fills while a broken pool print is refused and retried.

import { runBars, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const WINDOW = 36; // closes in the reference average
const MIN_HISTORY = 8; // bars needed before the first entry is allowed
const DIP = 0.025; // entry: close <= average * (1 - DIP)
const TAKE_PROFIT = 0.03; // exit: value >= cost * (1 + TAKE_PROFIT)
const STOP_LOSS = 0.06; // exit: value <= cost * (1 - STOP_LOSS)
const REVERTED = 0.005; // exit: close >= average * (1 + REVERTED)
const MAX_HOLD_BARS = 8; // time stop
const COOLDOWN_BARS = 2; // bars to wait after an exit before re-entering
const SIZE_BPS = 2450n; // per-position size, bps of equity
const MAX_SLIPPAGE_BPS = 300;

const closes = new Map<string, number[]>();
const entrySeq = new Map<string, number>(); // seq a held position was first seen
const lastExitSeq = new Map<string, number>();
let previouslyHeld = new Set<string>();

function average(symbol: string): number | null {
  const history = closes.get(symbol);
  if (history === undefined || history.length < MIN_HISTORY) return null;
  const window = history.slice(-WINDOW);
  let sum = 0;
  for (const close of window) sum += close;
  return sum / window.length;
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const history = closes.get(bar.symbol) ?? [];
      history.push(Number(bar.c));
      if (history.length > WINDOW) history.shift();
      closes.set(bar.symbol, history);
    }
    if (state.warmingUp) return [];

    // Track position ages and exits from what the account actually shows,
    // so a refused fill never desynchronises the bookkeeping.
    const heldNow = new Set(state.positions.keys());
    for (const symbol of heldNow) {
      if (!entrySeq.has(symbol)) entrySeq.set(symbol, state.seq);
    }
    for (const symbol of previouslyHeld) {
      if (!heldNow.has(symbol)) {
        entrySeq.delete(symbol);
        lastExitSeq.set(symbol, state.seq);
      }
    }
    previouslyHeld = heldNow;

    const fresh = new Set(batch.bars.map((bar) => bar.symbol));
    const sells: SellInput[] = [];
    for (const [symbol, position] of state.positions) {
      if (!fresh.has(symbol)) continue;
      const close = state.close(symbol);
      const mean = average(symbol);
      if (close === null || mean === null) continue;
      const value = state.value(symbol, position.qty);
      const age = state.seq - (entrySeq.get(symbol) ?? state.seq);
      const reverted = Number(close) >= mean * (1 + REVERTED);
      const takeProfit = value * 100n >= position.cost * BigInt(Math.round((1 + TAKE_PROFIT) * 100));
      const stopLoss = value * 100n <= position.cost * BigInt(Math.round((1 - STOP_LOSS) * 100));
      if (reverted || takeProfit || stopLoss || age >= MAX_HOLD_BARS) {
        sells.push({ side: 'sell', symbol, qty: position.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }

    const candidates: { symbol: string; dip: number }[] = [];
    for (const { symbol } of state.hello.symbols) {
      if (!fresh.has(symbol) || state.positions.has(symbol)) continue;
      const exitedAt = lastExitSeq.get(symbol);
      if (exitedAt !== undefined && state.seq - exitedAt < COOLDOWN_BARS) continue;
      const close = state.close(symbol);
      const mean = average(symbol);
      if (close === null || mean === null) continue;
      const dip = Number(close) / mean - 1;
      if (dip <= -DIP) candidates.push({ symbol, dip });
    }
    candidates.sort((a, b) => a.dip - b.dip || (a.symbol < b.symbol ? -1 : 1));

    const buys: BuyInput[] = [];
    let unspent = state.cash;
    const slots = Math.min(
      state.hello.caps.max_open_positions - state.positions.size,
      state.hello.caps.max_orders_per_bar - sells.length,
    );
    for (const { symbol } of candidates) {
      if (buys.length >= slots) break;
      const sized = (state.equity * SIZE_BPS) / 10_000n;
      const room = state.weightRoom(symbol);
      let notional = sized < room ? sized : room;
      if (notional > unspent) notional = unspent;
      if (notional < BigInt(state.hello.fees.min_notional_quote_units)) continue;
      buys.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
      unspent -= notional;
    }

    return [...sells, ...buys].slice(0, state.hello.caps.max_orders_per_bar);
  },
});
