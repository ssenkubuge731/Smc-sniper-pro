"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { aggregateM1Candles } = require("../ict-timeframe-aggregation");

const MIN = 60_000;
function series(count, start = 0) {
  return Array.from({ length: count }, (_, i) => {
    const open = 100 + i;
    return { timestamp: start + i * MIN, open, high: open + 2, low: open - 1, close: open + 1 };
  });
}

test("M5 aggregation preserves first open, extrema and final close", () => {
  const r = aggregateM1Candles(series(10), "M5");
  assert.equal(r.ok, true);
  assert.equal(r.outputCount, 2);
  assert.deepEqual(r.candles[0], { timestamp: 0, open: 100, high: 106, low: 99, close: 105 });
  assert.equal(r.candles[1].open, 105);
  assert.equal(r.candles[1].close, 110);
});

test("M15, M30 and H1 require full contiguous buckets", () => {
  for (const [tf, count] of [["M15", 15], ["M30", 30], ["H1", 60]]) {
    const r = aggregateM1Candles(series(count * 2), tf);
    assert.equal(r.outputCount, 2, tf);
    assert.equal(r.skippedIncompleteBuckets, 0, tf);
  }
});

test("missing M1 candle omits bucket instead of fabricating a bar", () => {
  const data = series(10).filter(c => c.timestamp !== 2 * MIN);
  const r = aggregateM1Candles(data, "M5");
  assert.equal(r.outputCount, 1);
  assert.equal(r.skippedIncompleteBuckets, 1);
  assert.equal(r.candles[0].timestamp, 5 * MIN);
});

test("partial first and last buckets are omitted", () => {
  const r = aggregateM1Candles(series(12, 2 * MIN), "M5");
  assert.equal(r.outputCount, 1);
  assert.equal(r.skippedIncompleteBuckets, 2);
  assert.equal(r.candles[0].timestamp, 5 * MIN);
});

test("flat candles are preserved, not silently filtered", () => {
  const data = series(5);
  data[2] = { timestamp: 2 * MIN, open: 102, high: 102, low: 102, close: 102 };
  const r = aggregateM1Candles(data, "M5");
  assert.equal(r.outputCount, 1);
  assert.equal(r.candles[0].low, 99);
  assert.equal(r.candles[0].high, 106);
});

test("rejects unsupported timeframe and invalid OHLC candle", () => {
  assert.equal(aggregateM1Candles(series(5), "M3").reason, "UNSUPPORTED_TIMEFRAME");
  const data = series(5);
  data[2].high = 1;
  const r = aggregateM1Candles(data, "M5");
  assert.equal(r.outputCount, 0);
  assert.equal(r.skippedInvalidCandles, 1);
});

test("misaligned timestamps are excluded and reported", () => {
  const data = series(5);
  data[2].timestamp += 1;
  const r = aggregateM1Candles(data, "M5");
  assert.equal(r.skippedMisalignedCandles, 1);
  assert.equal(r.outputCount, 0);
});

test("duplicate and out-of-order M1 timestamps are rejected", () => {
  const duplicate = series(5);
  duplicate.splice(3, 0, { ...duplicate[2] });
  const duplicateResult = aggregateM1Candles(duplicate, "M5");
  assert.equal(duplicateResult.skippedMisalignedCandles, 1);
  assert.equal(duplicateResult.outputCount, 0);

  const outOfOrder = series(5);
  [outOfOrder[2], outOfOrder[3]] = [outOfOrder[3], outOfOrder[2]];
  const outOfOrderResult = aggregateM1Candles(outOfOrder, "M5");
  assert.equal(outOfOrderResult.skippedMisalignedCandles, 1);
  assert.equal(outOfOrderResult.outputCount, 0);
});

test("H4 and D1 context aggregation requires complete contiguous UTC buckets", () => {
  for (const [tf, count] of [["H4", 240], ["D1", 1440]]) {
    const r = aggregateM1Candles(series(count * 2), tf);
    assert.equal(r.ok, true, tf);
    assert.equal(r.outputCount, 2, tf);
    assert.equal(r.candles[0].timestamp, 0, tf);
    assert.equal(r.candles[1].timestamp, count * MIN, tf);
    assert.equal(r.skippedIncompleteBuckets, 0, tf);
  }
});
