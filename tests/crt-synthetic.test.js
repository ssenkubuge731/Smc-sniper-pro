"use strict";
const assert = require("node:assert/strict");
const { classifySweep, evaluateCRT: rawEvaluateCRT, isInCrtKillZone, getNewYorkMinute, validateCRTTimeframePair, validateCRTModel } = require("../crt-engine");
function evaluateCRT(input) {
  const side = input.sweep && input.reference && input.sweep.low < input.reference.low ? "BUY" : "SELL";
  const defaultDistribution = side === "BUY"
    ? { open: 102, high: 105, low: 101, close: 104, timestamp: 3 }
    : { open: 108, high: 109, low: 105, close: 106, timestamp: 3 };
  return rawEvaluateCRT({ distributionCandle: defaultDistribution, ...input });
}

const ref = { open: 105, high: 110, low: 100, close: 106, timestamp: 1 };
const buySweep = { open: 102, high: 106, low: 98, close: 104, timestamp: 2 };
const sellSweep = { open: 108, high: 112, low: 104, close: 106, timestamp: 2 };
const goodLtfBuy = {
  mss: "BULLISH", brokenSwingHigh: 102, close: 103, displacement: true,
  mssTimestamp: 4, displacementTimestamp: 5, retestTimestamp: 6,
  mssIndex: 3,
  mssBrokenPivot: { type: "HIGH", price: 102, index: 0, timestamp: 2, confirmedAt: 1 },
  mssStopPivot: { type: "LOW", price: 99, index: 1, timestamp: 3, confirmedAt: 2 },
  entryZone: { type: "FVG", low: 100.8, high: 101.2, retested: true, provenance: { kind: "FVG",
    firstCandle: { sourceIndex: 4, timestamp: 4.5, open: 100.6, high: 100.8, low: 100.4, close: 100.7, completed: true },
    displacementCandle: { sourceIndex: 5, timestamp: 5, open: 101, high: 101.5, low: 100.9, close: 101.4, completed: true },
    thirdCandle: { sourceIndex: 6, timestamp: 5.5, open: 101.3, high: 101.4, low: 101.2, close: 101.3, completed: true } } },
  displacementBodyRatioThreshold: 0.6,
  retestCandle: { timestamp: 6, open: 101, high: 101.2, low: 100.8, close: 101, completed: true },
  currentPrice: 101, entryPrice: 101
};
function withZoneEvidenceTimes(ltf, displacementTimestamp, retestTimestamp) {
  const shift = (value, seconds) => {
    if (typeof value === "number") return value + seconds * (Math.abs(value) < 1e12 ? 1 : 1000);
    return new Date(Date.parse(value) + seconds * 1000).toISOString();
  };
  const p = ltf.entryZone.provenance;
  const provenance = { ...p,
    displacementCandle: { ...p.displacementCandle, timestamp: displacementTimestamp },
    ...(p.kind === "FVG" ? {
      firstCandle: { ...p.firstCandle, timestamp: shift(displacementTimestamp, -0.5) },
      thirdCandle: { ...p.thirdCandle, timestamp: shift(displacementTimestamp, 0.5) }
    } : { originCandle: { ...p.originCandle, timestamp: shift(displacementTimestamp, -0.5) } })
  };
  return { ...ltf, displacementTimestamp, retestTimestamp,
    entryZone: { ...ltf.entryZone, provenance },
    retestCandle: { ...ltf.retestCandle, timestamp: retestTimestamp } };
}
const goodLtfSell = {
  mss: "BEARISH", brokenSwingLow: 108, close: 107, displacement: true,
  mssTimestamp: 4, displacementTimestamp: 5, retestTimestamp: 6,
  mssIndex: 3,
  mssBrokenPivot: { type: "LOW", price: 108, index: 0, timestamp: 2, confirmedAt: 1 },
  mssStopPivot: { type: "HIGH", price: 110, index: 1, timestamp: 3, confirmedAt: 2 },
  entryZone: { type: "OB", low: 108.8, high: 109.2, retested: true, provenance: { kind: "OB",
    originCandle: { sourceIndex: 4, timestamp: 4.5, open: 109, high: 109.2, low: 108.8, close: 109.1, completed: true },
    interveningCandles: [],
    displacementCandle: { sourceIndex: 5, timestamp: 5, open: 109.1, high: 109.2, low: 108.7, close: 108.75, completed: true } } },
  displacementBodyRatioThreshold: 0.6,
  retestCandle: { timestamp: 6, open: 109, high: 109.2, low: 108.8, close: 109, completed: true },
  currentPrice: 109, entryPrice: 109
};

assert.equal(rawEvaluateCRT({ model: "TWO_CANDLE", reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, retestCandle: undefined }
}).reason, "LTF_RETEST_CANDLE_EVIDENCE_INVALID",
  "a retested boolean and timestamp cannot replace completed midpoint-crossing candle evidence");
assert.equal(rawEvaluateCRT({ model: "TWO_CANDLE", reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, retestCandle: { ...goodLtfBuy.retestCandle, low: 101.1 } }
}).reason, "LTF_RETEST_CANDLE_EVIDENCE_INVALID",
  "a candle missing the midpoint cannot qualify as a retest");
