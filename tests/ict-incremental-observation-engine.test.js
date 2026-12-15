"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { IncrementalICTObservationEngine } = require("../ict-incremental-observation-engine");
const { deriveICTSequence } = require("../ict-market-data");

const config = {
  swingLookback: 2,
  liquidityTolerance: 0.25,
  displacementBodyRatio: 0.6,
  minimumDisplacementRange: 0.5,
  fvgInvalidationRule: "CLOSE_BEYOND_FAR_EDGE",
  setupInvalidationRule: "CLOSE_BEYOND_SWEEP_EXTREME",
  maximumSetupAgeBars: 12
};

function seededCandles(count) {
  let seed = 20261206;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  let close = 100;
  return Array.from({ length: count }, (_, i) => {
    const open = close;
    const move = (rand() - 0.49) * 2.4;
    close = open + move;
    const wick = 0.15 + rand() * 0.9;
    return {
      timestamp: 1735689600000 + i * 60000,
      open,
      close,
      high: Math.max(open, close) + wick * rand(),
      low: Math.min(open, close) - wick * rand()
    };
  });
}

test("incremental observations match full causal recomputation at every candle prefix", () => {
  const candles = seededCandles(420);
  const engine = new IncrementalICTObservationEngine(config);
  for (let end = 0; end < candles.length; end += 1) {
    const actual = engine.append(candles[end]);
    if (end < config.swingLookback * 2 + 4) continue;
    const expected = deriveICTSequence(candles.slice(0, end + 1), config);
    assert.deepEqual(actual.confirmedPivots, expected.confirmedPivots, "pivot mismatch at " + end);
    assert.deepEqual(actual.liquidityPools, expected.liquidityPools, "pool mismatch at " + end);
    assert.deepEqual(actual.liquidityLevels, expected.liquidityLevels, "liquidity-level mismatch at " + end);
    assert.deepEqual(actual.sequences, expected.sequences, "sequence mismatch at " + end);
    assert.deepEqual(actual.latestSequence, expected.latestSequence, "latest-sequence mismatch at " + end);
    if (end === 237) {
      const invalidatedAfterStale = actual.sequences.find(sequence => sequence.sweep?.index === 192);
      assert.equal(invalidatedAfterStale?.setupLifecycle?.status, "INVALIDATED");
      assert.equal(invalidatedAfterStale?.setupLifecycle?.reason, "CLOSE_BEYOND_SWEEP_EXTREME");
    }
  }
});

test("stale FVG lifecycle age advances in snapshots after leaving the active queue", () => {
  const candles = seededCandles(199);
  const engine = new IncrementalICTObservationEngine(config);
  for (let i = 0; i < 198; i += 1) engine.append(candles[i]);
  const before = engine.snapshot().sequences.find(sequence =>
    sequence.fvg?.index === 169 && sequence.setupLifecycle?.status === "STALE"
  );
  assert.ok(before, "expected the deterministic stale FVG sequence at prefix 197");
  assert.equal(before.setupLifecycle.ageBars, 28);
  assert.equal(before.setupLifecycle.reason, "MAXIMUM_SETUP_AGE_EXCEEDED");
  engine.append(candles[198]);
  const after = engine.snapshot().sequences.find(sequence =>
    sequence.fvg?.index === 169 && sequence.setupLifecycle?.status === "STALE"
  );
  assert.ok(after, "stale FVG sequence remains available in the audit snapshot");
  assert.equal(after.setupLifecycle.ageBars, 29);
});

test("incremental engine rejects invalid and out-of-order candles without advancing", () => {
  const engine = new IncrementalICTObservationEngine(config);
  const first = { timestamp: 1, open: 10, high: 11, low: 9, close: 10 };
  engine.append(first);
  const invalid = engine.append({ timestamp: 2, open: 10, high: 8, low: 9, close: 10 });
  assert.equal(invalid.error, "INVALID_CANDLE_SERIES");
  assert.equal(invalid.work.candlesProcessed, 1);
  const unordered = engine.append({ ...first, timestamp: 1 });
  assert.equal(unordered.error, "CANDLES_NOT_CHRONOLOGICAL");
  assert.equal(unordered.work.candlesProcessed, 1);
});

test("each input candle is processed once and pivot windows are checked once", () => {
  const candles = seededCandles(300);
  const engine = new IncrementalICTObservationEngine(config);
  for (const candle of candles) engine.append(candle);
  const result = engine.snapshot();
  assert.equal(result.work.candlesProcessed, candles.length);
  assert.equal(result.work.pivotWindowsChecked, candles.length - config.swingLookback * 2);
});
