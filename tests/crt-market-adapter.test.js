"use strict";
const assert = require("node:assert/strict");
const { prepareCRTInput, evaluateCRTMarketData, selectSessionReferenceCandle } = require("../crt-market-adapter");

const ref = { epoch: 1, open: 105, high: 110, low: 100, close: 106, completed: true };
const sweep = { epoch: 2, open: 102, high: 106, low: 98, close: 104, completed: true };
const dist = { epoch: 3, open: 102, high: 105, low: 101, close: 104, completed: true };
const inside = { epoch: 2, open: 104, high: 108, low: 102, close: 105, completed: true };
const inside2 = { epoch: 3, open: 105, high: 107, low: 103, close: 106, completed: true };
const laterSweep = { epoch: 4, open: 102, high: 106, low: 98, close: 104, completed: true };
const laterDist = { epoch: 5, open: 102, high: 105, low: 101, close: 104, completed: true };
const ltf = {
  mss: "BULLISH", brokenSwingHigh: 102, close: 103, displacement: true,
  mssTimestamp: 6, displacementTimestamp: 7, retestTimestamp: 8,
  entryZone: { type: "FVG", low: 100.8, high: 101.2, retested: true },
  currentPrice: 101, entryPrice: 101
};
const base = {
  mode: "SCALPING", htfTimeframe: "M15", ltfTimeframe: "M1",
  reference: ref, sweep, ltf, killZoneValid: true,
  options: { requireKillZone: false }
};

const cases = [
  ["CLASSIC_3_CANDLE", { distributionCandle: dist }],
  ["TWO_CANDLE", {}],
  ["INSIDE_BAR", { reference: ref, insideBar: inside, sweep: laterSweep }],
  ["MULTIPLE_INSIDE_CANDLES", { reference: ref, insideCandles: [inside, inside2], sweep: laterSweep }],
  ["MULTIPLE_CANDLE", { reference: ref, sweep, distributionCandles: [dist, laterDist] }],
  ["TIME_BASED_SESSION", { distributionCandle: dist, sessionModel: "SESSION_SWEEP",
    sessionNames: ["NEW_YORK_AM"], sweep: { ...sweep, epoch: "2026-11-28T13:00:00Z" },
    reference: { ...ref, epoch: "2026-11-28T12:00:00Z" },
    distributionCandle: { ...dist, epoch: "2026-11-28T14:00:00Z" },
    ltf: { ...ltf, mssTimestamp: "2026-11-28T15:00:00Z",
      displacementTimestamp: "2026-11-28T15:01:00Z", retestTimestamp: "2026-11-28T15:02:00Z" } }]
];
for (const [model, extra] of cases) {
  const result = prepareCRTInput({ ...base, model, ...extra });
  assert.equal(result.valid, true, model + " adapter payload should prepare");
  assert.equal(result.input.model, model);
  assert.equal(result.input.reference.timestamp !== undefined, true);
  assert.equal(result.input.ltf.mssTimestamp !== undefined, true);
  const evaluated = evaluateCRTMarketData({ ...base, model, ...extra });
  assert.equal(evaluated.signal, "BUY", model + " adapter should preserve a qualified BUY");
}

assert.equal(prepareCRTInput({ ...base, model: "CLASSIC_3_CANDLE",
  distributionCandle: { ...dist, completed: false } }).reason, "CRT_COMPLETED_CANDLE_REQUIRED");
assert.equal(prepareCRTInput({ ...base, model: "CLASSIC_3_CANDLE" }).reason,
  "CRT_COMPLETED_CANDLE_REQUIRED");
assert.equal(prepareCRTInput({ ...base, model: "MULTIPLE_INSIDE_CANDLES",
  insideCandles: [inside] }).reason, "MULTIPLE_INSIDE_CANDLES_REQUIRED");
assert.equal(prepareCRTInput({ ...base, model: "CLASSIC_3_CANDLE",
  mode: "SWING", distributionCandle: dist }).reason, "CRT_TIMEFRAME_PAIR_NOT_APPROVED");
assert.equal(prepareCRTInput({ ...base, model: "CLASSIC_3_CANDLE",
  ltf: { ...ltf, retestTimestamp: undefined }, distributionCandle: dist }).reason,
  "CRT_LTF_CONFIRMATION_TIMESTAMP_REQUIRED");