assert.equal(rawEvaluateCRT({ model: "TWO_CANDLE", reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, retestCandle: { ...goodLtfBuy.retestCandle, timestamp: 5 } }
}).reason, "LTF_RETEST_CANDLE_EVIDENCE_INVALID",
  "retest candle timestamp must be strictly after displacement");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, entryZone: { type: "FVG", low: 99, high: 100, retested: true } }
}).reason, "CRT_ENTRY_ZONE_PROVENANCE_INVALID",
  "a plausible-looking zone without formation-candle provenance must be rejected");
assert.equal(classifySweep(ref, buySweep).direction, "BUY");
assert.equal(classifySweep(ref, sellSweep).direction, "SELL");
assert.equal(classifySweep(ref, { ...buySweep, close: 99 }).reason,
  "CLOSE_OUTSIDE_OR_ON_BOUNDARY_INVALIDATION");
assert.equal(classifySweep(ref, { ...buySweep, close: 100 }).valid, false,
  "close exactly on CRL is not strictly inside");
assert.equal(classifySweep(ref, { ...buySweep, high: 111 }).reason, "BOTH_SIDES_SWEPT");
assert.equal(classifySweep(ref, { ...buySweep, low: 101 }).reason, "NO_RANGE_SWEEP");

// Documented variants are recognized; only explicitly implemented variants pass validation.
assert.equal(validateCRTModel("CLASSIC_3_CANDLE").valid, true);
for (const model of [
  "TWO_CANDLE", "INSIDE_BAR"
]) {
  if (model === "TWO_CANDLE" || model === "INSIDE_BAR" || model === "MULTIPLE_INSIDE_CANDLES" || model === "MULTIPLE_CANDLE") continue;
  assert.equal(validateCRTModel(model).reason, "CRT_MODEL_VARIANT_NOT_IMPLEMENTED");
  assert.equal(rawEvaluateCRT({ model, reference: ref, sweep: buySweep }).signal, "WAIT");
}
assert.equal(validateCRTModel("UNKNOWN").reason, "CRT_MODEL_NOT_RECOGNIZED");
assert.equal(validateCRTModel("TWO_CANDLE").valid, true);
assert.equal(validateCRTModel("INSIDE_BAR").valid, true);
assert.equal(validateCRTModel("MULTIPLE_INSIDE_CANDLES").valid, true);
assert.equal(validateCRTModel("MULTIPLE_CANDLE").valid, true);
assert.equal(validateCRTModel("TIME_BASED_SESSION").valid, true);

// Inside-bar CRT: Candle 2 remains fully inside Candle 1; Candle 3/later
// performs the sweep. LTF confirmation must follow the sweep candle.
const insideBar = { open: 105, high: 108, low: 102, close: 106, timestamp: 1.5 };
const insideBuy = rawEvaluateCRT({
  model: "INSIDE_BAR", reference: ref, insideBar, sweep: buySweep,
  killZoneValid: true, ltf: goodLtfBuy, nextBuySideLiquidity: 118
});
assert.equal(insideBuy.signal, "BUY");
assert.equal(insideBuy.setup, "INSIDE_BAR");
assert.equal(insideBuy.targets.tp1, 105);
assert.equal(insideBuy.targets.tp2, 110);
assert.equal(insideBuy.targets.tp3, 118);
const insideSell = rawEvaluateCRT({
  model: "INSIDE_BAR", reference: ref, insideBar, sweep: sellSweep,
  killZoneValid: true, ltf: goodLtfSell, nextSellSideLiquidity: 92
});
assert.equal(insideSell.signal, "SELL");
assert.equal(insideSell.setup, "INSIDE_BAR");
assert.equal(rawEvaluateCRT({
  model: "INSIDE_BAR", reference: ref,
  insideBar: { ...insideBar, high: 111 }, sweep: buySweep,
  killZoneValid: true, ltf: goodLtfBuy
}).reason, "SECOND_CANDLE_NOT_INSIDE_REFERENCE_RANGE");
assert.equal(rawEvaluateCRT({
  model: "INSIDE_BAR", reference: ref, insideBar,
  sweep: { ...buySweep, timestamp: 1.5 },
  killZoneValid: true, ltf: goodLtfBuy
}).reason, "INSIDE_BAR_SEQUENCE_CHRONOLOGY_INVALID");
assert.equal(rawEvaluateCRT({
  model: "INSIDE_BAR", reference: ref, insideBar,
  sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, mssTimestamp: 2 }
}).reason, "LTF_CONFIRMATION_CHRONOLOGY_INVALID");
assert.equal(rawEvaluateCRT({
  model: "INSIDE_BAR", reference: ref,
  insideBar: { ...insideBar, low: 99 }, sweep: buySweep,
  killZoneValid: true, ltf: goodLtfBuy
}).reason, "SECOND_CANDLE_NOT_INSIDE_REFERENCE_RANGE");


