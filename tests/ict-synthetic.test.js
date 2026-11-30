/**
 * Synthetic tests for the ICT signal gate.
 * Run: node --test tests/ict-synthetic.test.js
 */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateICT, normalizeTimestamp } = require("../ict-engine");

const approvedConfig = {
  swingPointRule: "fixture-rule",
  displacementThreshold: 1.5,
  fvgInvalidationRule: "fixture-rule",
  oteRange: [0.62, 0.79],
  sessionTimezone: "UTC",
  killZoneWindows: [],
  minimumRiskReward: 2
};
const confirmedSetup = {
  direction: "BUY",
  sweep: { confirmed: true, timestamp: 1000 },
  mss: { confirmed: true, timestamp: 2000 },
  displacement: { confirmed: true, timestamp: 3000 },
  fvg: { confirmed: true, timestamp: 4000 },
  entry: { confirmed: true, timestamp: 5000 },
  entryPrice: 100,
  stopPrice: 95,
  targetPrice: 110
};
const base = {
  mode: "intraday",
  timeframe: "M15",
  instrument: "TEST",
  config: approvedConfig,
  setup: confirmedSetup
};

test("missing owner-approved configuration safely returns WAIT", () => {
  const result = evaluateICT({ ...base, config: {} });
  assert.equal(result.signal, "WAIT");
  assert.equal(result.reason, "ICT_RULES_NOT_APPROVED");
});

test("valid fully confirmed fixture returns BUY with transparent RR", () => {
  const result = evaluateICT(base);
  assert.equal(result.signal, "BUY");
  assert.equal(result.riskReward, 2);
  assert.equal(result.strategy, "ICT");
});

test("missing confirmation returns WAIT", () => {
  const setup = { ...confirmedSetup, mss: { confirmed: false, timestamp: 2000 } };
  const result = evaluateICT({ ...base, setup });
  assert.equal(result.signal, "WAIT");
  assert.ok(result.missingConfirmations.includes("mss"));
});

test("out-of-order ICT events return WAIT", () => {
  const setup = { ...confirmedSetup, displacement: { confirmed: true, timestamp: 1500 } };
  const result = evaluateICT({ ...base, setup });
  assert.equal(result.reason, "ICT_SEQUENCE_OUT_OF_ORDER");
});

test("invalidated and stale setups return WAIT", () => {
  assert.equal(evaluateICT({ ...base, setup: { ...confirmedSetup, invalidated: true } }).reason, "SETUP_INVALIDATED");
  assert.equal(evaluateICT({ ...base, setup: { ...confirmedSetup, stale: true } }).reason, "SETUP_STALE");
});

test("scalping and intraday timeframe boundaries are enforced", () => {
  assert.equal(evaluateICT({ ...base, mode: "scalping", timeframe: "M15" }).reason, "TIMEFRAME_NOT_ALLOWED");
  assert.equal(evaluateICT({ ...base, mode: "swing", timeframe: "H4" }).reason, "UNSUPPORTED_MODE");
});

test("bad RR geometry and insufficient RR return WAIT", () => {
  assert.equal(evaluateICT({ ...base, setup: { ...confirmedSetup, stopPrice: 100 } }).reason, "INVALID_RISK_GEOMETRY");
  assert.equal(evaluateICT({ ...base, setup: { ...confirmedSetup, targetPrice: 104 } }).reason, "RISK_REWARD_BELOW_MINIMUM");
});

test("timestamp normalization accepts seconds, milliseconds, Date and ISO", () => {
  assert.equal(normalizeTimestamp(1), 1000);
  assert.equal(normalizeTimestamp(1000), 1000000);
  assert.equal(normalizeTimestamp(new Date(2000)), 2000);
  assert.equal(normalizeTimestamp("1970-01-01T00:00:03.000Z"), 3000);
  assert.equal(normalizeTimestamp("not-a-date"), null);
});
