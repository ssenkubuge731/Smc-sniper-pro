"use strict";
const assert = require("node:assert/strict");
const { prepareCRTInput, evaluateCRTMarketData, selectSessionReferenceCandle, detectCRTSequence, evaluateCRTFromCandles, htfCloseAnchorTimestamp } = require("../crt-market-adapter");

const ref = { epoch: 1, open: 105, high: 110, low: 100, close: 106, completed: true };
const sweep = { epoch: 2, open: 102, high: 106, low: 98, close: 104, completed: true };
const dist = { epoch: 3, open: 102, high: 105, low: 101, close: 104, completed: true };
const inside = { epoch: 2, open: 104, high: 108, low: 102, close: 105, completed: true };
const inside2 = { epoch: 3, open: 105, high: 107, low: 103, close: 106, completed: true };
const laterSweep = { epoch: 4, open: 102, high: 106, low: 98, close: 104, completed: true };
const laterDist = { epoch: 5, open: 102, high: 105, low: 101, close: 104, completed: true };
const ltf = {
  mss: "BULLISH", brokenSwingHigh: 102, close: 103, displacement: true,
  mssTimestamp: 904, displacementTimestamp: 905, retestTimestamp: 906,
  entryZone: { type: "FVG", low: 100.8, high: 101.2, retested: true, provenance: { kind: "FVG",
    firstCandle: { sourceIndex: 4, timestamp: 904.5, open: 100.6, high: 100.8, low: 100.4, close: 100.7, completed: true },
    displacementCandle: { sourceIndex: 5, timestamp: 905, open: 101, high: 101.5, low: 100.9, close: 101.4, completed: true },
    thirdCandle: { sourceIndex: 6, timestamp: 905.5, open: 101.3, high: 101.4, low: 101.2, close: 101.3, completed: true } } },
  displacementBodyRatioThreshold: 0.6,
  retestCandle: { timestamp: 906, open: 101, high: 101.2, low: 100.8, close: 101, completed: true },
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
  const caseLtfRaw = extra.ltf || (model === "MULTIPLE_CANDLE"
    ? { ...ltf, mssTimestamp: 906, displacementTimestamp: 907, retestTimestamp: 908 }
    : ltf);
  const shiftSeconds = (value, delta) => typeof value === "number"
    ? value + delta : new Date(Date.parse(value) + delta * 1000).toISOString();
  const caseLtf = { ...caseLtfRaw,
    entryZone: { ...caseLtfRaw.entryZone, provenance: { ...caseLtfRaw.entryZone.provenance,
      displacementCandle: { ...caseLtfRaw.entryZone.provenance.displacementCandle, timestamp: caseLtfRaw.displacementTimestamp },
      ...(caseLtfRaw.entryZone.type === "FVG" ? {
        firstCandle: { ...caseLtfRaw.entryZone.provenance.firstCandle, timestamp: shiftSeconds(caseLtfRaw.displacementTimestamp, -0.5) },
        thirdCandle: { ...caseLtfRaw.entryZone.provenance.thirdCandle, timestamp: shiftSeconds(caseLtfRaw.displacementTimestamp, 0.5) }
      } : { originCandle: { ...caseLtfRaw.entryZone.provenance.originCandle, timestamp: shiftSeconds(caseLtfRaw.displacementTimestamp, -0.5) } })
    } },
    retestCandle: { ...caseLtfRaw.retestCandle, timestamp: caseLtfRaw.retestTimestamp } };
  const payload = { ...base, model, ...extra, ltf: caseLtf };
  const result = prepareCRTInput(payload);
  assert.equal(result.valid, true, model + " adapter payload should prepare");
  assert.equal(result.input.model, model);
  assert.equal(result.input.reference.timestamp !== undefined, true);
  assert.equal(result.input.ltf.mssTimestamp !== undefined, true);
  const evaluated = evaluateCRTMarketData(payload);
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


const closeAnchoredWait = evaluateCRTMarketData({
  ...base, model: "CLASSIC_3_CANDLE", distributionCandle: dist,
  ltfAnchor: { ...dist, epoch: 9, completed: true },
  ltf
});
assert.equal(closeAnchoredWait.signal, "WAIT");
assert.equal(closeAnchoredWait.reason, "LTF_CONFIRMATION_CHRONOLOGY_INVALID",
  "explicit LTF anchor at HTF close must reject confirmations formed before the HTF candle closes");

// HTF close boundary is open time + selected HTF duration. The first LTF
// confirmation at the exact close boundary is allowed; any earlier event waits.
const exactCloseAllowed = evaluateCRTMarketData({
  ...base, model: "CLASSIC_3_CANDLE", distributionCandle: dist,
  ltf: { ...ltf, mssTimestamp: 903, displacementTimestamp: 904, retestTimestamp: 905,
    entryZone: { ...ltf.entryZone, provenance: { ...ltf.entryZone.provenance,
      firstCandle: { ...ltf.entryZone.provenance.firstCandle, timestamp: 903.5 },
      displacementCandle: { ...ltf.entryZone.provenance.displacementCandle, timestamp: 904 },
      thirdCandle: { ...ltf.entryZone.provenance.thirdCandle, timestamp: 904.5 } } },
    retestCandle: { ...ltf.retestCandle, timestamp: 905 } }
});
assert.equal(exactCloseAllowed.signal, "BUY",
  "LTF confirmation may begin at the HTF close boundary");

const earlyThanClose = evaluateCRTMarketData({
  ...base, model: "CLASSIC_3_CANDLE", distributionCandle: dist,
  ltf: { ...ltf, mssTimestamp: 902, displacementTimestamp: 904, retestTimestamp: 905 }
});
assert.equal(earlyThanClose.signal, "WAIT");
assert.equal(earlyThanClose.reason, "LTF_CONFIRMATION_CHRONOLOGY_INVALID",
  "MSS before the HTF candle close must be rejected");

const good = evaluateCRTMarketData({ ...base, model: "CLASSIC_3_CANDLE", distributionCandle: dist });
assert.equal(good.signal, "BUY");
assert.equal(good.execution, "SIGNAL_ONLY_DEMO");
const missing = evaluateCRTMarketData({ ...base, model: "CLASSIC_3_CANDLE" });
assert.equal(missing.signal, "WAIT");
assert.equal(missing.reason, "CRT_COMPLETED_CANDLE_REQUIRED");


const sellLtf = {
  mss: "BEARISH", brokenSwingLow: 108, close: 107, displacement: true,
  mssTimestamp: 904, displacementTimestamp: 905, retestTimestamp: 906,
  entryZone: { type: "OB", low: 108.8, high: 109.2, retested: true, provenance: { kind: "OB",
    originCandle: { sourceIndex: 4, timestamp: 904.5, open: 109, high: 109.2, low: 108.8, close: 109.1, completed: true },
    interveningCandles: [],
    displacementCandle: { sourceIndex: 5, timestamp: 905, open: 109.1, high: 109.2, low: 108.7, close: 108.75, completed: true } } },
  displacementBodyRatioThreshold: 0.6,
  retestCandle: { timestamp: 906, open: 109, high: 109.2, low: 108.8, close: 109, completed: true },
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
  ltf: { ...ltf, mssTimestamp: 902, displacementTimestamp: 904, retestTimestamp: 905 }
});
assert.equal(chronologyWait.signal, "WAIT");
assert.equal(chronologyWait.reason, "LTF_CONFIRMATION_CHRONOLOGY_INVALID");


