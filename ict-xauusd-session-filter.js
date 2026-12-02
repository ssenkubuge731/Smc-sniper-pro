/**
 * Non-mutating XAU/USD weekly-session view.
 * Keeps all candles inside the baseline Dukascopy New York session and preserves
 * flat candles during open hours. Holiday-specific closures are not modelled.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const { isXauUsdTradingMinute } = require("./ict-xauusd-session-calendar");
function filterXauUsdTradingCandles(candles) {
  if (!Array.isArray(candles)) return { ok: false, reason: "CANDLES_ARRAY_REQUIRED" };
  const openSessionCandles = [];
  const closedSessionCandles = [];
  let openFlatCandles = 0, closedFlatCandles = 0;
  for (const candle of candles) {
    const flat = candle && candle.open === candle.high &&
      candle.open === candle.low && candle.open === candle.close;
    if (candle && isXauUsdTradingMinute(candle.timestamp)) {
      openSessionCandles.push(candle);
      if (flat) openFlatCandles++;
    } else {
      closedSessionCandles.push(candle);
      if (flat) closedFlatCandles++;
    }
  }
  return {
    ok: true,
    candles: openSessionCandles,
    excludedCandles: closedSessionCandles,
    inputCount: candles.length,
    openSessionCount: openSessionCandles.length,
    closedSessionCount: closedSessionCandles.length,
    openFlatCandles,
    closedFlatCandles,
    policy: "America/New_York Sunday 18:00 to Friday 17:00, daily break 17:00-18:00; holiday-specific closures not modelled; raw input not mutated"
  };
}
module.exports = { filterXauUsdTradingCandles };
