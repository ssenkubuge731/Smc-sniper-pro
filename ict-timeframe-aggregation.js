/**
 * Deterministic M1-to-higher-timeframe OHLC aggregation for ICT research.
 * Only complete, contiguous UTC-aligned buckets are emitted. Missing M1 bars
 * are never filled or interpolated. DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";

const MINUTE_MS = 60_000;
const TIMEFRAME_MINUTES = Object.freeze({ M1: 1, M5: 5, M15: 15, M30: 30, H1: 60, H4: 240, D1: 1440 });

function aggregateM1Candles(candles, timeframe) {
  const minutes = TIMEFRAME_MINUTES[timeframe];
  if (!minutes || timeframe === "M1") {
    if (timeframe === "M1" && Array.isArray(candles)) {
      return { ok: true, timeframe, candles: candles.slice(), inputCount: candles.length,
        outputCount: candles.length, completeBuckets: candles.length, skippedIncompleteBuckets: 0,
        skippedMisalignedCandles: 0, skippedInvalidCandles: 0 };
    }
    return { ok: false, reason: "UNSUPPORTED_TIMEFRAME" };
  }
  if (!Array.isArray(candles) || candles.length === 0) return { ok: false, reason: "CANDLES_REQUIRED" };

  const bucketMs = minutes * MINUTE_MS;
  const groups = new Map();
  const contaminatedBuckets = new Set();
  let skippedMisalignedCandles = 0;
  let skippedInvalidCandles = 0;
  let previousTimestamp = null;

  for (const candle of candles) {
    if (!candle || !Number.isFinite(candle.timestamp) ||
        ![candle.open, candle.high, candle.low, candle.close].every(Number.isFinite) ||
        candle.high < Math.max(candle.open, candle.close, candle.low) ||
        candle.low > Math.min(candle.open, candle.close, candle.high)) {
      skippedInvalidCandles++;
      if (candle && Number.isFinite(candle.timestamp) && candle.timestamp % MINUTE_MS === 0) {
        contaminatedBuckets.add(Math.floor(candle.timestamp / bucketMs) * bucketMs);
      }
      continue;
    }
    if (candle.timestamp % MINUTE_MS !== 0 ||
        (previousTimestamp !== null && candle.timestamp <= previousTimestamp)) {
      skippedMisalignedCandles++;
      if (candle.timestamp % MINUTE_MS === 0) {
        contaminatedBuckets.add(Math.floor(candle.timestamp / bucketMs) * bucketMs);
      }
      continue;
    }
    previousTimestamp = candle.timestamp;
    const bucketStart = Math.floor(candle.timestamp / bucketMs) * bucketMs;
    if (!groups.has(bucketStart)) groups.set(bucketStart, []);
    groups.get(bucketStart).push(candle);
  }

  const output = [];
  let skippedIncompleteBuckets = 0;
  for (const [bucketStart, members] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
    if (contaminatedBuckets.has(bucketStart) || members.length !== minutes ||
        members.some((candle, index) => candle.timestamp !== bucketStart + index * MINUTE_MS)) {
      skippedIncompleteBuckets++;
      continue;
    }
    output.push({
      timestamp: bucketStart,
      open: members[0].open,
      high: Math.max(...members.map(c => c.high)),
      low: Math.min(...members.map(c => c.low)),
      close: members[members.length - 1].close
    });
  }

  return {
    ok: true, timeframe, candles: output, inputCount: candles.length,
    outputCount: output.length, completeBuckets: output.length,
    skippedIncompleteBuckets, skippedMisalignedCandles, skippedInvalidCandles,
    alignment: "UTC epoch-aligned buckets; bucket timestamp is its opening time",
    missingBarsPolicy: "incomplete or contaminated buckets are omitted; no price filling or interpolation"
  };
}

module.exports = { TIMEFRAME_MINUTES, aggregateM1Candles };