const good = evaluateCRTMarketData({ ...base, model: "CLASSIC_3_CANDLE", distributionCandle: dist });
assert.equal(good.signal, "BUY");
assert.equal(good.execution, "SIGNAL_ONLY_DEMO");
const missing = evaluateCRTMarketData({ ...base, model: "CLASSIC_3_CANDLE" });
assert.equal(missing.signal, "WAIT");
assert.equal(missing.reason, "CRT_COMPLETED_CANDLE_REQUIRED");


const sellLtf = {
  mss: "BEARISH", brokenSwingLow: 108, close: 107, displacement: true,
  mssTimestamp: 4, displacementTimestamp: 5, retestTimestamp: 6,
  entryZone: { type: "OB", low: 108.8, high: 109.2, retested: true },
  currentPrice: 109, entryPrice: 109
};
const sell = evaluateCRTMarketData({
  ...base, model: "CLASSIC_3_CANDLE",
  sweep: { epoch: 2, open: 108, high: 112, low: 104, close: 106, completed: true },
  distributionCandle: { epoch: 3, open: 108, high: 109, low: 105, close: 106, completed: true },
  ltf: sellLtf
});
assert.equal(sell.signal, "SELL");
const chronologyWait = evaluateCRTMarketData({
  ...base, model: "CLASSIC_3_CANDLE", distributionCandle: dist,
  ltf: { ...ltf, mssTimestamp: 2, displacementTimestamp: 4, retestTimestamp: 5 }
});
assert.equal(chronologyWait.signal, "WAIT");
assert.equal(chronologyWait.reason, "LTF_CONFIRMATION_CHRONOLOGY_INVALID");


const sessionCandles = [
  { epoch: "2026-11-30T06:45:00Z", open: 100, high: 102, low: 99, close: 101, completed: true },
  { epoch: "2026-11-30T07:15:00Z", open: 101, high: 104, low: 100, close: 103, completed: true },
  { epoch: "2026-11-30T07:00:00Z", open: 100, high: 103, low: 99, close: 102, completed: true },
  { epoch: "2026-11-30T07:00:00Z", open: 100, high: 105, low: 98, close: 104, completed: false },\n  { epoch: "2026-11-30T12:15:00Z", open: 101, high: 104, low: 100, close: 103, completed: true },\n  { epoch: "2026-11-30T12:00:00Z", open: 100, high: 103, low: 99, close: 102, completed: true }
];
const selectedReference = selectSessionReferenceCandle(sessionCandles, ["LONDON_OPEN"], "2026-11-30");
assert.equal(selectedReference.valid, true);
assert.equal(selectedReference.session, "LONDON_OPEN");
assert.equal(selectedReference.candle.timestamp, "2026-11-30T07:00:00Z",
  "select the first completed candle opening within the NY session");
const absentReference = selectSessionReferenceCandle(sessionCandles, ["NEW_YORK_AM"], "2026-11-30");
assert.equal(absentReference.valid, true);
assert.equal(absentReference.candle.timestamp, "2026-11-30T12:00:00Z");
assert.equal(selectSessionReferenceCandle(sessionCandles, ["UNKNOWN"], "2026-11-30").valid, false);

const autoReferencePayload = {
  ...base, model: "CLASSIC_3_CANDLE", reference: undefined,
  htfCandles: sessionCandles, sessionDate: "2026-11-30",
  options: { sessions: ["LONDON_OPEN"], requireKillZone: false },
  sweep: { epoch: "2026-11-30T07:30:00Z", open: 102, high: 106, low: 98, close: 104, completed: true },
  distributionCandle: { epoch: "2026-11-30T07:45:00Z", open: 102, high: 105, low: 101, close: 104, completed: true },
  ltf: { ...ltf, mssTimestamp: "2026-11-30T08:00:00Z",
    displacementTimestamp: "2026-11-30T08:01:00Z", retestTimestamp: "2026-11-30T08:02:00Z" }
};
const autoPrepared = prepareCRTInput(autoReferencePayload);
assert.equal(autoPrepared.valid, true);
assert.equal(autoPrepared.input.reference.timestamp, "2026-11-30T07:00:00Z");
assert.equal(autoPrepared.sessionReference.session, "LONDON_OPEN");

console.log("CRT market adapter tests passed");