const sessionCandles = [
  { epoch: "2026-11-30T06:45:00Z", open: 100, high: 102, low: 99, close: 101, completed: true },
  { epoch: "2026-11-30T07:00:00Z", open: 100, high: 105, low: 98, close: 104, completed: false },
  { epoch: "2026-11-30T07:15:00Z", open: 101, high: 104, low: 100, close: 103, completed: true },
  { epoch: "2026-11-30T12:00:00Z", open: 100, high: 103, low: 99, close: 102, completed: true },
  { epoch: "2026-11-30T12:15:00Z", open: 101, high: 104, low: 100, close: 103, completed: true }
];
const selectedReference = selectSessionReferenceCandle(sessionCandles, ["LONDON_OPEN"], "2026-11-30");
assert.equal(selectedReference.valid, true);
assert.equal(selectedReference.session, "LONDON_OPEN");
assert.equal(selectedReference.candle.timestamp, "2026-11-30T07:15:00Z",
  "skip the incomplete 07:00 reference and select the first completed candle");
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
assert.equal(autoPrepared.input.reference.timestamp, "2026-11-30T07:15:00Z");
assert.equal(autoPrepared.sessionReference.session, "LONDON_OPEN");


const sequenceCandles = [
  { epoch: "2026-11-30T07:00:00Z", open: 105, high: 110, low: 100, close: 106, completed: true },
  { epoch: "2026-11-30T07:15:00Z", open: 104, high: 108, low: 102, close: 105, completed: true },
  { epoch: "2026-11-30T07:30:00Z", open: 102, high: 106, low: 98, close: 104, completed: true },
  { epoch: "2026-11-30T07:45:00Z", open: 102, high: 105, low: 101, close: 104, completed: true },
  { epoch: "2026-11-30T08:00:00Z", open: 104, high: 107, low: 103, close: 106, completed: true }
];
const detectorBase = {
  mode: "SCALPING", htfTimeframe: "M15", ltfTimeframe: "M1",
  htfCandles: sequenceCandles, sessionDate: "2026-11-30",
  options: { sessions: ["LONDON_OPEN"], requireKillZone: false }
};
const detectedModels = [
  ["CLASSIC_3_CANDLE", "distributionCandle"],
  ["TWO_CANDLE", null],
  ["INSIDE_BAR", "insideBar"],
  ["MULTIPLE_INSIDE_CANDLES", "insideCandles"],
  ["MULTIPLE_CANDLE", "distributionCandles"],
  ["TIME_BASED_SESSION", "distributionCandle"]
];
for (const [model] of detectedModels) {
  const inputCandles = model === "INSIDE_BAR"
    ? [sequenceCandles[0], sequenceCandles[1], sequenceCandles[2], sequenceCandles[3]]
    : model === "MULTIPLE_INSIDE_CANDLES"
      ? [sequenceCandles[0],
        { epoch: "2026-11-30T07:15:00Z", open: 104, high: 108, low: 102, close: 105, completed: true },
        { epoch: "2026-11-30T07:30:00Z", open: 105, high: 109, low: 103, close: 106, completed: true },
        { epoch: "2026-11-30T07:45:00Z", open: 102, high: 106, low: 98, close: 104, completed: true }]
      : sequenceCandles;
  const detected = detectCRTSequence({ ...detectorBase, model, htfCandles: inputCandles });
  assert.equal(detected.valid, true, model + " sequence should be detected");
  assert.equal(detected.model, model);
  assert.equal(detected.reference.timestamp, "2026-11-30T07:00:00Z");
  assert.equal(detected.sweep.timestamp, model === "INSIDE_BAR" ? "2026-11-30T07:30:00Z" :
    model === "MULTIPLE_INSIDE_CANDLES" ? "2026-11-30T07:45:00Z" : "2026-11-30T07:30:00Z");
  assert.equal(detected.signal, "WAIT", "detection alone must not generate an entry signal");
}
// Two-Candle CRT requires only Candle 1 (reference) and Candle 2 (sweep).
const twoCandleOnly = detectCRTSequence({
  ...detectorBase, model: "TWO_CANDLE",
  htfCandles: [
    { epoch: "2026-11-30T07:00:00Z", open: 105, high: 110, low: 100, close: 106, completed: true },
    { epoch: "2026-11-30T07:15:00Z", open: 102, high: 106, low: 98, close: 104, completed: true }
  ]
});
assert.equal(twoCandleOnly.valid, true,
  "Two-Candle CRT must not require a third completed HTF candle");
