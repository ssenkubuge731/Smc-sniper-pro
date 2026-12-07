/**
 * Synthetic regression tests for the ICT raw-candle observation pipeline.
 * Run: node --test tests/ict-market-data.test.js
 */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { findPivots, buildLiquidityPools, trackFVGLifecycle, trackSetupLifecycle, analyzeICTCandles } = require("../ict-market-data");

const config = { swingLookback: 1, liquidityTolerance: 0.2, displacementBodyRatio: 0.6, minimumDisplacementRange: 1, fvgInvalidationRule: "CLOSE_BEYOND_FAR_EDGE", setupInvalidationRule: "CLOSE_BEYOND_SWEEP_EXTREME", maximumSetupAgeBars: 10 };
const candles = [
  { timestamp: 1, open: 10, high: 11, low: 9, close: 10 },
  { timestamp: 2, open: 10, high: 12, low: 9.5, close: 11 },
  { timestamp: 3, open: 11, high: 11, low: 8, close: 9 },
  { timestamp: 4, open: 9, high: 12.05, low: 9, close: 11 },
  { timestamp: 5, open: 11, high: 11.5, low: 8.5, close: 9 },
  { timestamp: 6, open: 9, high: 10, low: 7, close: 8 }
];

test("pivot detection uses caller-configured symmetric lookback", () => {
  const pivots = findPivots(candles, 1);
  assert.ok(pivots.some((p) => p.type === "HIGH" && p.price === 12));
  assert.ok(pivots.some((p) => p.type === "LOW" && p.price === 8));
  assert.deepEqual(findPivots(candles, 0), []);
});

test("liquidity pools cluster equal highs/lows only within configured tolerance", () => {
  const pivots = [
    { type: "HIGH", price: 10, timestamp: 1 }, { type: "HIGH", price: 10.1, timestamp: 2 },
    { type: "LOW", price: 8, timestamp: 3 }, { type: "LOW", price: 8.05, timestamp: 4 }
  ];
  const pools = buildLiquidityPools(pivots, 0.2);
  assert.equal(pools.length, 2);
  assert.equal(pools[0].label, "BUY_SIDE_LIQUIDITY");
  assert.equal(pools[1].label, "SELL_SIDE_LIQUIDITY");
  assert.equal(buildLiquidityPools(pivots, -1).length, 0);
});

test("missing detector rules fail closed without inventing thresholds", () => {
  const result = analyzeICTCandles({ instrument: "TEST", mode: "intraday", timeframe: "M5", candles });
  assert.equal(result.signal, "WAIT");
  assert.equal(result.reason, "DETECTOR_CONFIG_REQUIRED");
});

test("unsupported swing mode and timeframe are rejected", () => {
  assert.equal(analyzeICTCandles({ instrument: "TEST", mode: "swing", timeframe: "H4", candles, config }).reason, "UNSUPPORTED_MODE");
  assert.equal(analyzeICTCandles({ instrument: "TEST", mode: "scalping", timeframe: "M15", candles, config }).reason, "TIMEFRAME_NOT_ALLOWED");
});

test("invalid detector configuration and malformed candle data fail closed", () => {
  assert.equal(analyzeICTCandles({ instrument: "TEST", mode: "intraday", timeframe: "M5", candles,
    config: { ...config, swingLookback: 0 } }).reason, "INVALID_DETECTOR_CONFIG");
  assert.equal(analyzeICTCandles({ instrument: "TEST", mode: "intraday", timeframe: "M5",
    candles: [{ timestamp: 1, open: 1, high: 0, low: 2, close: 1 }], config }).reason, "INVALID_CANDLE_SERIES");
});

test("non-chronological candle data is rejected", () => {
  assert.equal(analyzeICTCandles({ instrument: "TEST", mode: "intraday", timeframe: "M5",
    candles: [...candles].reverse(), config }).reason, "CANDLES_NOT_CHRONOLOGICAL");
});

test("valid candle stream returns observations but never an executable signal", () => {
  const result = analyzeICTCandles({ instrument: "TEST", mode: "intraday", timeframe: "M5", candles, config });
  assert.equal(result.strategy, "ICT");
  assert.equal(result.signal, "WAIT");
  assert.ok(result.observations);
  assert.ok(Array.isArray(result.observations.confirmedPivots));
  assert.ok(Array.isArray(result.observations.liquidityPools));
});

