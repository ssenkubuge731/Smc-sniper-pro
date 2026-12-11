"use strict";

/**
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 * Deterministic, candle-close replay for the PDF-defined CRT TBS Model #1.
 * This module records historical outcomes only; it never manages broker orders.
 */
function resolveCrtTbsTrade(signal, candles, options = {}) {
  if (!signal || !["BUY", "SELL"].includes(signal.signal) ||
      !Number.isFinite(signal.entry) || !Number.isFinite(signal.stopLoss) ||
      !Number.isFinite(signal.targets?.tp1) || !Number.isFinite(signal.targets?.tp2)) {
    return { resultR: null, status: "INVALID_SIGNAL" };
  }
  const side = signal.signal;
  const risk = Math.abs(signal.entry - signal.stopLoss);
  if (!(risk > 0)) return { resultR: null, status: "INVALID_RISK" };
  const triggerTime = Number(options.triggerTimestamp);
  const endTime = Number(options.endTimestamp);
  if (!Number.isFinite(triggerTime) || !Number.isFinite(endTime) || endTime <= triggerTime) {
    return { resultR: null, status: "INVALID_REPLAY_WINDOW" };
  }
  const duration = options.mode === "SCALPING" ? 24 * 3600000 : 5 * 86400000;
  const expiry = Math.min(endTime, triggerTime + duration);
  const bars = (Array.isArray(candles) ? candles : [])
    .filter(c => c && Number.isFinite(c.timestamp) &&
      [c.open,c.high,c.low,c.close].every(Number.isFinite) &&
      c.timestamp > triggerTime && c.timestamp + (Number(options.timeframeMs) || 0) <= expiry)
    .slice().sort((a,b) => a.timestamp-b.timestamp);
  const tp1 = signal.targets.tp1, tp2 = signal.targets.tp2;
  const firstR = Math.abs(tp1 - signal.entry) / risk * 0.5;
  const secondR = Math.abs(tp2 - signal.entry) / risk * 0.5;
  let partial = 0, tp1Hit = false, lastBar = null;
  for (const bar of bars) {
    lastBar = bar;
    const initialStopHit = !tp1Hit && (side === "BUY"
      ? bar.low <= signal.stopLoss : bar.high >= signal.stopLoss);
    const tp1HitNow = !tp1Hit && (side === "BUY" ? bar.high >= tp1 : bar.low <= tp1);
    const tp2HitNow = side === "BUY" ? bar.high >= tp2 : bar.low <= tp2;
    const breakevenTouched = side === "BUY"
      ? bar.low <= signal.entry : bar.high >= signal.entry;

    // Before TP1, an original-stop touch wins any same-candle ambiguity.
    if (initialStopHit) {
      return { status: "STOP_LOSS", resultR: -1, partialRealizedR: 0,
        exitTimestamp: bar.timestamp, exitPrice: signal.stopLoss,
        riskPriceUnits: risk, rr: signal.rr, stopLoss: signal.stopLoss,
        tp1Hit: false, outcomeRule: "STOP_FIRST" };
    }

    if (tp1HitNow) {
      tp1Hit = true;
      partial = firstR;
    }

    // OHLC cannot reveal whether TP1 or the new breakeven stop was touched
    // first. Once TP1 is touched in this candle, conservatively book its
    // half-position and close the runner at entry if entry was also touched.
    // This takes priority over TP2 on the same candle.
    if (tp1Hit && breakevenTouched) {
      return { status: "BREAKEVEN_AFTER_TP1", resultR: Number(partial.toFixed(6)),
        partialRealizedR: Number(partial.toFixed(6)), exitTimestamp: bar.timestamp,
        exitPrice: signal.entry, riskPriceUnits: risk, rr: signal.rr,
        stopLoss: signal.stopLoss, tp1Hit: true,
        outcomeRule: "TP1_PARTIAL_THEN_SAME_CANDLE_BREAKEVEN_STOP_FIRST" };
    }

    if (tp1HitNow && tp2HitNow) {
      const total = partial + secondR;
      return { status: "TP1_AND_TP2", resultR: Number(total.toFixed(6)),
        partialRealizedR: Number(partial.toFixed(6)), exitTimestamp: bar.timestamp,
        exitPrice: tp2, riskPriceUnits: risk, rr: signal.rr,
        stopLoss: signal.stopLoss, tp1Hit: true, outcomeRule: "TARGETS_IN_PRICE_ORDER" };
    }
    if (tp1Hit && !tp1HitNow && tp2HitNow) {
      const total = partial + secondR;
      return { status: "TP2", resultR: Number(total.toFixed(6)),
        partialRealizedR: Number(partial.toFixed(6)), exitTimestamp: bar.timestamp,
        exitPrice: tp2, riskPriceUnits: risk, rr: signal.rr,
        stopLoss: signal.stopLoss, tp1Hit: true };
    }
  }
  if (expiry === triggerTime + duration && lastBar) {
    const remaining = side === "BUY" ? (lastBar.close-signal.entry)/risk
      : (signal.entry-lastBar.close)/risk;
    const result = partial + (tp1Hit ? 0.5 : 1) * remaining;
    return { status: "TIME_EXPIRY", resultR: Number(result.toFixed(6)),
      partialRealizedR: Number(partial.toFixed(6)), exitTimestamp: lastBar.timestamp,
      exitPrice: lastBar.close, riskPriceUnits: risk, rr: signal.rr,
      stopLoss: signal.stopLoss, tp1Hit };
  }
  return { status: "OPEN_AT_PERIOD_END", resultR: null,
    partialRealizedR: Number(partial.toFixed(6)), riskPriceUnits: risk,
    rr: signal.rr, stopLoss: signal.stopLoss, tp1Hit };
}

module.exports = { resolveCrtTbsTrade };