assert.equal(twoCandleOnly.input.sweep.timestamp, "2026-11-30T07:15:00Z");

const noLtfSignal = evaluateCRTFromCandles({ ...detectorBase, model: "CLASSIC_3_CANDLE" });
assert.equal(noLtfSignal.signal, "WAIT");
assert.equal(noLtfSignal.reason, "LTF_MSS_NOT_CONFIRMED");
const invalidBreach = detectCRTSequence({
  ...detectorBase, model: "TWO_CANDLE",
  htfCandles: [sequenceCandles[0],
    { epoch: "2026-11-30T07:15:00Z", open: 101, high: 108, low: 98, close: 99, completed: true },
    sequenceCandles[2]]
});
assert.equal(invalidBreach.valid, false);
assert.equal(invalidBreach.reason, "CLOSE_OUTSIDE_OR_ON_BOUNDARY_INVALIDATION");
const insufficientSequence = detectCRTSequence({
  ...detectorBase, model: "MULTIPLE_CANDLE",
  htfCandles: sequenceCandles.slice(0, 4)
});
assert.equal(insufficientSequence.valid, false);
assert.equal(insufficientSequence.reason, "CRT_MULTIPLE_DISTRIBUTION_CANDLES_NOT_FOUND");


// Intraday candles can use elapsed duration, but D1 must use the broker's
// explicit period close so DST/server-day boundaries cannot leak future data.
assert.equal(htfCloseAnchorTimestamp({ epoch: "2026-12-01T10:00:00Z" }, "H1"),
  "2026-12-01T10:59:59.999Z");