const sequenceCandles = [
  { timestamp: 1, open: 9.5, high: 10, low: 9, close: 9.5 },
  { timestamp: 2, open: 9, high: 11, low: 8, close: 9 },
  { timestamp: 3, open: 9, high: 10, low: 9, close: 9.5 },
  { timestamp: 4, open: 9.5, high: 10.5, low: 8.1, close: 10 },
  { timestamp: 5, open: 10, high: 10, low: 9, close: 9.5 },
  { timestamp: 6, open: 9, high: 10, low: 7.5, close: 8.5 },
  { timestamp: 7, open: 9, high: 11.3, low: 8.8, close: 11.2 },
  { timestamp: 8, open: 11, high: 13.2, low: 10.9, close: 13 },
  { timestamp: 9, open: 13, high: 14.2, low: 12.5, close: 14 }
];

test("raw candles form a chronological sweep then later MSS, displacement and FVG", () => {
  const result = analyzeICTCandles({ instrument: "TEST", mode: "intraday", timeframe: "M5",
    candles: sequenceCandles, config });
  const sequence = result.observations.latestSequence;
  assert.equal(result.signal, "WAIT");
  assert.equal(sequence.status, "FVG_FRESH");
  assert.ok(sequence.sweep.timestamp < sequence.mss.timestamp);
  assert.ok(sequence.mss.timestamp < sequence.displacement.timestamp);
  assert.ok(sequence.displacement.timestamp < sequence.fvg.timestamp);
  assert.equal(sequence.sweep.direction, "BUY");
  assert.equal(sequence.fvg.direction, "BUY");
});

test("a sweep without a later MSS remains waiting", () => {
  const truncated = sequenceCandles.slice(0, 6);
  const result = analyzeICTCandles({ instrument: "TEST", mode: "intraday", timeframe: "M5",
    candles: truncated, config });
  assert.equal(result.observations.latestSequence.status, "WAITING_FOR_MSS");
});

test("MSS without a later displacement remains waiting", () => {
  const truncated = sequenceCandles.slice(0, 7);
  const result = analyzeICTCandles({ instrument: "TEST", mode: "intraday", timeframe: "M5",
    candles: truncated, config });
  assert.equal(result.observations.latestSequence.status, "WAITING_FOR_DISPLACEMENT");
});

test("displacement without a later directional FVG remains waiting", () => {
  const truncated = sequenceCandles.slice(0, 8);
  const result = analyzeICTCandles({ instrument: "TEST", mode: "intraday", timeframe: "M5",
    candles: truncated, config });
  assert.equal(result.observations.latestSequence.status, "WAITING_FOR_FVG");
});

const lifecycleCandles = [
  { timestamp: 1, open: 10, high: 11, low: 9, close: 10 },
  { timestamp: 2, open: 10, high: 12, low: 9, close: 11 },
  { timestamp: 3, open: 11, high: 12, low: 10, close: 11 },
  { timestamp: 4, open: 11, high: 13, low: 10.5, close: 12 },
  { timestamp: 5, open: 12, high: 12.5, low: 11.5, close: 12 }
];
const bullishGap = { direction: "BUY", lower: 9.8, upper: 10.4, index: 2 };
const sweepRef = { direction: "BUY", index: 1 };

