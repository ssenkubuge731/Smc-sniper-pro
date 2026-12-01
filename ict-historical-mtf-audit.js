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
const { isXauUsdTradingMinute } = require("./ict-xauusd-session-calendar");
const { filterXauUsdTradingCandles } = require("./ict-xauusd-session-filter");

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
  const weekdayCounts = Array.from({ length: 7 }, () => ({ candles: 0, flatCandles: 0 }));
  const session = { openMinutes: 0, closedMinutes: 0, openFlatCandles: 0, closedFlatCandles: 0 };
  for (const c of candles) {
    const day = new Date(c.timestamp).getUTCDay();
    weekdayCounts[day].candles++;
    const flat = c.open === c.high && c.open === c.low && c.open === c.close;
    if (flat) weekdayCounts[day].flatCandles++;
    if (isXauUsdTradingMinute(c.timestamp)) {
      session.openMinutes++;
      if (flat) session.openFlatCandles++;
    } else {
      session.closedMinutes++;
      if (flat) session.closedFlatCandles++;
    }
  }
  const weekend = [weekdayCounts[0], weekdayCounts[6]];
  const weekendCandles = weekend.reduce((s, d) => s + d.candles, 0);
  const weekendFlatCandles = weekend.reduce((s, d) => s + d.flatCandles, 0);
  const sessionView = filterXauUsdTradingCandles(candles);
  if (!sessionView.ok) { console.error(JSON.stringify({ ok: false, file, reason: sessionView.reason })); process.exit(1); }
  const timeframes = {};
  const sessionFilteredTimeframes = {};
  for (const timeframe of ["M5", "M15", "M30", "H1"]) {
    const result = aggregateM1Candles(candles, timeframe);
    if (!result.ok) { console.error(JSON.stringify({ ok: false, file, timeframe, reason: result.reason })); process.exit(1); }
    timeframes[timeframe] = {
      completeBars: result.outputCount,
      skippedIncompleteOrContaminatedBuckets: result.skippedIncompleteBuckets,
      skippedMisalignedOrDuplicateRows: result.skippedMisalignedCandles,
      skippedInvalidRows: result.skippedInvalidCandles
    };
    const sessionResult = aggregateM1Candles(sessionView.candles, timeframe);
    if (!sessionResult.ok) { console.error(JSON.stringify({ ok: false, file, timeframe, reason: sessionResult.reason })); process.exit(1); }
    sessionFilteredTimeframes[timeframe] = {
      completeBars: sessionResult.outputCount,
      skippedIncompleteOrContaminatedBuckets: sessionResult.skippedIncompleteBuckets,
      skippedMisalignedOrDuplicateRows: sessionResult.skippedMisalignedCandles,
      skippedInvalidRows: sessionResult.skippedInvalidCandles
    };
  }
  months.push({ file, source: "Dukascopy-labelled mirrored XAUUSD BID M1 CSV; provider download not independently authenticated",
    audit: { candleCount: audit.candleCount, utcStart: audit.utcStart, utcEnd: audit.utcEnd,
      flatCandleCount: audit.flatCandleCount, flatCandlePct: audit.flatCandlePct,
      flatRunCount: audit.flatRunCount, flatRunMax: audit.flatRunMax,
      gapCount: audit.gapCount, missingExpectedBars: audit.missingExpectedBars,
      offGridGapCount: audit.offGridGapCount, largestGapMinutes: audit.largestGapMinutes },
    alignment, session: { ...session,
      openFlatPct: session.openMinutes ? +(session.openFlatCandles / session.openMinutes * 100).toFixed(4) : null,
      closedFlatPct: session.closedMinutes ? +(session.closedFlatCandles / session.closedMinutes * 100).toFixed(4) : null,
      policy: "Dukascopy XAU/USD baseline: America/New_York Sunday 18:00 to Friday 17:00, daily break 17:00-18:00; holiday-specific closures not modelled; diagnostic only, no rows filtered" },
    weekdayCounts: { sunday: weekdayCounts[0], monday: weekdayCounts[1],
      tuesday: weekdayCounts[2], wednesday: weekdayCounts[3], thursday: weekdayCounts[4],
      friday: weekdayCounts[5], saturday: weekdayCounts[6] },
    weekend: { candles: weekendCandles, flatCandles: weekendFlatCandles,
      flatPct: weekendCandles ? +(weekendFlatCandles / weekendCandles * 100).toFixed(4) : null },
    timeframes, sessionFilteredTimeframes });
}
console.log(JSON.stringify({
  ok: true, instrument: "XAUUSD", sourceTimeframe: "M1",
  aggregation: "UTC epoch-aligned; only complete contiguous buckets; no filling or interpolation; flat candles retained",
  sessionFilteredAggregation: "Separate diagnostic view applies the DST-aware weekly XAUUSD session mask, retains open-session flat candles, and does not mutate raw input; holiday closures are not modelled",
  caveat: "Session mask follows published Dukascopy XAU/USD hours in America/New_York and handles DST; holiday-specific closures are not modelled. This is a diagnostic only; no rows are filtered. Calendar-minute coverage is not proof of genuine tradable quotes.",
  months
}, null, 2));
