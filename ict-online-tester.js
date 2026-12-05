"use strict";
/**
 * Browser-facing online ICT replay adapter.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
const { importHistoricalCSV } = require("./ict-csv-loader");
const { aggregateM1Candles, TIMEFRAME_MINUTES } = require("./ict-pdf-real-data-replay");
const { buildICTHTFContextSnapshots } = require("./ict-htf-context-builder");
const { runICTPdfHistoricalReplay } = require("./ict-pdf-historical-replay");
const researchConfig = require("./ict-pdf-january-2025-research-config.json");

const PLAN = Object.freeze({
  M1: "M15", M5: "H1", M15: "H4", M30: "H4", H1: "D1"
});
const ALLOWED_INSTRUMENTS = new Set(["EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "BTCUSD"]);
// Provisional price-scale settings; these are starting research assumptions,
// not broker-calibrated volatility or transaction-cost estimates.
const INSTRUMENT_PROFILES = Object.freeze({
  EURUSD: { liquidityTolerance: 0.0002, minimumDisplacementRange: 0.0005, stopBuffer: 0.0001, htfLiquidityTolerance: 0.0002 },
  GBPUSD: { liquidityTolerance: 0.0002, minimumDisplacementRange: 0.0005, stopBuffer: 0.0001, htfLiquidityTolerance: 0.0002 },
  USDJPY: { liquidityTolerance: 0.02, minimumDisplacementRange: 0.05, stopBuffer: 0.01, htfLiquidityTolerance: 0.02 },
  XAUUSD: { liquidityTolerance: 0.2, minimumDisplacementRange: 0.5, stopBuffer: 0.1, htfLiquidityTolerance: 0.2 },
  BTCUSD: { liquidityTolerance: 2, minimumDisplacementRange: 5, stopBuffer: 1, htfLiquidityTolerance: 2 }
});

function runOnlineICTReplay({ csvText, instrument, timeframe }) {
  if (!ALLOWED_INSTRUMENTS.has(instrument)) return { ok: false, reason: "UNSUPPORTED_INSTRUMENT" };
  if (!Object.prototype.hasOwnProperty.call(PLAN, timeframe)) return { ok: false, reason: "UNSUPPORTED_TIMEFRAME" };
  if (typeof csvText !== "string" || csvText.length > 50 * 1024 * 1024) {
    return { ok: false, reason: "CSV_MISSING_OR_TOO_LARGE" };
  }
  const imported = importHistoricalCSV(csvText, { instrument, timeframe: "M1" });
  if (!imported.ok) return { ok: false, reason: imported.reason, errors: imported.errors || [] };
  const raw = imported.candles;
  const entryCandles = aggregateM1Candles(raw, TIMEFRAME_MINUTES[timeframe]);
  const contextTimeframe = PLAN[timeframe];
  const htfCandles = aggregateM1Candles(raw, TIMEFRAME_MINUTES[contextTimeframe]);
  if (entryCandles.length < 9) return { ok: false, reason: "INSUFFICIENT_ENTRY_CANDLES", count: entryCandles.length };
  const priceScale = INSTRUMENT_PROFILES[instrument] || {
    liquidityTolerance: Math.pow(10, -(Number.isInteger(priceUnit) ? priceUnit : 2)) * 2,
    minimumDisplacementRange: Math.pow(10, -(Number.isInteger(priceUnit) ? priceUnit : 2)) * 5,
    stopBuffer: Math.pow(10, -(Number.isInteger(priceUnit) ? priceUnit : 2)),
    htfLiquidityTolerance: Math.pow(10, -(Number.isInteger(priceUnit) ? priceUnit : 2)) * 2
  };
  const priceScale = INSTRUMENT_PROFILES[instrument] || {\n    liquidityTolerance: Math.pow(10, -(Number.isInteger(priceUnit) ? priceUnit : 2)) * 2,\n    minimumDisplacementRange: Math.pow(10, -(Number.isInteger(priceUnit) ? priceUnit : 2)) * 5,\n    stopBuffer: Math.pow(10, -(Number.isInteger(priceUnit) ? priceUnit : 2)),\n    htfLiquidityTolerance: Math.pow(10, -(Number.isInteger(priceUnit) ? priceUnit : 2)) * 2\n  };\n  const snapshots = buildICTHTFContextSnapshots({
    candles: htfCandles,
    lookback: researchConfig.htfContext.lookback,
    liquidityTolerance: priceScale.htfLiquidityTolerance,
    timeframe: contextTimeframe
  });
  if (!snapshots.ok || !snapshots.snapshots.length) {
    return { ok: false, reason: snapshots.reason || "NO_CAUSAL_HTF_CONTEXT_SNAPSHOTS",
      entryCandles: entryCandles.length, contextCandles: htfCandles.length };
  }
  const replay = runICTPdfHistoricalReplay({
    instrument, mode: "intraday", timeframe, candles: entryCandles,
    contextSnapshots: snapshots.snapshots, htfTimeframe: contextTimeframe,
    config: { ...researchConfig.model, ...priceScale }, costs: researchConfig.costs,
    evaluationInterval: researchConfig.evaluationInterval
  });
  if (!replay.ok) return replay;
  const chartCandles = entryCandles.slice(-5000).map(c => ({
    time: Math.floor(c.timestamp / 1000), open: c.open, high: c.high, low: c.low, close: c.close
  }));
  const chartStartIndex = Math.max(0, entryCandles.length - chartCandles.length);
  const tradeMarkers = [];
  for (const trade of replay.simulation.trades) {
    if (trade.entryIndex >= chartStartIndex) tradeMarkers.push({
      time: Math.floor(trade.entryTimestamp / 1000),
      position: trade.direction === "BUY" ? "belowBar" : "aboveBar",
      color: trade.direction === "BUY" ? "#16a34a" : "#dc2626",
      shape: trade.direction === "BUY" ? "arrowUp" : "arrowDown",
      text: trade.direction + " entry"
    });
    if (trade.exitIndex >= chartStartIndex) tradeMarkers.push({
      time: Math.floor(trade.exitTimestamp / 1000),
      position: trade.direction === "BUY" ? "aboveBar" : "belowBar",
      color: trade.outcome === "TARGET" ? "#16a34a" : "#dc2626",
      shape: "circle", text: trade.outcome
    });
  }
  tradeMarkers.sort((a, b) => a.time - b.time);
  return {
    ok: true, instrument, timeframe, contextTimeframe,
    researchStatus: "PROVISIONAL_RESEARCH_ONLY",
    data: {
      source: "USER_UPLOADED_M1_CSV",
      rawM1Candles: raw.length, entryCandles: entryCandles.length,
      contextCandles: htfCandles.length, contextSnapshots: snapshots.snapshots.length,
      flatCandlesRetained: true,
      start: new Date(raw[0].timestamp).toISOString(),
      end: new Date(raw[raw.length - 1].timestamp).toISOString(),
      limitations: ["CSV data is user-supplied; verify its broker/source and timezone.",
        "Current research config uses zero spread, slippage and commission: results are gross-only diagnostics, not broker profitability.",
        "No live quotes, broker connection or order execution."]
    },
    metrics: replay.simulation.metrics,
    tradeCount: replay.simulation.closedTrades,
    signalCount: replay.signalCount,
    openTrade: !!replay.simulation.openTrade,
    chartCandles, tradeMarkers,
    trades: replay.simulation.trades.slice(-250).map(t => ({
      direction: t.direction, entryTimestamp: t.entryTimestamp,
      exitTimestamp: t.exitTimestamp, entryFill: t.entryFill, exitFill: t.exitFill,
      outcome: t.outcome, grossR: t.grossR, netR: t.netR, plannedRR: t.plannedRR
    }))
  };
}

module.exports = { runOnlineICTReplay, PLAN, ALLOWED_INSTRUMENTS, INSTRUMENT_PROFILES };