test("FVG lifecycle stays fresh when later candles do not touch the gap", () => {
  assert.equal(trackFVGLifecycle(lifecycleCandles, bullishGap, config).status, "FRESH");
});
test("FVG lifecycle records partial mitigation", () => {
  const data = [...lifecycleCandles, { timestamp: 6, open: 11, high: 11.5, low: 10.1, close: 11 }];
  assert.equal(trackFVGLifecycle(data, bullishGap, config).status, "PARTIALLY_MITIGATED");
});
test("FVG lifecycle records full mitigation", () => {
  const data = [...lifecycleCandles, { timestamp: 6, open: 10.5, high: 11, low: 9.7, close: 10.2 }];
  assert.equal(trackFVGLifecycle(data, bullishGap, config).status, "FULLY_MITIGATED");
});
test("FVG lifecycle invalidates on a close beyond its far edge", () => {
  const data = [...lifecycleCandles, { timestamp: 6, open: 10, high: 10.2, low: 9.5, close: 9.7 }];
  assert.equal(trackFVGLifecycle(data, bullishGap, config).status, "INVALIDATED");
});
test("setup lifecycle invalidates on a close beyond the sweep extreme", () => {
  const data = [...lifecycleCandles, { timestamp: 6, open: 10, high: 10.2, low: 9.5, close: 8.9 }];
  assert.equal(trackSetupLifecycle(data, sweepRef, bullishGap, config).status, "INVALIDATED");
});
test("setup lifecycle becomes stale after configured maximum age", () => {
  const data = [...lifecycleCandles, ...Array.from({ length: 11 }, (_, i) =>
    ({ timestamp: 6 + i, open: 12, high: 12.5, low: 11.5, close: 12 }))];
  assert.equal(trackSetupLifecycle(data, sweepRef, bullishGap,
    { ...config, maximumSetupAgeBars: 2 }).status, "STALE");
});
test("lifecycle tracking fails closed when policy configuration is absent", () => {
  assert.equal(trackFVGLifecycle(lifecycleCandles, bullishGap, {}).status, "WAIT");
  assert.equal(trackSetupLifecycle(lifecycleCandles, sweepRef, bullishGap, {}).status, "WAIT");
});

const bearishGap = { direction: "SELL", lower: 10, upper: 10.6, index: 2 };
const bearishLifecycleCandles = [
  { timestamp: 1, open: 10, high: 11, low: 9, close: 10 },
  { timestamp: 2, open: 10, high: 12, low: 9.5, close: 11 },
  { timestamp: 3, open: 11, high: 11, low: 9, close: 10 },
  { timestamp: 4, open: 9.5, high: 9.8, low: 9, close: 9.2 },
  { timestamp: 5, open: 9.2, high: 9.7, low: 8.9, close: 9.4 }
];
test("bearish FVG lifecycle records partial and full mitigation", () => {
  const partial = [...bearishLifecycleCandles, { timestamp: 6, open: 9.9, high: 10.3, low: 9.5, close: 9.8 }];
  assert.equal(trackFVGLifecycle(partial, bearishGap, config).status, "PARTIALLY_MITIGATED");
  const full = [...bearishLifecycleCandles, { timestamp: 6, open: 10.5, high: 10.8, low: 9.5, close: 10.2 }];
  assert.equal(trackFVGLifecycle(full, bearishGap, config).status, "FULLY_MITIGATED");
});
test("bearish FVG invalidation requires a close beyond the far edge", () => {
  const wickOnly = [...bearishLifecycleCandles, { timestamp: 6, open: 10.5, high: 10.8, low: 10.1, close: 10.5 }];
  assert.notEqual(trackFVGLifecycle(wickOnly, bearishGap, config).status, "INVALIDATED");
  const closeThrough = [...bearishLifecycleCandles, { timestamp: 6, open: 10.5, high: 11, low: 10.4, close: 10.8 }];
  assert.equal(trackFVGLifecycle(closeThrough, bearishGap, config).status, "INVALIDATED");
});
test("sell setup invalidates when a later candle closes above the sweep high", () => {
  const sellSweep = { direction: "SELL", index: 1 };
  const data = [...bearishLifecycleCandles, { timestamp: 6, open: 12, high: 13, low: 11.5, close: 12.1 }];
  assert.equal(trackSetupLifecycle(data, sellSweep, bearishGap, config).status, "INVALIDATED");
});
test("setup remains active exactly at maximum age and expires only beyond it", () => {
  const exactAge = [...lifecycleCandles, { timestamp: 6, open: 12, high: 12.5, low: 11.5, close: 12 },
    { timestamp: 7, open: 12, high: 12.5, low: 11.5, close: 12 }];
  assert.equal(trackSetupLifecycle(exactAge, sweepRef, bullishGap,
    { ...config, maximumSetupAgeBars: 4 }).status, "ACTIVE");
  assert.equal(trackSetupLifecycle(exactAge, sweepRef, bullishGap,
    { ...config, maximumSetupAgeBars: 3 }).status, "STALE");
});