// Multiple-inside-candles CRT: at least two completed candles consolidate
// within Candle 1's original range; the later sweep candle starts the setup.
const insideCandles = [
  { open: 105, high: 108, low: 102, close: 106, timestamp: 1.5 },
  { open: 106, high: 109, low: 103, close: 104, timestamp: 1.75 }
];
const multiInsideBuy = rawEvaluateCRT({
  model: "MULTIPLE_INSIDE_CANDLES", reference: ref, insideCandles,
  sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy,
  nextBuySideLiquidity: 118
});
assert.equal(multiInsideBuy.signal, "BUY");
assert.equal(multiInsideBuy.setup, "MULTIPLE_INSIDE_CANDLES");
assert.equal(multiInsideBuy.targets.tp1, 105);
assert.equal(multiInsideBuy.targets.tp2, 110);
assert.equal(multiInsideBuy.targets.tp3, 118);
const multiInsideSell = rawEvaluateCRT({
  model: "MULTIPLE_INSIDE_CANDLES", reference: ref, insideCandles,
  sweep: sellSweep, killZoneValid: true, ltf: goodLtfSell,
  nextSellSideLiquidity: 92
});
assert.equal(multiInsideSell.signal, "SELL");
assert.equal(multiInsideSell.setup, "MULTIPLE_INSIDE_CANDLES");
assert.equal(rawEvaluateCRT({
  model: "MULTIPLE_INSIDE_CANDLES", reference: ref,
  insideCandles: [insideCandles[0]], sweep: buySweep,
  killZoneValid: true, ltf: goodLtfBuy
}).reason, "MULTIPLE_INSIDE_CANDLES_REQUIRED");
assert.equal(rawEvaluateCRT({
  model: "MULTIPLE_INSIDE_CANDLES", reference: ref,
  insideCandles: [insideCandles[0], { ...insideCandles[1], high: 111 }],
  sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy
}).reason, "MULTIPLE_CANDLES_NOT_INSIDE_REFERENCE_RANGE");
assert.equal(rawEvaluateCRT({
  model: "MULTIPLE_INSIDE_CANDLES", reference: ref,
  insideCandles: [insideCandles[0], { ...insideCandles[1], timestamp: 1.5 }],
  sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy
}).reason, "MULTIPLE_INSIDE_SEQUENCE_CHRONOLOGY_INVALID");
assert.equal(rawEvaluateCRT({
  model: "MULTIPLE_INSIDE_CANDLES", reference: ref,
  insideCandles, sweep: { ...buySweep, timestamp: 1.75 },
  killZoneValid: true, ltf: goodLtfBuy
}).reason, "MULTIPLE_INSIDE_SEQUENCE_CHRONOLOGY_INVALID");


// Multiple-Candle CRT: after the reference and sweep, distribution progresses
// over at least two completed candles. No maximum count or numeric threshold.
const multiDistributionBuy = [
  { open: 104, high: 106, low: 103, close: 105, timestamp: 3 },
  { open: 105, high: 108, low: 104, close: 107, timestamp: 3.5 }
];
const multiDistributionSell = [
  { open: 106, high: 107, low: 104, close: 105, timestamp: 3 },
  { open: 105, high: 106, low: 102, close: 103, timestamp: 3.5 }
];
const multiCandleBuy = rawEvaluateCRT({
  model: "MULTIPLE_CANDLE", reference: ref, sweep: buySweep,
  distributionCandles: multiDistributionBuy, killZoneValid: true,
  ltf: { ...goodLtfBuy, mssTimestamp: 4, displacementTimestamp: 5, retestTimestamp: 6 },
  nextBuySideLiquidity: 118
});
assert.equal(multiCandleBuy.signal, "BUY");
assert.equal(multiCandleBuy.setup, "MULTIPLE_CANDLE");
assert.equal(multiCandleBuy.targets.tp1, 105);
assert.equal(multiCandleBuy.targets.tp2, 110);
assert.equal(multiCandleBuy.targets.tp3, 118);
const multiCandleSell = rawEvaluateCRT({
  model: "MULTIPLE_CANDLE", reference: ref, sweep: sellSweep,
  distributionCandles: multiDistributionSell, killZoneValid: true,
  ltf: { ...goodLtfSell, mssTimestamp: 4, displacementTimestamp: 5, retestTimestamp: 6 },
  nextSellSideLiquidity: 92
});
assert.equal(multiCandleSell.signal, "SELL");
assert.equal(multiCandleSell.setup, "MULTIPLE_CANDLE");
assert.equal(rawEvaluateCRT({
  model: "MULTIPLE_CANDLE", reference: ref, sweep: buySweep,
  distributionCandles: [multiDistributionBuy[0]], killZoneValid: true, ltf: goodLtfBuy
}).reason, "MULTIPLE_DISTRIBUTION_CANDLES_REQUIRED");
assert.equal(rawEvaluateCRT({
  model: "MULTIPLE_CANDLE", reference: ref, sweep: buySweep,
  distributionCandles: [multiDistributionBuy[0], { ...multiDistributionBuy[1], timestamp: 3 }],
  killZoneValid: true, ltf: goodLtfBuy
}).reason, "MULTIPLE_CANDLE_SEQUENCE_CHRONOLOGY_INVALID");
assert.equal(rawEvaluateCRT({
  model: "MULTIPLE_CANDLE", reference: ref, sweep: buySweep,
  distributionCandles: [
    multiDistributionBuy[0],
    { open: 105, high: 106, low: 102, close: 103, timestamp: 3.5 }
  ], killZoneValid: true, ltf: goodLtfBuy
}).reason, "MULTIPLE_CANDLE_DISTRIBUTION_NOT_CONFIRMED");
assert.equal(rawEvaluateCRT({
  model: "MULTIPLE_CANDLE", reference: ref, sweep: buySweep,
  distributionCandles: [
    multiDistributionBuy[0],
    { ...multiDistributionBuy[1], high: 108, low: 104, close: 107, timestamp: 3.5 }
  ], killZoneValid: true,
  ltf: { ...goodLtfBuy, mssTimestamp: 3.5 }
}).reason, "LTF_CONFIRMATION_CHRONOLOGY_INVALID");


