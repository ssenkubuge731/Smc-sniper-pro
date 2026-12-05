"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { runOnlineICTReplay, PLAN, ALLOWED_INSTRUMENTS, INSTRUMENT_PROFILES } = require("../ict-online-tester");
const { summarizeReplayDiagnostics } = require("../ict-pdf-historical-replay");

test("online tester supports forex, gold and BTC instruments", () => {
  for (const pair of ["EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "BTCUSD"]) assert.equal(ALLOWED_INSTRUMENTS.has(pair), true);
  assert.equal(PLAN.M1, "M15");
  assert.equal(PLAN.M5, "H1");
  assert.equal(PLAN.M15, "H4");
  assert.ok(INSTRUMENT_PROFILES.EURUSD.liquidityTolerance < INSTRUMENT_PROFILES.XAUUSD.liquidityTolerance);
  assert.ok(INSTRUMENT_PROFILES.USDJPY.liquidityTolerance < INSTRUMENT_PROFILES.XAUUSD.liquidityTolerance);
});

test("online tester rejects unsupported instrument and timeframe", () => {
  assert.deepEqual(runOnlineICTReplay({ csvText: "x", instrument: "bad symbol", timeframe: "M1" }),
    { ok: false, reason: "UNSUPPORTED_INSTRUMENT" });
  assert.deepEqual(runOnlineICTReplay({ csvText: "x", instrument: "EURUSD", timeframe: "D1" }),
    { ok: false, reason: "UNSUPPORTED_TIMEFRAME" });
});

test("online tester requires a historical CSV upload", () => {
  const result = runOnlineICTReplay({ csvText: "", instrument: "EURUSD", timeframe: "M1" });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "CSV_EMPTY");
});

test("replay diagnostics count rejection reasons and classify their gates", () => {
  const diagnostics = summarizeReplayDiagnostics([
    { signal: "WAIT", reason: "WAITING_FOR_LIQUIDITY_SWEEP" },
    { signal: "WAIT", reason: "WAITING_FOR_LIQUIDITY_SWEEP" },
    { signal: "WAIT", reason: "OUTSIDE_CONFIGURED_KILL_ZONE" },
    { signal: "WAIT", reason: "RISK_REWARD_BELOW_CONFIGURED_MINIMUM" },
    { signal: "BUY", reason: "ICT_PDF_CORE_MODEL_CONFIRMED" }
  ], [{ direction: "BUY" }]);
  assert.equal(diagnostics.evaluationCount, 5);
  assert.equal(diagnostics.waitCount, 4);
  assert.equal(diagnostics.buyEvaluations, 1);
  assert.equal(diagnostics.reasonCounts.WAITING_FOR_LIQUIDITY_SWEEP, 2);
  assert.equal(diagnostics.stageCounts.liquiditySweep, 2);
  assert.equal(diagnostics.stageCounts.session, 1);
  assert.equal(diagnostics.stageCounts.riskReward, 1);
  assert.equal(diagnostics.stageCounts.confirmed, 1);
  assert.equal(diagnostics.signalCount, 1);
});

test("dynamic instrument requests still validate CSV input before replay", () => {
  const result = runOnlineICTReplay({ csvText: "x", instrument: "R_100", timeframe: "M1", priceUnit: null });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "CSV_HEADER_OR_ROWS_MISSING");
});

// One-time diagnostic replay trigger after gate diagnostics were added.