test("integrated raw setup becomes invalidated after a later close breaches the sweep extreme", () => {
  const laterBreach = [...sequenceCandles,
    { timestamp: 10, open: 8, high: 8.2, low: 7, close: 7.4 }];
  const result = analyzeICTCandles({ instrument: "TEST", mode: "intraday", timeframe: "M5",
    candles: laterBreach, config });
  assert.equal(result.signal, "WAIT");
  assert.equal(result.observations.latestSequence.status, "INVALIDATED");
  assert.equal(result.observations.latestSequence.reason, "CLOSE_BEYOND_SWEEP_EXTREME");
});

test("integrated FVG wick-through is not invalidation, but a close beyond the far edge is", () => {
  const wickOnly = [...sequenceCandles,
    { timestamp: 10, open: 12, high: 12.2, low: 10.5, close: 11.4 }];
  const wickResult = analyzeICTCandles({ instrument: "TEST", mode: "intraday", timeframe: "M5",
    candles: wickOnly, config });
  assert.equal(wickResult.observations.latestSequence.status, "FULLY_MITIGATED");
  assert.notEqual(wickResult.observations.latestSequence.status, "INVALIDATED");

  const closeThrough = [...sequenceCandles,
    { timestamp: 10, open: 11.5, high: 11.8, low: 10.2, close: 10.8 }];
  const closeResult = analyzeICTCandles({ instrument: "TEST", mode: "intraday", timeframe: "M5",
    candles: closeThrough, config });
  assert.equal(closeResult.signal, "WAIT");
  assert.equal(closeResult.observations.latestSequence.status, "INVALIDATED");
  assert.equal(closeResult.observations.latestSequence.reason, "FVG_CLOSE_BEYOND_FAR_EDGE");
});


const { normalizeMarkets } = require("../deriv-market-normalizer");

test("Deriv active_symbols schema maps underlying symbol fields into synthetic markets", () => {
  const markets = normalizeMarkets([
    { underlying_symbol: "R_10", underlying_symbol_name: "Volatility 10 Index",
      market: "synthetic_index", submarket: "random_index", pip_size: 3, exchange_is_open: true },
    { underlying_symbol: "BTCUSD", underlying_symbol_name: "Bitcoin",
      market: "cryptocurrency", submarket: "major", pip_size: 2 },
    { symbol: "EURUSD", display_name: "EUR/USD", market: "forex", submarket: "major" },
    { underlying_symbol: "X", market: "other" },
    null
  ]);
  assert.equal(markets.length, 2);
  assert.deepEqual(markets.map(x => x.marketType), ["SYNTHETIC_INDEX", "CRYPTO"]);
  assert.equal(markets[0].symbol, "R_10");
  assert.equal(markets[0].name, "Volatility 10 Index");
  assert.equal(markets[0].pipSize, 3);
  assert.equal(markets[1].symbol, "BTCUSD");
  assert.equal(markets[1].marketType, "CRYPTO");
});

// Review-only live replay trigger marker; no production execution.

// Retry-gated live replay marker after Deriv rate-limit backoff update.


test("BUY sweep invalidation ignores a wick through the low when the close returns inside", () => {
  const buySweep = { direction: "BUY", index: 1 };
  const data = [
    { timestamp: 1, open: 10, high: 11, low: 9.5, close: 10 },
    { timestamp: 2, open: 10, high: 11, low: 9, close: 10 },
    { timestamp: 3, open: 9.5, high: 10, low: 8.5, close: 9.2 }
  ];
  assert.equal(trackSetupLifecycle(data, buySweep, bullishGap, config).status, "ACTIVE");
});

test("BUY sweep invalidation does not trigger on a close exactly at the sweep low", () => {
  const buySweep = { direction: "BUY", index: 1 };
  const data = [
    { timestamp: 1, open: 10, high: 11, low: 9.5, close: 10 },
    { timestamp: 2, open: 10, high: 11, low: 9, close: 10 },
    { timestamp: 3, open: 9.5, high: 10, low: 8.8, close: 9 }
  ];
  assert.equal(trackSetupLifecycle(data, buySweep, bullishGap, config).status, "ACTIVE");
});