assert.equal(htfCloseAnchorTimestamp({ epoch: "2026-12-01T08:00:00Z" }, "H4"),
  "2026-12-01T11:59:59.999Z");
assert.equal(htfCloseAnchorTimestamp({ epoch: "2026-12-01T08:00:00Z" }, "M15"),
  "2026-12-01T08:14:59.999Z");
assert.equal(htfCloseAnchorTimestamp({ epoch: "2026-03-08T05:00:00Z" }, "D1"), null,
  "D1 without broker close metadata must fail closed across DST");
assert.equal(htfCloseAnchorTimestamp({
  epoch: "2026-03-08T05:00:00Z", close_time: "2026-03-09T04:00:00Z"
}, "D1"), "2026-03-09T03:59:59.999Z",
  "explicit 23-hour broker D1 candle boundary must be honored");
assert.equal(htfCloseAnchorTimestamp({
  epoch: "2026-03-08T05:00:00Z", closeTime: "2026-03-08T04:59:59Z"
}, "D1"), null, "a close boundary before candle open must be rejected");

const tuesdayBase = {
  ...detectorBase,
  mode: "INTRADAY", htfTimeframe: "D1", ltfTimeframe: "H1",
  model: "TIME_BASED_SESSION",
  sessionModel: "TUESDAY_REVERSAL",
  options: { sessions: ["LONDON_OPEN"], requireKillZone: false },
  htfCandles: [
    { epoch: "2026-11-30T13:00:00Z", open: 105, high: 110, low: 100, close: 106, completed: true },
    { epoch: "2026-12-01T07:30:00Z", open: 102, high: 106, low: 98, close: 104, completed: true },
    { epoch: "2026-12-02T13:00:00Z", close_time: "2026-12-03T13:00:00Z", open: 104, high: 109, low: 103, close: 108, completed: true }
  ]
};
const tuesdayBuy = detectCRTSequence(tuesdayBase);
assert.equal(tuesdayBuy.valid, true, "Tuesday low sweep with Wednesday bullish distribution should be detected");
assert.equal(tuesdayBuy.input.sessionModel, "TUESDAY_REVERSAL");
assert.equal(tuesdayBuy.input.reference.high, 110);
assert.equal(tuesdayBuy.input.reference.low, 100);
assert.equal(tuesdayBuy.input.sweep.timestamp, "2026-12-01T07:30:00Z");
assert.equal(tuesdayBuy.input.distributionCandle.timestamp, "2026-12-02T13:00:00Z");
assert.equal(tuesdayBuy.signal, "WAIT", "HTF Tuesday sequence alone must not signal an entry");

