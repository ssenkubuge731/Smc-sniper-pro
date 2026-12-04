/**
 * Causality-safe ICT trade outcome simulator.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 * Signals are evaluated at candle close and may only fill at the next candle open.
 * If stop and target are both touched in one bar, stop is assumed first.
 */
"use strict";

function validCandles(candles) {
  return Array.isArray(candles) && candles.length >= 2 && candles.every((c, i) =>
    c && Number.isFinite(c.timestamp) &&
    [c.open, c.high, c.low, c.close].every(Number.isFinite) &&
    c.high >= Math.max(c.open, c.close, c.low) &&
    c.low <= Math.min(c.open, c.close, c.high) &&
    (!i || c.timestamp > candles[i - 1].timestamp)
  );
}

function validateConfig(config) {
  if (!config || !["spreadPrice", "slippagePrice", "commissionPrice"].every(k =>
    Number.isFinite(config[k]) && config[k] >= 0
  )) return "EXPLICIT_NONNEGATIVE_COSTS_REQUIRED";
  return null;
}

function simulateICTTrades(input = {}) {
  const { candles, signals, config } = input;
  if (!validCandles(candles)) return { ok: false, reason: "INVALID_OR_NONCHRONOLOGICAL_CANDLES" };
  const configError = validateConfig(config);
  if (configError) return { ok: false, reason: configError };
  if (!Array.isArray(signals)) return { ok: false, reason: "SIGNAL_ARRAY_REQUIRED" };

  const byIndex = new Map();
  for (const signal of signals) {
    if (!signal || !Number.isInteger(signal.candleIndex) ||
        signal.candleIndex < 0 || signal.candleIndex >= candles.length - 1 ||
        !["BUY", "SELL"].includes(signal.direction) ||
        !Number.isFinite(signal.stopPrice) || !Number.isFinite(signal.targetPrice)) {
      return { ok: false, reason: "INVALID_SIGNAL", trades: [] };
    }
    const entryClose = candles[signal.candleIndex].close;
    if ((signal.direction === "BUY" && !(signal.stopPrice < entryClose && signal.targetPrice > entryClose)) ||
        (signal.direction === "SELL" && !(signal.stopPrice > entryClose && signal.targetPrice < entryClose))) {
      return { ok: false, reason: "INVALID_SIGNAL_RISK_GEOMETRY", trades: [] };
    }
    const list = byIndex.get(signal.candleIndex) || [];
    list.push(signal);
    byIndex.set(signal.candleIndex, list);
  }

  const halfSpread = config.spreadPrice / 2;
  const perSideCost = halfSpread + config.slippagePrice + config.commissionPrice;
  const trades = [];
  let active = null;
  let skippedWhileOpen = 0;

  for (let i = 0; i < candles.length; i++) {
    const bar = candles[i];
    if (active) {
      const long = active.direction === "BUY";
      const stopHit = long ? bar.low <= active.stopPrice : bar.high >= active.stopPrice;
      const targetHit = long ? bar.high >= active.targetPrice : bar.low <= active.targetPrice;
      if (stopHit || targetHit) {
        // Ambiguous intrabar ordering is always resolved against the strategy.
        const outcome = stopHit ? "STOP" : "TARGET";
        let midExit = stopHit ? active.stopPrice : active.targetPrice;
        // A gap through a stop receives the worse opening price.
        if (stopHit && (long ? bar.open < active.stopPrice : bar.open > active.stopPrice)) {
          midExit = bar.open;
        }
        const exitFill = midExit + (long ? -perSideCost : perSideCost);
        const grossPrice = long ? exitFill - active.entryFill : active.entryFill - exitFill;
        const netR = (grossPrice - config.commissionPrice) / active.initialRisk;
        trades.push({
          ...active, exitIndex: i, exitTimestamp: bar.timestamp, outcome,
          exitMidPrice: midExit, exitFill, grossR: grossPrice / active.initialRisk,
          netR
        });
        active = null;
      }
    }

    if (!active && byIndex.has(i)) {
      const candidates = byIndex.get(i);
      // Deterministic fail-closed policy: conflicting same-close signals are ignored.
      const directions = [...new Set(candidates.map(s => s.direction))];
      if (directions.length !== 1) {
        skippedWhileOpen += candidates.length;
        continue;
      }
      const signal = candidates[0];
      const next = candles[i + 1];
      const long = signal.direction === "BUY";
      const entryFill = next.open + (long ? perSideCost : -perSideCost);
      const initialRisk = long ? entryFill - signal.stopPrice : signal.stopPrice - entryFill;
      const reward = long ? signal.targetPrice - entryFill : entryFill - signal.targetPrice;
      if (!(initialRisk > 0 && reward > 0)) {
        skippedWhileOpen += candidates.length;
        continue;
      }
      active = {
        direction: signal.direction, signalIndex: i, signalTimestamp: bar.timestamp,
        entryIndex: i + 1, entryTimestamp: next.timestamp, entryMidPrice: next.open,
        entryFill, stopPrice: signal.stopPrice, targetPrice: signal.targetPrice,
        initialRisk, plannedRR: reward / initialRisk
      };
      // The next bar is also processed by the loop on the next iteration.
    } else if (active && byIndex.has(i)) {
      skippedWhileOpen += byIndex.get(i).length;
    }
  }

  const wins = trades.filter(t => t.netR > 0);
  const losses = trades.filter(t => t.netR < 0);
  const grossWins = trades.filter(t => t.grossR > 0).reduce((s,t)=>s+t.grossR,0);
  const grossLosses = Math.abs(trades.filter(t => t.grossR < 0).reduce((s,t)=>s+t.grossR,0));
  let equity = 0, peak = 0, maxDrawdownR = 0;
  for (const trade of trades) {
    equity += trade.netR;
    peak = Math.max(peak, equity);
    maxDrawdownR = Math.max(maxDrawdownR, peak - equity);
  }
  return {
    ok: true, signalCount: signals.length, closedTrades: trades.length,
    openTrade: active, skippedSignals: skippedWhileOpen,
    costs: { ...config, roundTripSpreadAndSlippagePrice: 2 * (halfSpread + config.slippagePrice) },
    metrics: {
      winRatePercent: trades.length ? wins.length / trades.length * 100 : null,
      wins: wins.length, losses: losses.length,
      breakeven: trades.filter(t => t.netR === 0).length,
      expectancyR: trades.length ? trades.reduce((s,t)=>s+t.netR,0) / trades.length : null,
      profitFactor: grossLosses ? grossWins / grossLosses : (grossWins ? Infinity : null),
      netR: trades.reduce((s,t)=>s+t.netR,0), maxDrawdownR
    },
    trades
  };
}

module.exports = { validCandles, validateConfig, simulateICTTrades };