// Session sweep: sweep candle must occur inside the selected NY session.
const sessionRef = { ...ref, timestamp: "2026-11-30T12:00:00Z" };
const canonicalWindowTestSweep = { ...buySweep, timestamp: "2026-11-30T13:30:00Z" };
const canonicalWindowTestDistribution = { open: 102, high: 106, low: 101, close: 105, timestamp: "2026-11-30T15:00:00Z" };
const canonicalWindowTestLtf = withZoneEvidenceTimes({ ...goodLtfBuy, mssTimestamp: "2026-11-30T15:05:00Z" }, "2026-11-30T15:10:00Z", "2026-11-30T15:15:00Z");
const sessionResult = rawEvaluateCRT({ model:"TIME_BASED_SESSION", sessionModel:"SESSION_SWEEP", reference:sessionRef, sweep:canonicalWindowTestSweep, distributionCandle:canonicalWindowTestDistribution, sessionNames:["NEW_YORK_AM"], ltf:canonicalWindowTestLtf, nextBuySideLiquidity:118 });
assert.equal(sessionResult.signal, "BUY");
assert.equal(sessionResult.setup, "SESSION_SWEEP");
assert.equal(rawEvaluateCRT({ model:"TIME_BASED_SESSION", sessionModel:"SESSION_SWEEP", reference:sessionRef, sweep:{...canonicalWindowTestSweep,timestamp:"2026-11-30T16:00:00Z"}, distributionCandle:canonicalWindowTestDistribution, sessionNames:["NEW_YORK_AM"], ltf:goodLtfBuy }).reason, "SESSION_SWEEP_OUTSIDE_SELECTED_WINDOW");

// Tuesday reversal: Monday range, Tuesday session sweep, Wed/Thu distribution.
const mondayRange = { ...ref, timestamp:"2026-11-30T12:00:00Z" };
const tuesdaySweep = { ...buySweep, timestamp:"2026-12-01T13:30:00Z" };
const wednesdayDist = { ...canonicalWindowTestDistribution, timestamp:"2026-12-02T15:00:00Z" };
const tuesdayLtf = withZoneEvidenceTimes({ ...goodLtfBuy, mssTimestamp:"2026-12-02T15:05:00Z" }, "2026-12-02T15:10:00Z", "2026-12-02T15:15:00Z");
const tuesdayResult = rawEvaluateCRT({ model:"TIME_BASED_SESSION", sessionModel:"TUESDAY_REVERSAL", reference:mondayRange, sweep:tuesdaySweep, distributionCandle:wednesdayDist, sessionNames:["NEW_YORK_AM"], ltf:tuesdayLtf, nextBuySideLiquidity:118 });
assert.equal(tuesdayResult.signal, "BUY");
assert.equal(tuesdayResult.setup, "TUESDAY_REVERSAL");
const prematureTuesdayLtf = {
  ...tuesdayLtf,
  mssTimestamp:"2026-12-01T13:35:00Z",
  displacementTimestamp:"2026-12-01T13:40:00Z",
  retestTimestamp:"2026-12-01T13:45:00Z",
  retestCandle: { ...tuesdayLtf.retestCandle, timestamp:"2026-12-01T13:45:00Z" }
};
assert.equal(rawEvaluateCRT({
  model:"TIME_BASED_SESSION", sessionModel:"TUESDAY_REVERSAL",
  reference:mondayRange, sweep:tuesdaySweep, distributionCandle:wednesdayDist,
  sessionNames:["NEW_YORK_AM"], ltf:prematureTuesdayLtf
}).reason, "LTF_CONFIRMATION_CHRONOLOGY_INVALID",
  "Tuesday reversal LTF confirmations must wait until after Wednesday/Thursday distribution");
assert.equal(rawEvaluateCRT({
  model:"TIME_BASED_SESSION", sessionModel:"SESSION_SWEEP",
  reference:sessionRef, sweep:canonicalWindowTestSweep, distributionCandle:canonicalWindowTestDistribution,
  sessionNames:["NOT_A_SESSION"], ltf:canonicalWindowTestLtf
}).reason, "SESSION_NAME_NOT_RECOGNIZED",
  "unknown session selections must be rejected explicitly");
assert.equal(rawEvaluateCRT({ model:"TIME_BASED_SESSION", sessionModel:"TUESDAY_REVERSAL", reference:mondayRange, sweep:{...tuesdaySweep,timestamp:"2026-11-30T13:30:00Z"}, distributionCandle:wednesdayDist, sessionNames:["NEW_YORK_AM"], ltf:goodLtfBuy }).reason, "TUESDAY_REVERSAL_REQUIRES_MONDAY_RANGE_AND_TUESDAY_SWEEP");
assert.equal(rawEvaluateCRT({ model:"TIME_BASED_SESSION", sessionModel:"TUESDAY_REVERSAL", reference:mondayRange, sweep:tuesdaySweep, distributionCandle:{...wednesdayDist,timestamp:"2026-12-05T15:00:00Z"}, sessionNames:["NEW_YORK_AM"], ltf:goodLtfBuy }).reason, "TUESDAY_REVERSAL_DISTRIBUTION_MUST_FOLLOW_ON_WEDNESDAY_OR_THURSDAY");

