"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { runOnlineICTReplay, PLAN, ALLOWED_INSTRUMENTS } = require("../ict-online-tester");

test("online tester supports intended forex and gold instruments", () => {
  for (const pair of ["EURUSD", "GBPUSD", "USDJPY", "XAUUSD"]) assert.equal(ALLOWED_INSTRUMENTS.has(pair), true);
  assert.equal(PLAN.M1, "M15");
  assert.equal(PLAN.M5, "H1");
  assert.equal(PLAN.M15, "H4");
});

test("online tester rejects unsupported instrument and timeframe", () => {
  assert.deepEqual(runOnlineICTReplay({ csvText: "x", instrument: "BTCUSD", timeframe: "M1" }),
    { ok: false, reason: "UNSUPPORTED_INSTRUMENT" });
  assert.deepEqual(runOnlineICTReplay({ csvText: "x", instrument: "EURUSD", timeframe: "D1" }),
    { ok: false, reason: "UNSUPPORTED_TIMEFRAME" });
});

test("online tester requires a historical CSV upload", () => {
  const result = runOnlineICTReplay({ csvText: "", instrument: "EURUSD", timeframe: "M1" });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "CSV_EMPTY");
});
