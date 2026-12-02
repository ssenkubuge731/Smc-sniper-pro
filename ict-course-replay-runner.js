/**
 * Course-sequence ICT historical replay. Requires explicit, reviewed config.
 * Research only; never executes orders.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs = require("node:fs");
const { importHistoricalCSV } = require("./ict-csv-loader");
const { aggregateM1Candles } = require("./ict-timeframe-aggregation");
const { detectICTCourseCandles } = require("./ict-course-candle-detector");
const { selectNonOverlappingCandidates } = require("./ict-course-replay-core");

function fail(reason, details = {}) {
  console.error(JSON.stringify({ ok: false, reason, ...details }));
  process.exit(2);
}
const file = process.argv[2], configFile = process.argv[3];
if (!file || !fs.existsSync(file) || !configFile || !fs.existsSync(configFile)) {
  console.error("USAGE: node ict-course-replay-runner.js <XAUUSD_M1.csv> <explicit-ict-config.json>");
  process.exit(2);
}
let cfg;
try { cfg = JSON.parse(fs.readFileSync(configFile, "utf8")); }
catch { fail("CONFIG_JSON_INVALID"); }
const required = ["swingLookback","liquidityTolerance","displacementBodyRatio","minimumDisplacementRange",
  "stopBuffer","maximumSetupAgeBars","maximumHoldBars","sessionTimezone","killZoneWindows","htfPivotLookback","minimumRiskReward"];
const missing = required.filter(k => cfg[k] === undefined || cfg[k] === null);
if (missing.length) fail("EXPLICIT_CONFIG_REQUIRED", { missing });
if (!Number.isInteger(cfg.swingLookback) || cfg.swingLookback < 1 ||
    !Number.isFinite(cfg.liquidityTolerance) || cfg.liquidityTolerance < 0 ||
    !Number.isFinite(cfg.displacementBodyRatio) || cfg.displacementBodyRatio <= 0 || cfg.displacementBodyRatio > 1 ||
    !Number.isFinite(cfg.minimumDisplacementRange) || cfg.minimumDisplacementRange < 0 ||
    !Number.isFinite(cfg.stopBuffer) || cfg.stopBuffer < 0 ||
    !Number.isInteger(cfg.maximumSetupAgeBars) || cfg.maximumSetupAgeBars < 1 ||
    !Number.isInteger(cfg.maximumHoldBars) || cfg.maximumHoldBars < 1 ||
    !Number.isInteger(cfg.htfPivotLookback) || cfg.htfPivotLookback < 1 ||
    !Number.isFinite(cfg.minimumRiskReward) || cfg.minimumRiskReward <= 0 ||
    cfg.sessionTimezone !== "America/New_York" || !Array.isArray(cfg.killZoneWindows) ||
    !cfg.killZoneWindows.length || cfg.killZoneWindows.some(w => !w ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(w.start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(w.end))) {
  fail("INVALID_OR_MISSING_EXPLICIT_CONFIG");
}
const parsed = importHistoricalCSV(fs.readFileSync(file, "utf8"), { instrument: "XAUUSD", timeframe: "M1" });
if (!parsed.ok) fail("HISTORICAL_CSV_INVALID", { reason: parsed.reason, errors: parsed.errors });
const source = parsed.candles;
const specs = {
  M1: { entry: "M1", context: "M15" },
  M5: { entry: "M5", context: "H1" },
  M15: { entry: "M15", context: "H4" },
  M30: { entry: "M30", context: "H4" },
  H1: { entry: "H1", context: "D1" }
};
const timeframes = {};
for (const [tf, spec] of Object.entries(specs)) {
  const entryAgg = aggregateM1Candles(source, spec.entry);
  const contextAgg = aggregateM1Candles(source, spec.context);
  if (!entryAgg.ok || !contextAgg.ok) fail("AGGREGATION_FAILED", { timeframe: tf });
  // Optional evaluation window: entry candles are restricted, while the full
  // preceding HTF history remains available for context warm-up.
  const entryCandles = cfg.replayStart || cfg.replayEnd
    ? entryAgg.candles.filter(c =>
        (!cfg.replayStart || c.timestamp >= Date.parse(cfg.replayStart)) &&
        (!cfg.replayEnd || c.timestamp < Date.parse(cfg.replayEnd)))
    : entryAgg.candles;
  if (!entryCandles.length) {
    // Short fixtures or narrow evaluation windows may not contain a complete
    // bucket for every timeframe. Preserve the independent report instead of
    // aborting the entire multi-timeframe replay.
    timeframes[tf] = {
      entryCandles: 0, contextTimeframe: spec.context,
      contextCandles: contextAgg.outputCount, detectorReason: "NO_COMPLETE_ENTRY_CANDLES_IN_WINDOW",
      candidates: 0, qualified: 0, scored: 0, wins: 0, losses: 0,
      stageDiagnostics: null, ambiguous: 0, timeouts: 0,
      winRatePct: null, trades: []
    };
    continue;
  }
  const detectorConfig = {
    swingLookback: cfg.swingLookback,
    liquidityTolerance: cfg.liquidityTolerance,
    displacementBodyRatio: cfg.displacementBodyRatio,
    minimumDisplacementRange: cfg.minimumDisplacementRange,
    stopBuffer: cfg.stopBuffer,
    maximumSetupAgeBars: cfg.maximumSetupAgeBars,
    sessionTimezone: cfg.sessionTimezone,
    killZoneWindows: cfg.killZoneWindows,
    minimumRiskReward: cfg.minimumRiskReward,
    targetTolerancePrice: cfg.targetTolerancePrice,
    sessionLabel: cfg.sessionLabel
  };
  const detected = detectICTCourseCandles({
    instrument: "XAUUSD", mode: "intraday", timeframe: tf, candles: entryCandles,
    htfContext: { sourceTimeframe: spec.context, candles: contextAgg.candles, pivotLookback: cfg.htfPivotLookback },
    config: detectorConfig
  });
  const candidates = detected.observations?.candidates || [];
  const qualified = candidates.filter(c => c.status === "CONFIRMED_RETEST" && c.validation?.qualified);
  const scoredCandidates = selectNonOverlappingCandidates(
    entryCandles, qualified, cfg.maximumHoldBars
  );
  const trades = scoredCandidates.map(({ candidate: c, ...outcome }) => ({
    direction: c.sweep.direction, entryTimestamp: c.entry.timestamp,
    entryPrice: c.validation.entryPrice, stopPrice: c.validation.stopPrice,
    targetPrice: c.validation.targetPrice, riskReward: c.validation.riskReward, ...outcome
  }));
  const wins = trades.filter(t => t.result === "WIN").length;
  const losses = trades.filter(t => t.result === "LOSS").length;
  const scored = wins + losses;
  timeframes[tf] = {
    entryCandles: entryCandles.length, contextTimeframe: spec.context,
    contextCandles: contextAgg.outputCount, detectorReason: detected.reason,
    candidates: candidates.length, qualified: qualified.length, scored, wins, losses,
    stageDiagnostics: detected.observations?.stageDiagnostics || null,
    ambiguous: trades.filter(t => t.result === "AMBIGUOUS").length,
    timeouts: trades.filter(t => t.result === "TIMEOUT").length,
    winRatePct: scored ? +(wins / scored * 100).toFixed(2) : null, trades
  };
}
console.log(JSON.stringify({
  ok: true, mode: "intraday", instrument: "XAUUSD", sourceCandles: parsed.candleCount,
  source: "CSV supplied by caller; BID/ASK provenance must be independently verified",
  methodology: "Course detector (maximumSetupAgeBars) -> completed HTF context -> confirmed retest -> forward stop/target replay (maximumHoldBars). Setup expiry and trade holding horizon are independent explicit settings. Entry candle excluded; same-bar stop/target is ambiguous and excluded from win-rate denominator; overlapping trades are prevented.",
  config: cfg, timeframes,
  limitations: [
    "No broker-calibrated spread, commission or slippage model.",
    "When replayStart/replayEnd are set, only entry candles are windowed; earlier HTF candles are retained for warm-up.",
    "Results depend on explicitly supplied thresholds and kill-zone windows.",
    "HTF structure derivation remains a deterministic proxy, not a fully authenticated transcription of every course rule.",
    "No signals or orders are executed; this runner is research only."
  ]
}, null, 2));