// Two-candle CRT: reference range + completed sweep candle, then LTF confirmation.
// No third HTF distribution candle is required; confirmation timestamps follow the sweep.
const twoCandleBuy = rawEvaluateCRT({
  model: "TWO_CANDLE", reference: ref, sweep: buySweep,
  killZoneValid: true, ltf: goodLtfBuy, nextBuySideLiquidity: 118
});
assert.equal(twoCandleBuy.signal, "BUY");
assert.equal(twoCandleBuy.setup, "TWO_CANDLE");
assert.equal(twoCandleBuy.targets.tp1, 105);
assert.equal(twoCandleBuy.targets.tp2, 110);
assert.equal(twoCandleBuy.targets.tp3, 118);
const twoCandleSell = rawEvaluateCRT({
  model: "TWO_CANDLE", reference: ref, sweep: sellSweep,
  killZoneValid: true, ltf: goodLtfSell, nextSellSideLiquidity: 92
});
assert.equal(twoCandleSell.signal, "SELL");
assert.equal(twoCandleSell.setup, "TWO_CANDLE");
assert.equal(rawEvaluateCRT({
  model: "TWO_CANDLE", reference: ref, sweep: { ...buySweep, close: 99 },
  killZoneValid: true, ltf: goodLtfBuy
}).reason, "CLOSE_OUTSIDE_OR_ON_BOUNDARY_INVALIDATION");
assert.equal(rawEvaluateCRT({
  model: "TWO_CANDLE", reference: ref,
  sweep: { ...buySweep, timestamp: 1 },
  killZoneValid: true, ltf: goodLtfBuy
}).reason, "TWO_CANDLE_CHRONOLOGY_INVALID");
assert.equal(rawEvaluateCRT({
  model: "TWO_CANDLE", reference: ref, sweep: buySweep,
  killZoneValid: true, ltf: { ...goodLtfBuy, mssTimestamp: 2 }
}).reason, "LTF_CONFIRMATION_CHRONOLOGY_INVALID");

// Approved CRT timeframe pairings are explicit and mode-specific.
for (const [mode, htf, ltf] of [
  ["SCALPING", "M15", "M1"], ["SCALPING", "H1", "M5"],
  ["INTRADAY", "H4", "M15"], ["INTRADAY", "H4", "M5"],
  ["INTRADAY", "D1", "H1"], ["INTRADAY", "D1", "M15"]
]) {
  assert.equal(validateCRTTimeframePair(mode, htf, ltf).valid, true,
    `approved pairing ${mode} ${htf}->${ltf}`);
}
for (const [mode, htf, ltf] of [
  ["SCALPING", "M15", "M5"], ["SCALPING", "H4", "M1"],
  ["INTRADAY", "D1", "M5"], ["INTRADAY", "H1", "M5"],
  ["SWING", "D1", null], ["SWING", "W1", null], ["SWING", "W1", "H4"], ["UNKNOWN", "H4", "M5"]
]) {
  assert.equal(validateCRTTimeframePair(mode, htf, ltf).valid, false,
    `reject unapproved pairing ${mode} ${htf}->${ltf}`);
}
assert.equal(rawEvaluateCRT({
  reference: ref, sweep: buySweep,
  distributionCandle: { open: 102, high: 105, low: 101, close: 104, timestamp: 3 },
  mode: "SCALPING", htfTimeframe: "H1", ltfTimeframe: "M1",
  killZoneValid: true, ltf: goodLtfBuy
}).reason, "CRT_TIMEFRAME_PAIR_NOT_APPROVED",
  "signal evaluation must reject a timeframe pair outside the selected mode");


assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, mssTimestamp: undefined }
}).reason, "LTF_CONFIRMATION_CHRONOLOGY_INVALID",
  "LTF confirmation must have timestamps after Candle 3");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, displacementTimestamp: 3.5 }
}).reason, "LTF_CONFIRMATION_CHRONOLOGY_INVALID",
  "MSS/displacement/retest cannot precede completed Candle 3");

assert.equal(rawEvaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy
}).reason, "DISTRIBUTION_CANDLE_MISSING_OR_INVALID",
  "Candle 3 must be supplied; sweep alone cannot create a CRT setup");
assert.equal(rawEvaluateCRT({
  reference: ref, sweep: buySweep,
  distributionCandle: { open: 102, high: 105, low: 101, close: 104, timestamp: 1.5 },
  killZoneValid: true, ltf: goodLtfBuy
}).reason, "THREE_CANDLE_CHRONOLOGY_INVALID",
  "Candle 1, Candle 2 and Candle 3 must be chronological");
assert.equal(rawEvaluateCRT({
  reference: ref, sweep: buySweep,
  distributionCandle: { open: 104, high: 105, low: 101, close: 102, timestamp: 3 },
  killZoneValid: true, ltf: goodLtfBuy
}).reason, "DISTRIBUTION_CANDLE_DIRECTION_NOT_CONFIRMED",
  "bullish CRT requires a bullish completed distribution candle");