const tuesdaySell = detectCRTSequence({
  ...tuesdayBase,
  htfCandles: [
    tuesdayBase.htfCandles[0],
    { epoch: "2026-12-01T07:30:00Z", open: 108, high: 112, low: 104, close: 106, completed: true },
    { epoch: "2026-12-03T13:00:00Z", close_time: "2026-12-04T13:00:00Z", open: 108, high: 109, low: 103, close: 104, completed: true }
  ]
});
assert.equal(tuesdaySell.valid, true, "Tuesday high sweep with Thursday bearish distribution should be detected");

const noTuesdaySession = detectCRTSequence({
  ...tuesdayBase,
  options: { sessions: ["ASIAN"], requireKillZone: false }
});
assert.equal(noTuesdaySession.valid, false);
assert.equal(noTuesdaySession.reason, "TUESDAY_REVERSAL_SESSION_SWEEP_NOT_FOUND");

const wrongWeekday = detectCRTSequence({
  ...tuesdayBase,
  htfCandles: [
    tuesdayBase.htfCandles[0],
    { epoch: "2026-12-02T07:30:00Z", open: 102, high: 106, low: 98, close: 104, completed: true },
    tuesdayBase.htfCandles[2]
  ]
});
assert.equal(wrongWeekday.valid, false);

const tuesdayInvalidClose = detectCRTSequence({
  ...tuesdayBase,
  htfCandles: [
    tuesdayBase.htfCandles[0],
    { epoch: "2026-12-01T07:30:00Z", open: 101, high: 106, low: 98, close: 99, completed: true },
    tuesdayBase.htfCandles[2]
  ]
});
assert.equal(tuesdayInvalidClose.valid, false);
assert.equal(tuesdayInvalidClose.reason, "CLOSE_OUTSIDE_OR_ON_BOUNDARY_INVALIDATION");

const unfinishedTuesday = detectCRTSequence({
  ...tuesdayBase,
  htfCandles: [
    tuesdayBase.htfCandles[0],
    { ...tuesdayBase.htfCandles[1], completed: false },
    tuesdayBase.htfCandles[2]
  ]
});
assert.equal(unfinishedTuesday.valid, false, "unfinished Tuesday sweep must be ignored");

const noMidweekDistribution = detectCRTSequence({
  ...tuesdayBase,
  htfCandles: tuesdayBase.htfCandles.slice(0, 2)
});
assert.equal(noMidweekDistribution.valid, false);
assert.equal(noMidweekDistribution.reason,
  "TUESDAY_REVERSAL_REQUIRES_MONDAY_RANGE_TUESDAY_SWEEP_AND_WEDNESDAY_THURSDAY_DISTRIBUTION");


const tuesdayLtfOptions = { pivotLeft: 1, pivotRight: 1, minimumDisplacementBodyRatio: 0.6 };
const tuesdayLtfTime = minute => new Date(Date.parse("2026-12-03T13:00:00Z") + minute * 60000).toISOString();
const tuesdayBuyLtf = [
  {open:10,high:11,low:9,close:10},
  {open:10,high:12,low:9.5,close:11},
  {open:11,high:11.5,low:8,close:9},
  {open:9,high:10,low:8.5,close:9.5},
  {open:9.5,high:11,low:9,close:10.5},
  {open:10.5,high:13,low:10,close:12.8},
  {open:12.8,high:14,low:12.7,close:13.9},
  {open:13.8,high:14.2,low:13.5,close:14},
  {open:13.8,high:13.9,low:13.2,close:13.4}
].map((bar, i) => ({
  ...bar, epoch: tuesdayLtfTime(i + 1),
  open: bar.open + 90, high: bar.high + 90,
  low: bar.low + 90, close: bar.close + 90, completed: true
}));
const tuesdayEndToEndBuy = evaluateCRTFromCandles({
  ...tuesdayBase,
  htfCandles: [
    {epoch:"2026-11-30T13:00:00Z",open:110,high:135,low:100,close:115,completed:true},
    {epoch:"2026-12-01T07:30:00Z",open:102,high:116,low:90,close:110,completed:true},
    {epoch:"2026-12-02T13:00:00Z",close_time:"2026-12-03T13:00:00Z",open:110,high:120,low:108,close:118,completed:true}
  ],
  ltfCandles: tuesdayBuyLtf, ltfOptions: tuesdayLtfOptions
});
assert.equal(tuesdayEndToEndBuy.signal, "BUY", "Tuesday reversal BUY must pass HTF, LTF, retest and RR gates");
assert.equal(tuesdayEndToEndBuy.setup, "TUESDAY_REVERSAL");
assert.equal(tuesdayEndToEndBuy.execution, "SIGNAL_ONLY_DEMO");
assert.ok(tuesdayEndToEndBuy.rr >= 2);