test("BUY sweep invalidation triggers only when a later candle closes below the sweep low", () => {
  const buySweep = { direction: "BUY", index: 1 };
  const data = [
    { timestamp: 1, open: 10, high: 11, low: 9.5, close: 10 },
    { timestamp: 2, open: 10, high: 11, low: 9, close: 10 },
    { timestamp: 3, open: 9.5, high: 10, low: 8.8, close: 8.99 }
  ];
  assert.equal(trackSetupLifecycle(data, buySweep, bullishGap, config).status, "INVALIDATED");
});

test("SELL sweep invalidation ignores a wick through the high when the close returns inside", () => {
  const sellSweep = { direction: "SELL", index: 1 };
  const data = [
    { timestamp: 1, open: 10, high: 11, low: 9.5, close: 10 },
    { timestamp: 2, open: 10, high: 12, low: 9.5, close: 11 },
    { timestamp: 3, open: 11.5, high: 12.5, low: 11, close: 11.8 }
  ];
  assert.equal(trackSetupLifecycle(data, sellSweep, bearishGap, config).status, "ACTIVE");
});

test("SELL sweep invalidation does not trigger on a close exactly at the sweep high", () => {
  const sellSweep = { direction: "SELL", index: 1 };
  const data = [
    { timestamp: 1, open: 10, high: 11, low: 9.5, close: 10 },
    { timestamp: 2, open: 10, high: 12, low: 9.5, close: 11 },
    { timestamp: 3, open: 11.5, high: 12.5, low: 11, close: 12 }
  ];
  assert.equal(trackSetupLifecycle(data, sellSweep, bearishGap, config).status, "ACTIVE");
});

test("SELL sweep invalidation triggers only when a later candle closes above the sweep high", () => {
  const sellSweep = { direction: "SELL", index: 1 };
  const data = [
    { timestamp: 1, open: 10, high: 11, low: 9.5, close: 10 },
    { timestamp: 2, open: 10, high: 12, low: 9.5, close: 11 },
    { timestamp: 3, open: 11.5, high: 12.5, low: 11, close: 12.01 }
  ];
  assert.equal(trackSetupLifecycle(data, sellSweep, bearishGap, config).status, "INVALIDATED");
});


test("full-history tracker stops at sweep invalidation before later MSS, displacement and FVG", () => {
  const breachedBeforeMSS = [
    ...sequenceCandles.slice(0, 6),
    { timestamp: 7, open: 8, high: 8.2, low: 7, close: 7.4 },
    ...sequenceCandles.slice(7)
  ];
  const result = analyzeICTCandles({ instrument:"TEST", mode:"intraday", timeframe:"M5",
    candles:breachedBeforeMSS, config });
  const sequence = result.observations.latestSequence;
  assert.equal(sequence.status,"INVALIDATED");
  assert.equal(sequence.reason,"CLOSE_BEYOND_SWEEP_EXTREME");
  assert.equal(sequence.setupLifecycle.invalidationStage,"BEFORE_MSS");
  assert.equal(sequence.mss,null);
  assert.equal(sequence.displacement,null);
  assert.equal(sequence.fvg,null);
});

// Regression guard: invalidated sweep sequences are terminal in full-history analysis.


test("FVG lifecycle does not process candles after terminal sweep invalidation", () => {
  const terminal = [...sequenceCandles,
    { timestamp:10, open:8, high:8.2, low:7, close:7.4 },
    { timestamp:11, open:11, high:11.5, low:10.1, close:11 }];
  const result = analyzeICTCandles({ instrument:"TEST", mode:"intraday", timeframe:"M5",
    candles:terminal, config });
  const sequence = result.observations.latestSequence;
  assert.equal(sequence.status,"INVALIDATED");
  assert.ok(sequence.setupLifecycle.invalidatedAtIndex < terminal.length - 1);
  if (Number.isInteger(sequence.fvgLifecycle.lastTouchedIndex)) {
    assert.ok(sequence.fvgLifecycle.lastTouchedIndex <= sequence.setupLifecycle.invalidatedAtIndex, JSON.stringify(sequence));
  }
});
