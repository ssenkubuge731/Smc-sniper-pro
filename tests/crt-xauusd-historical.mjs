import assert from "node:assert/strict";
import { getHistoricalRates } from "dukascopy-node";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { detectCRTSequence } = require("../crt-market-adapter.js");

const FROM = "2025-01-01";
const TO = "2026-01-01";
const WINDOW = 16;
const MODEL_CASES = [
  { model: "CLASSIC_3_CANDLE", modes: [{ mode: "INTRADAY", htf: "H4", ltf: "M15" }, { mode: "SCALPING", htf: "M15", ltf: "M1" }] },
  { model: "TWO_CANDLE", modes: [{ mode: "INTRADAY", htf: "H4", ltf: "M15" }, { mode: "SCALPING", htf: "M15", ltf: "M1" }] },
  { model: "INSIDE_BAR", modes: [{ mode: "INTRADAY", htf: "H4", ltf: "M15" }, { mode: "SCALPING", htf: "M15", ltf: "M1" }] },
  { model: "MULTIPLE_INSIDE_CANDLES", modes: [{ mode: "INTRADAY", htf: "H4", ltf: "M15" }, { mode: "SCALPING", htf: "M15", ltf: "M1" }] },
  { model: "MULTIPLE_CANDLE", modes: [{ mode: "INTRADAY", htf: "H4", ltf: "M15" }, { mode: "SCALPING", htf: "M15", ltf: "M1" }] }
];

function mapRates(rows) {
  assert.ok(Array.isArray(rows) && rows.length > 0, "Dukascopy returned no candles");
  const candles = rows.map(row => {
    assert.ok(Array.isArray(row) && row.length >= 5, "Unexpected Dukascopy array candle shape");
    const [timestamp, open, high, low, close] = row;
    const candle = { timestamp, open, high, low, close, completed: true };
    assert.ok(Number.isFinite(timestamp) && [open, high, low, close].every(Number.isFinite), "Non-numeric OHLC candle");
    assert.ok(high >= Math.max(open, close, low) && low <= Math.min(open, close, high), "Invalid OHLC geometry");
    return candle;
  });
  for (let i = 1; i < candles.length; i++) {
    assert.ok(candles[i].timestamp > candles[i - 1].timestamp, "Duplicate or out-of-order historical candle timestamps");
  }
  return candles;
}

async function download(timeframe) {
  const rows = await getHistoricalRates({
    instrument: "xauusd",
    dates: { from: FROM, to: TO },
    timeframe: timeframe.toLowerCase(),
    priceType: "bid",
    format: "array",
    volumes: false,
    ignoreFlats: true,
    batchSize: 4,
    pauseBetweenBatchesMs: 1000,
    rateLimitRetryCount: 4,
    retryCount: 2,
    pauseBetweenRetriesMs: 1000,
    failAfterRetryCount: true,
    useCache: true
  });
  return mapRates(rows);
}

function scan(candles, model, mode, htf, ltf) {
  const counts = { referencesChecked: 0, detectedSequences: 0, reasons: {} };
  for (let i = 0; i < candles.length - 2; i++) {
    const window = candles.slice(i, Math.min(candles.length, i + WINDOW));
    const result = detectCRTSequence({
      model, mode, htfTimeframe: htf, ltfTimeframe: ltf,
      reference: window[0], htfCandles: window
    });
    counts.referencesChecked++;
    if (result.valid) counts.detectedSequences++;
    const reason = result.reason || "UNSPECIFIED";
    counts.reasons[reason] = (counts.reasons[reason] || 0) + 1;
  }
  return counts;
}

console.log(`XAUUSD historical CRT structural scan: ${FROM} through ${TO} (end exclusive), Dukascopy bid OHLC`);
const [m15, h4] = await Promise.all([download("M15"), download("H4")]);
for (const [tf, bars] of [["M15", m15], ["H4", h4]]) {
  console.log(`${tf}: ${bars.length} completed candles; ${new Date(bars[0].timestamp).toISOString()} to ${new Date(bars.at(-1).timestamp).toISOString()}`);
}

for (const testCase of MODEL_CASES) {
  for (const pair of testCase.modes) {
    const bars = pair.htf === "H4" ? h4 : m15;
    const result = scan(bars, testCase.model, pair.mode, pair.htf, pair.ltf);
    console.log(JSON.stringify({ model: testCase.model, mode: pair.mode, htf: pair.htf, ltf: pair.ltf, ...result }));
  }
}

console.log("LIMITATION: this run screens historical HTF candle structures only. It does not claim LTF MSS/displacement/FVG/OB retest, entry, stop/target, spread, slippage, RR, or P&L validation. LTF pivot and displacement thresholds remain unset pending user approval.");
