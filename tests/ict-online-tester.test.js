"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { runOnlineICTReplay, PLAN, ALLOWED_INSTRUMENTS, INSTRUMENT_PROFILES } = require("../ict-online-tester");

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
