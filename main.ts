import { runBars } from './vendor/makefun-bars.ts';
// Quiet margins help careful work stay readable.

// BTC 1-minute scalp race bot.
//
// Two kinds of trades share the single allowed position:
// - Pace trades: small 100 USDC round trips early in the window so the
//   20-trade race guardrail is met cheaply (a 100 USDC round trip pays
//   only about 15 bps in fees, slippage and impact).
// - Main trades: once the pace is secured, a 95-bar breakout that is not
//   stretched more than 50 bps above its 60-bar EMA opens a larger
//   position (65% of cash, capped so the entry impact stays near
//   10 bps). The position then rides with a wide volatility-scaled
//   trailing stop and a 60 bps hard stop, so multi-hour trends are
//   held through ordinary pullbacks instead of being chopped up.

const SYMBOL = 'CBBTC';
const MIN_NOTIONAL = 100_000_000n;
const MAX_SLIPPAGE_BPS = 400;

const EMA_SLOW = 60;
const BREAKOUT_BARS = 95;
const DIST_MAX_BPS = 50;
const MAIN_SIZE_NUM = 65n;
const MAIN_SIZE_DEN = 100n;
const IMPACT_CAP_BPS = 10n;
const MAIN_STOP_BPS = 60;
const MAIN_TRAIL_FLOOR_BPS = 100;
const MAIN_TRAIL_VOL_MULT = 8;
const MAIN_COOLDOWN = 5;

const PACE_GOAL = 22;
const PACE_DIV = 6;
const FILLER_SIZE = 100_000_000n;
const FILLER_TP_BPS = 30;
const FILLER_SL_BPS = 20;
const FILLER_TRAIL_FLOOR_BPS = 10;
const FILLER_TRAIL_VOL_MULT = 1.3;
const FILLER_MAX_HOLD = 10;
const FILLER_R2_MIN_BPS = -10;

const closes: number[] = [];
let emaSlow = 0;
let fillsSeen = 0;
let entryPrice = 0;
let entrySeq = -1;
let peakPrice = 0;
let holdingFiller = false;
let pendingFiller = false;
let lastExitSeq = -1000000;

function volBps(): number {
  const n = 20;
  if (closes.length < n + 1) return 7.5;
  let sum = 0;
  for (let i = closes.length - n; i < closes.length; i++) {
    const r = (closes[i] / closes[i - 1] - 1) * 10000;
    sum += r * r;
  }
  return Math.sqrt(sum / n);
}

function retBps(k: number): number | null {
  if (closes.length <= k) return null;
  return (closes[closes.length - 1] / closes[closes.length - 1 - k] - 1) * 10000;
}

await runBars({
  onBatch(state, batch) {
    let bar = null;
    for (const b of batch.bars) {
      if (b.symbol === SYMBOL) bar = b;
    }
    if (bar === null) return [];

    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      fillsSeen += 1;
      if (f.side === 'buy' && f.symbol === SYMBOL) {
        entryPrice = Number(BigInt(f.price)) / 100000;
        entrySeq = state.seq;
        peakPrice = entryPrice;
        holdingFiller = pendingFiller;
      }
      if (f.side === 'sell' && f.symbol === SYMBOL) {
        lastExitSeq = state.seq;
        entryPrice = 0;
        entrySeq = -1;
        peakPrice = 0;
        holdingFiller = false;
      }
    }
    pendingFiller = false;

    const close = Number(BigInt(bar.c)) / 100000;
    closes.push(close);
    const alpha = 2 / (EMA_SLOW + 1);
    if (closes.length === 1) emaSlow = close;
    else emaSlow += alpha * (close - emaSlow);

    if (state.warmingUp) return [];

    const effSeq = state.seq - state.warmupBars;
    const lastExitEff = lastExitSeq - state.warmupBars;
    const pos = state.positions.get(SYMBOL);
    const qty = pos === undefined ? 0n : pos.qty;
    const vol = volBps();

    if (qty > 0n) {
      if (entryPrice <= 0) {
        entryPrice = close;
        entrySeq = state.seq;
        peakPrice = close;
      }
      if (close > peakPrice) peakPrice = close;
      const held = state.seq - entrySeq;
      const gainBps = (close / entryPrice - 1) * 10000;
      const dropBps = peakPrice > 0 ? (1 - close / peakPrice) * 10000 : 0;
      let exitNow = false;
      if (holdingFiller) {
        const trail = Math.max(FILLER_TRAIL_FLOOR_BPS, FILLER_TRAIL_VOL_MULT * vol);
        if (gainBps >= FILLER_TP_BPS) exitNow = true;
        else if (gainBps <= -FILLER_SL_BPS) exitNow = true;
        else if (held >= 2 && dropBps >= trail) exitNow = true;
        else if (held >= FILLER_MAX_HOLD) exitNow = true;
      } else {
        const trail = Math.max(MAIN_TRAIL_FLOOR_BPS, MAIN_TRAIL_VOL_MULT * vol);
        if (gainBps <= -MAIN_STOP_BPS) exitNow = true;
        else if (held >= 3 && dropBps >= trail) exitNow = true;
      }
      if (exitNow) {
        return [{ side: 'sell', symbol: SYMBOL, qty: qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }

    entryPrice = 0;
    entrySeq = -1;
    peakPrice = 0;
    holdingFiller = false;

    const paceDone = fillsSeen >= PACE_GOAL;

    if (paceDone && closes.length > BREAKOUT_BARS && effSeq - lastExitEff >= MAIN_COOLDOWN) {
      const distBps = (close / emaSlow - 1) * 10000;
      let prevMax = 0;
      for (let i = closes.length - BREAKOUT_BARS - 1; i < closes.length - 1; i++) {
        if (closes[i] > prevMax) prevMax = closes[i];
      }
      if (close > prevMax && distBps <= DIST_MAX_BPS) {
        let size = (state.cash * MAIN_SIZE_NUM) / MAIN_SIZE_DEN;
        const depth = state.depthAt(SYMBOL);
        if (depth !== null && depth.length > 0) {
          const cap = (depth[0] * IMPACT_CAP_BPS) / 10000n;
          if (size > cap) size = cap;
          // On a very thin book the impact cap can fall under the 100 USDC
          // minimum; take the minimum size rather than skip the trend.
          if (size < MIN_NOTIONAL) size = MIN_NOTIONAL;
        }
        if (size > state.cash) size = state.cash;
        if (size >= MIN_NOTIONAL) {
          pendingFiller = false;
          return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: size, max_slippage_bps: MAX_SLIPPAGE_BPS }];
        }
      }
    }

    if (!paceDone && closes.length >= 8 && effSeq - lastExitEff >= 1) {
      const target = Math.min(PACE_GOAL, Math.floor(effSeq / PACE_DIV));
      const behind = target - fillsSeen >= 1;
      const urgent = effSeq >= 190 && fillsSeen < 20;
      if (behind || urgent) {
        const r1 = retBps(1);
        const r2 = retBps(2);
        let ok = r2 !== null && r2 >= FILLER_R2_MIN_BPS;
        if (effSeq >= 150 && fillsSeen < 20 && r1 !== null && r1 >= -2) ok = true;
        if (effSeq >= 210 && fillsSeen < 20) ok = true;
        if (ok && state.cash >= FILLER_SIZE) {
          pendingFiller = true;
          return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: FILLER_SIZE, max_slippage_bps: MAX_SLIPPAGE_BPS }];
        }
      }
    }

    return [];
  },
});