const buy = evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy,
  nextBuySideLiquidity: 118, options: { minimumRR: 2 }
});
assert.equal(buy.signal, "BUY");
assert.equal(buy.targets.tp1, 105);
assert.equal(buy.targets.tp2, 110);
assert.equal(buy.targets.tp3, 118);
assert.equal(buy.execution, "SIGNAL_ONLY_DEMO");

const sell = evaluateCRT({
  reference: ref, sweep: sellSweep, killZoneValid: true, ltf: goodLtfSell,
  nextSellSideLiquidity: 92, options: { minimumRR: 2 }
});
assert.equal(sell.signal, "SELL");
assert.equal(sell.targets.tp1, 105);
assert.equal(sell.targets.tp2, 100);
assert.equal(sell.targets.tp3, 92);

assert.equal(evaluateCRT({ reference: ref, sweep: buySweep, killZoneValid: true, ltf: {} }).reason,
  "LTF_MSS_NOT_CONFIRMED");
assert.equal(evaluateCRT({ reference: ref, sweep: buySweep, ltf: goodLtfBuy }).reason,
  "KILL_ZONE_NOT_CONFIRMED", "kill-zone filter is mandatory by default");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, ltf: goodLtfBuy,
  options: { requireKillZone: false }
}).signal, "BUY", "kill-zone is a configurable timing filter, not a standalone signal");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, displacement: false }
}).reason, "LTF_DISPLACEMENT_NOT_CONFIRMED");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, entryZone: { ...goodLtfBuy.entryZone, retested: false } }
}).reason, "FVG_OR_OB_RETEST_NOT_CONFIRMED");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy,
  options: { requireDailyBias: true }, dailyBias: "SELL"
}).reason, "DAILY_BIAS_MISMATCH");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy,
  options: { blockHighImpactNews: true }, highImpactNews: true
}).reason, "HIGH_IMPACT_NEWS");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy,
  options: { tuesdaySweepOnly: true }, weekday: 1
}).reason, "TUESDAY_MODEL_ONLY");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy,
  options: { respectWeeklyLevels: true }, weeklyContext: { blocked: true }
}).reason, "WEEKLY_CONTEXT_BLOCK");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy,
  options: { requireKeyLevelConfluence: true }, keyLevelConfluence: false
}).reason, "NO_KEY_LEVEL_CONFLUENCE");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy,
  options: { requireKillZone: true }, killZoneValid: false
}).reason, "KILL_ZONE_NOT_CONFIRMED");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy,
  options: { minimumRR: 5 }
}).reason, "MINIMUM_RR_NOT_MET");

// Selecting the experimental MSS stop must never silently fall back to the
// sweep extreme when the required structural pivot is missing or invalid.
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy,
  options: { useMssSwingStop: true }
}).reason, "MSS_STOP_PIVOT_NOT_CONFIRMED_OR_INVALID");
assert.equal(evaluateCRT({
  reference: ref, sweep: sellSweep, killZoneValid: true, ltf: goodLtfSell,
  options: { useMssSwingStop: true, requireKillZone: false }
}).reason, "MSS_STOP_PIVOT_NOT_CONFIRMED_OR_INVALID");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, mssSwingLow: 101.0 },
  options: { useMssSwingStop: true }
}).reason, "MSS_STOP_PIVOT_NOT_CONFIRMED_OR_INVALID",
  "MSS pivot inside the entry zone is not a valid structural stop");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, mssSwingLow: 99 },
  options: { useMssSwingStop: true }
}).signal, "BUY", "valid MSS stop below the entry zone is accepted");
assert.equal(evaluateCRT({
  reference: ref, sweep: sellSweep, killZoneValid: true,
  ltf: { ...goodLtfSell, mssSwingHigh: 109.5,
    mssStopPivot: { ...goodLtfSell.mssStopPivot, price: 109.5 } },
  options: { useMssSwingStop: true, requireKillZone: false }
}).signal, "SELL", "valid MSS stop above the SELL entry zone is accepted");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy
}).signal, "BUY", "default sweep-stop mode remains unchanged");

// Provenance must match the numeric stop and the broken-swing sequence;
// a plausible stop price alone is not sufficient evidence.
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, mssStopPivot: { ...goodLtfBuy.mssStopPivot, index: 0 } },
  options: { useMssSwingStop: true }
}).reason, "MSS_STOP_PIVOT_NOT_CONFIRMED_OR_INVALID");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, mssStopPivot: { ...goodLtfBuy.mssStopPivot, price: 98 } },
  options: { useMssSwingStop: true }
}).reason, "MSS_STOP_PIVOT_NOT_CONFIRMED_OR_INVALID");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, mssStopPivot: { ...goodLtfBuy.mssStopPivot, type: "HIGH" } },
  options: { useMssSwingStop: true }
}).reason, "MSS_STOP_PIVOT_NOT_CONFIRMED_OR_INVALID");



assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, entryPrice: 99.5 }
}).reason, "INVALID_ENTRY_OR_STOP_GEOMETRY",
  "BUY stop must be below entry and entry must be inside the retested zone");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true,
  ltf: { ...goodLtfBuy, currentPrice: 99.5, entryZone: { ...goodLtfBuy.entryZone, low: 99, high: 100, provenance: { ...goodLtfBuy.entryZone.provenance, firstCandle: { ...goodLtfBuy.entryZone.provenance.firstCandle, open: 98.8, high: 99, low: 98.5, close: 98.9 }, thirdCandle: { ...goodLtfBuy.entryZone.provenance.thirdCandle, open: 100.2, high: 100.5, low: 100, close: 100.3 } } },
    retestCandle: { timestamp: 6, open: 99.5, high: 100, low: 99, close: 99.5, completed: true } }
}).reason, "INVALID_ENTRY_OR_STOP_GEOMETRY",
  "entry must be inside the retested FVG/OB");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy,
  options: { respectWeeklyLevels: true }
}).reason, "WEEKLY_CONTEXT_BLOCK",
  "enabled weekly filter must WAIT when weekly context is missing");
assert.equal(evaluateCRT({
  reference: ref, sweep: buySweep, killZoneValid: true, ltf: goodLtfBuy,
  nextBuySideLiquidity: 108
}).targets.tp3, null, "TP3 behind TP2 must not be used");

// Timestamp normalization: accept Unix seconds, milliseconds, ISO strings, and Date.
const nyLondonOpenWinter = Date.parse("2026-11-28T07:00:00Z");
const nyLondonOpenSummer = Date.parse("2026-07-15T06:00:00Z");
assert.equal(getNewYorkMinute(nyLondonOpenWinter / 1000), 120,
  "Unix seconds must normalize to the correct NY wall-clock minute");
assert.equal(getNewYorkMinute(nyLondonOpenWinter), 120,
  "Unix milliseconds must preserve the correct NY wall-clock minute");
assert.equal(getNewYorkMinute(new Date(nyLondonOpenSummer)), 120,
  "Date objects must be supported");
assert.equal(getNewYorkMinute("2026-07-15T06:00:00Z"), 120,
  "ISO timestamps must be supported");
assert.equal(getNewYorkMinute("not-a-time"), null, "invalid timestamp returns null");

// NY DST transitions in 2026: clocks change on March 8 and November 1.
// The kill-zone is evaluated in NY local time rather than fixed UTC.
assert.equal(isInCrtKillZone(Date.parse("2026-03-08T11:00:00Z") / 1000, ["NEW_YORK_AM"]), true,
  "NY DST spring transition: 07:00 EDT is the inclusive start");
assert.equal(isInCrtKillZone(Date.parse("2026-03-08T14:00:00Z") / 1000, ["NEW_YORK_AM"]), false,
  "NY DST spring transition: 10:00 EDT is exclusive end");
assert.equal(isInCrtKillZone(Date.parse("2026-11-01T12:00:00Z") / 1000, ["NEW_YORK_AM"]), true,
  "NY DST fall transition: 07:00 EST is inclusive start");
assert.equal(isInCrtKillZone(Date.parse("2026-11-01T15:00:00Z") / 1000, ["NEW_YORK_AM"]), false,
  "NY DST fall transition: 10:00 EST is exclusive end");

// UK/US DST mismatch period: New York session conversion stays tied to NY,
// despite London clocks having already changed (or not yet changed).
assert.equal(getNewYorkMinute(Date.parse("2026-03-20T11:00:00Z") / 1000), 420,
  "during the UK/US spring DST mismatch, NY 07:00 remains correctly detected");
assert.equal(getNewYorkMinute(Date.parse("2026-10-30T11:00:00Z") / 1000), 420,
  "during the UK/US autumn DST mismatch, NY 07:00 remains correctly detected");

const winterLondon = Date.parse("2026-11-28T07:00:00Z"); // 02:00 New York EST
const summerLondon = Date.parse("2026-07-15T06:00:00Z"); // 02:00 New York EDT
assert.equal(getNewYorkMinute(winterLondon), 120);
assert.equal(getNewYorkMinute(summerLondon), 120);
assert.equal(isInCrtKillZone(winterLondon, ["LONDON_OPEN"]), true);
assert.equal(isInCrtKillZone(Date.parse("2026-11-28T13:00:00Z"), ["NEW_YORK_AM"]), true);
assert.equal(isInCrtKillZone(Date.parse("2026-11-28T19:00:00Z"), ["NEW_YORK_AM"]), false);
assert.equal(isInCrtKillZone(Date.parse("2026-11-28T07:00:00Z"), ["LONDON_OPEN"]), true,
  "London session start is inclusive");
assert.equal(isInCrtKillZone(Date.parse("2026-11-28T10:00:00Z"), ["LONDON_OPEN"]), false,
  "London session end is exclusive");
assert.equal(isInCrtKillZone(Date.parse("2026-11-28T13:00:00Z"), ["ASIAN"]), false,
  "selected session list is respected");
assert.equal(isInCrtKillZone(Date.parse("2026-11-28T07:00:00Z"), ["NOT_A_SESSION"]), false,
  "unknown session names fail closed");
assert.equal(isInCrtKillZone(Date.parse("2026-11-28T07:00:00Z"), "LONDON_OPEN"), false,
  "session selection must be an array");
