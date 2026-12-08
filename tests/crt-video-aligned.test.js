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
  "MPS_ENTRY_RULES_UNDOCUMENTED");

// Model #1 uses the PDF-defined LTF sequence: TBS, thick-body Model #1,
// then a later completed candle close beyond Model #1 high/low.
const t = minute => Date.parse("2026-11-28T08:00:00Z") + minute * 60000;
const bar = (minute, open, high, low, close) =>
  ({ timestamp: t(minute), open, high, low, close, completed: true });
const model1Base = {
  reference: bar(0, 91, 110, 90, 108),
  sweep: bar(1, 92, 103, 89, 95),
  tbs: bar(2, 95, 103, 88, 96),
  model1: bar(3, 95, 98, 94, 97),
  triggerCandle: bar(4, 97, 100, 96, 99),
  direction: "BUY",
  higherTimeframeDirection: "BUY",
  sweepCloseTimestamp: t(2),
  referenceCandleSelected: true,
  pullbackConfirmed: true,
  pointOfInterestConfirmed: true,
  mssConfirmed: true,
  keyLevelType: "FVG",
  entryModel: "MODEL_1",
  options: { minimumRR: 0.5 },
  ltfCandles: [bar(2,95,103,88,96),bar(3,95,98,94,97),bar(4,97,100,96,99)]
};
assert.equal(evaluateVideoAlignedCRT({ ...model1Base, referenceCandleSelected: false }).reason,
  "CRT_TBS_REFERENCE_NOT_SELECTED");
assert.equal(evaluateVideoAlignedCRT({ ...model1Base, higherTimeframeDirection: "SELL" }).reason,
  "CRT_TBS_HTF_DIRECTION_MISMATCH");
assert.equal(evaluateVideoAlignedCRT({ ...model1Base, pullbackConfirmed: false }).reason,
  "CRT_TBS_PULLBACK_NOT_CONFIRMED");
assert.equal(evaluateVideoAlignedCRT({ ...model1Base, pointOfInterestConfirmed: false }).reason,
  "CRT_TBS_KEYLEVEL_POI_NOT_CONFIRMED");
assert.equal(evaluateVideoAlignedCRT({ ...model1Base, mssConfirmed: false }).reason,
  "CRT_TBS_VIDEO_MSS_NOT_CONFIRMED");

const model1Buy = evaluateVideoAlignedCRT(model1Base);
assert.equal(model1Buy.signal, "BUY", model1Buy.reason);
assert.equal(model1Buy.setup, "CRT_TBS_MODEL_1");
assert.equal(model1Buy.entry, 99);
assert.equal(model1Buy.stopLoss, 88);
assert.equal(model1Buy.targets.tp1, 100);
assert.equal(model1Buy.targets.tp2, 110);
assert.equal(model1Buy.management.tp1ClosePercent, 50);

assert.equal(evaluateVideoAlignedCRT({
  ...model1Base, triggerCandle: bar(4, 97, 100, 96, 97)
}).reason, "CRT_MODEL1_FIRST_BREAK_CLOSE_NOT_CONFIRMED");
assert.equal(evaluateVideoAlignedCRT({
  ...model1Base, mssConfirmed: false
}).reason, "CRT_TBS_VIDEO_MSS_NOT_CONFIRMED");

// A generic CRT breakout close must never bypass the classic sweep gate.
assert.equal(evaluateVideoAlignedCRT({
  ...base, sweep: { ...sweep, low: 91, high: 112, close: 111 }
}).reason, "CLOSE_OUTSIDE_OR_ON_BOUNDARY_INVALIDATION");

console.log("CRT video-aligned gate tests passed");
