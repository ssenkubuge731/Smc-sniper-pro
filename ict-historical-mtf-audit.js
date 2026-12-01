/**
 * Read-only audit and M1 aggregation of mirrored XAUUSD BID history.
 * Emits data-quality and higher-timeframe coverage summaries only.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs = require("node:fs");
const { importHistoricalCSV } = require("./ict-csv-loader");
const { auditHistoricalSeries } = require("./ict-historical-data-audit");
const { aggregateM1Candles } = require("./ict-timeframe-aggregation");

const files = process.argv.slice(2);
if (!files.length) { console.error("CSV_FILES_REQUIRED"); process.exit(2); }
const months = [];
for (const file of files) {
  if (!fs.existsSync(file)) { console.error("MISSING_FILE " + file); process.exit(2); }
  const parsed = importHistoricalCSV(fs.readFileSync(file, "utf8"), { instrument: "XAUUSD", timeframe: "M1" });
  if (!parsed.ok) {
    console.error(JSON.stringify({ ok: false, file, reason: parsed.reason, errors: parsed.errors, validCandles: parsed.validCandles }));
    process.exit(1);
  }
  const candles = parsed.candles;
  const audit = auditHistoricalSeries(candles);
  if (!audit.ok) { console.error(JSON.stringify({ ok: false, file, reason: audit.reason, invalid: audit.invalid })); process.exit(1); }
  const alignment = {
    offMinuteGridCount: candles.filter(c => c.timestamp % 60000 !== 0).length,
    epochUtcAlignedCount: candles.filter(c => c.timestamp % 60000 === 0).length
  };
  const timeframes = {};
  for (const timeframe of ["M5", "M15", "M30", "H1"]) {
    const result = aggregateM1Candles(candles, timeframe);
    if (!result.ok) { console.error(JSON.stringify({ ok: false, file, timeframe, reason: result.reason })); process.exit(1); }
    timeframes[timeframe] = {
      completeBars: result.outputCount,
      skippedIncompleteOrContaminatedBuckets: result.skippedIncompleteBuckets,
      skippedMisalignedOrDuplicateRows: result.skippedMisalignedCandles,
      skippedInvalidRows: result.skippedInvalidCandles
    };
  }
  months.push({ file, source: "Mirrored XAUUSD BID M1 CSV; vendor provenance not authenticated",
    audit: { candleCount: audit.candleCount, utcStart: audit.utcStart, utcEnd: audit.utcEnd,
      flatCandleCount: audit.flatCandleCount, flatCandlePct: audit.flatCandlePct,
      flatRunCount: audit.flatRunCount, flatRunMax: audit.flatRunMax,
      gapCount: audit.gapCount, missingExpectedBars: audit.missingExpectedBars,
      offGridGapCount: audit.offGridGapCount, largestGapMinutes: audit.largestGapMinutes },
    alignment, timeframes });
}
console.log(JSON.stringify({
  ok: true, instrument: "XAUUSD", sourceTimeframe: "M1",
  aggregation: "UTC epoch-aligned; only complete contiguous buckets; no filling or interpolation; flat candles retained",
  months
}, null, 2));
