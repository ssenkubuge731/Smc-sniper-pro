"use strict";
const assert = require("node:assert/strict");
const { evaluateVideoAlignedCRT } = require("../crt-video-aligned.js");

const reference = { open: 100, high: 110, low: 90, close: 105, timestamp: Date.parse("2026-11-28T06:00:00Z") };
const sweep = { open: 92, high: 103, low: 88, close: 95, timestamp: Date.parse("2026-11-28T07:00:00Z") };
const distributionCandle = { open: 95, high: 106, low: 94, close: 104, timestamp: Date.parse("2026-11-28T08:00:00Z") };
const ltf = {
  mss: "BULLISH", brokenSwingHigh: 101, close: 102, displacement: true,
  mssTimestamp: Date.parse("2026-11-28T08:10:00Z"),
  displacementTimestamp: Date.parse("2026-11-28T08:15:00Z"),
  retestTimestamp: Date.parse("2026-11-28T08:20:00Z"),
  entryZone: { type: "FVG", low: 94, high: 96, retested: true },
  currentPrice: 95, entryPrice: 95
};
const base = {
  reference, sweep, distributionCandle, ltf,
  referenceCandleSelected: true,
  higherTimeframeDirection: "BUY",
  pullbackConfirmed: true,
  pointOfInterestConfirmed: true,
  killZoneTimestamp: Date.parse("2026-11-28T07:00:00Z"),
  options: { sessions: ["LONDON_OPEN"], minimumRR: 0.1 }
};

assert.equal(evaluateVideoAlignedCRT({ ...base, referenceCandleSelected: false }).reason,
  "REFERENCE_CANDLE_NOT_SELECTED");
assert.equal(evaluateVideoAlignedCRT({ ...base, higherTimeframeDirection: "SELL" }).reason,
  "HTF_DIRECTION_NOT_ALIGNED");
assert.equal(evaluateVideoAlignedCRT({ ...base, pullbackConfirmed: false }).reason,
  "PULLBACK_NOT_CONFIRMED");
assert.equal(evaluateVideoAlignedCRT({ ...base, pointOfInterestConfirmed: false }).reason,
  "POINT_OF_INTEREST_NOT_CONFIRMED");
assert.equal(evaluateVideoAlignedCRT({ ...base, killZoneTimestamp: undefined }).reason,
  "VIDEO_ENTRY_MODEL_NOT_SELECTED",
  "kill-zone timing is optional unless explicitly enabled");
assert.equal(evaluateVideoAlignedCRT({
  ...base, killZoneTimestamp: undefined, options: { ...base.options, requireKillZone: true }
}).reason, "SWEEP_TIME_NOT_PROVIDED",
  "an explicitly enabled kill-zone filter requires a real sweep timestamp");
assert.equal(evaluateVideoAlignedCRT({
  ...base, options: { ...base.options, requireDailyBias: true }, dailyBias: "SELL"
}).reason, "DAILY_BIAS_MISMATCH",
  "daily bias remains an opt-in filter");

const corePassed = evaluateVideoAlignedCRT(base);
assert.equal(corePassed.stage, "CORE_SETUP_CONFIRMED");
assert.equal(corePassed.signal, "WAIT");
assert.equal(corePassed.reason, "VIDEO_ENTRY_MODEL_NOT_SELECTED");

assert.equal(evaluateVideoAlignedCRT({ ...base, entryModel: "MPS" }).reason,
  "VIDEO_ENTRY_MODEL_RULES_UNDOCUMENTED");
assert.equal(evaluateVideoAlignedCRT({ ...base, entryModel: "MODEL_1" }).reason,
  "VIDEO_ENTRY_MODEL_RULES_UNDOCUMENTED");

// A breakout close must never pass the core sweep gate.
assert.equal(evaluateVideoAlignedCRT({
  ...base, sweep: { ...sweep, low: 91, high: 112, close: 111 }
}).reason, "CLOSE_OUTSIDE_OR_ON_BOUNDARY_INVALIDATION");

console.log("CRT video-aligned gate tests passed");