const tuesdaySellLtf = tuesdayBuyLtf.map((bar, i) => ({
  ...bar,
  epoch: new Date(Date.parse("2026-12-04T13:00:00Z") + (i + 1) * 60000).toISOString(),
  open: 240 - bar.open, high: 240 - bar.low,
  low: 240 - bar.high, close: 240 - bar.close
}));
const tuesdayEndToEndSell = evaluateCRTFromCandles({
  ...tuesdayBase,
  htfCandles: [
    {epoch:"2026-11-30T13:00:00Z",open:125,high:135,low:100,close:120,completed:true},
    {epoch:"2026-12-01T07:30:00Z",open:130,high:145,low:115,close:125,completed:true},
    {epoch:"2026-12-03T13:00:00Z",close_time:"2026-12-04T13:00:00Z",open:125,high:127,low:115,close:118,completed:true}
  ],
  ltfCandles: tuesdaySellLtf, ltfOptions: tuesdayLtfOptions
});
assert.equal(tuesdayEndToEndSell.signal, "SELL", "Tuesday reversal SELL must pass full confirmation and RR gates: " + tuesdayEndToEndSell.reason);
assert.equal(tuesdayEndToEndSell.setup, "TUESDAY_REVERSAL");
assert.ok(tuesdayEndToEndSell.rr >= 2);

const tuesdayMissingLtfSettings = evaluateCRTFromCandles({
  ...tuesdayBase, ltfCandles: tuesdayBuyLtf
});
assert.equal(tuesdayMissingLtfSettings.signal, "WAIT");
assert.equal(tuesdayMissingLtfSettings.reason, "CRT_LTF_PIVOT_SETTINGS_REQUIRED");

const tuesdayEarlyLtf = evaluateCRTFromCandles({
  ...tuesdayBase,
  ltfCandles: tuesdayBuyLtf.map((bar, i) => ({
    ...bar, epoch: new Date(Date.parse("2026-12-01T07:31:00Z") + i * 60000).toISOString()
  })),
  ltfOptions: tuesdayLtfOptions
});
assert.equal(tuesdayEarlyLtf.signal, "WAIT");
assert.equal(tuesdayEarlyLtf.reason, "CRT_LTF_NOT_ENOUGH_COMPLETED_CANDLES");


assert.equal(detectCRTSequence({...detectorBase,htfCandles:[sequenceCandles[0],sequenceCandles[2],sequenceCandles[1],...sequenceCandles.slice(3)]}).reason,
  "CRT_HTF_CANDLE_TIMESTAMP_ORDER_INVALID", "out-of-order HTF feed must not be silently sorted");
assert.equal(detectCRTSequence({...detectorBase,htfCandles:[...sequenceCandles.slice(0,2),sequenceCandles[1],...sequenceCandles.slice(2)]}).reason,
  "CRT_HTF_CANDLE_TIMESTAMP_ORDER_INVALID", "duplicate HTF timestamps must fail closed");
assert.equal(selectSessionReferenceCandle([{...sessionCandles[0],completed:false}],["LONDON_OPEN"],"2026-11-30").reason,
  "CRT_SESSION_REFERENCE_CANDLE_NOT_FOUND", "an incomplete HTF candle cannot be selected as the reference");
console.log("CRT market adapter tests passed");