assert.equal(rawEvaluateCRT({
  model: "TIME_BASED_SESSION", reference: ref, sweep: buySweep,
  distributionCandle: { open: 102, high: 105, low: 101, close: 104, timestamp: 3 },
  options: { sessions: ["NOT_A_SESSION"] }, sessionNames: ["LONDON_OPEN"],
  ltf: goodLtfBuy
}).reason, "SESSION_NAME_NOT_RECOGNIZED",
  "invalid canonical options.sessions must be rejected, not overridden by legacy sessionNames");
const sessionCanonicalRegressionTimestamp = Date.parse("2026-11-28T07:00:00Z"); // 02:00 New York
const sessionCanonicalRegressionReference = { ...ref, timestamp: sessionCanonicalRegressionTimestamp - 7200000 };
const sessionCanonicalRegressionSweep = { ...buySweep, timestamp: sessionCanonicalRegressionTimestamp };
const sessionCanonicalRegressionDistribution = { open: 102, high: 105, low: 101, close: 104, timestamp: sessionCanonicalRegressionTimestamp + 3600000 };
const sessionCanonicalRegressionLtf = withZoneEvidenceTimes({
  ...goodLtfBuy,
  mssTimestamp: sessionCanonicalRegressionTimestamp + 7200000
}, sessionCanonicalRegressionTimestamp + 10800000, sessionCanonicalRegressionTimestamp + 14400000);
assert.equal(rawEvaluateCRT({
  model: "TIME_BASED_SESSION", reference: sessionCanonicalRegressionReference, sweep: sessionCanonicalRegressionSweep,
  distributionCandle: sessionCanonicalRegressionDistribution,
  options: { sessions: ["LONDON_OPEN"] }, sessionNames: ["NEW_YORK_AM"],
  ltf: sessionCanonicalRegressionLtf
}).signal, "BUY",
  "options.sessions is the canonical session selection for the session model");
assert.equal(rawEvaluateCRT({
  model: "TIME_BASED_SESSION", reference: sessionCanonicalRegressionReference,
  sweep: sessionCanonicalRegressionSweep,
  distributionCandle: sessionCanonicalRegressionDistribution,
  killZoneTimestamp: Date.parse("2026-11-28T13:00:00Z"),
  options: { sessions: ["LONDON_OPEN"] }, ltf: sessionCanonicalRegressionLtf
}).reason, "SESSION_SWEEP_OUTSIDE_SELECTED_WINDOW",
  "explicit killZoneTimestamp must use the same canonical session selection in session-model validation");
assert.equal(rawEvaluateCRT({
  reference: ref, sweep: buySweep,
  distributionCandle: { open: 102, high: 105, low: 101, close: 104, timestamp: 3 },
  killZoneTimestamp: Date.parse("2026-11-28T11:59:00Z"),
  killZoneValid: true, options: { sessions: ["LONDON_OPEN"] }, ltf: goodLtfBuy
}).reason, "KILL_ZONE_NOT_CONFIRMED",
  "actual manipulation timestamp overrides an optimistic upstream boolean");
assert.equal(rawEvaluateCRT({
  reference: ref, sweep: buySweep,
  distributionCandle: { open: 102, high: 105, low: 101, close: 104, timestamp: 3 },
  killZoneTimestamp: Date.parse("2026-11-28T07:00:00Z"),
  options: { sessions: ["LONDON_OPEN"] }, ltf: goodLtfBuy
}).signal, "BUY", "actual manipulation timestamp inside selected session is accepted");



const backtestSessionSweepOpen = Date.parse("2026-11-28T11:00:00Z"); // 06:00 New York, outside NY AM
const backtestLtfSweepClose = Date.parse("2026-11-28T12:05:00Z"); // 07:05 New York, inside NY AM
assert.equal(rawEvaluateCRT({
  model: "TWO_CANDLE",
  reference: { ...ref, timestamp: backtestSessionSweepOpen - 3600000 },
  sweep: { ...buySweep, timestamp: backtestSessionSweepOpen },
  killZoneTimestamp: backtestLtfSweepClose,
  options: { sessions: ["NEW_YORK_AM"] },
  ltf: withZoneEvidenceTimes({ ...goodLtfBuy, mssTimestamp: backtestLtfSweepClose + 60000 },
    backtestLtfSweepClose + 120000, backtestLtfSweepClose + 180000)
}).signal, "BUY",
  "backtest must filter the actual LTF sweep/reclaim close in-session, not the HTF sweep candle open");
assert.equal(rawEvaluateCRT({
  model: "TWO_CANDLE",
  reference: { ...ref, timestamp: backtestSessionSweepOpen - 3600000 },
  sweep: { ...buySweep, timestamp: backtestSessionSweepOpen },
  killZoneTimestamp: backtestSessionSweepOpen,
  options: { sessions: ["NEW_YORK_AM"] },
  ltf: withZoneEvidenceTimes({ ...goodLtfBuy, mssTimestamp: backtestLtfSweepClose + 60000 },
    backtestLtfSweepClose + 120000, backtestLtfSweepClose + 180000)
}).reason, "KILL_ZONE_NOT_CONFIRMED",
  "HTF sweep candle open outside the kill-zone must not be used as the LTF session-confirmation timestamp");

console.log("CRT synthetic tests: timeframe pairing and signal-gate assertions passed");
