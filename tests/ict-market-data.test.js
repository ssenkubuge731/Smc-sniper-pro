/**
 * Synthetic regression tests for the ICT raw-candle observation pipeline.
 * Run: node --test tests/ict-market-data.test.js
 */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { findPivots, buildLiquidityPools, analyzeICTCandles } = require("../ict-market-data");

const config = { swingLookback: 1, liquidityTolerance: 0.2, displacementBodyRatio: 0.6, minimumDisplacementRange: 1 };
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
  assert.equal(sequence.status, "OBSERVED_NOT_ENTRY");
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
