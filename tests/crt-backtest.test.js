"use strict";
const assert = require("node:assert/strict");
const { resolveTargetOutcome, resolveHalfAtOneROutcome, summarizeOutcomes } = require("../crt-backtest");

const bar = (timestamp, open, high, low, close) =>
  ({ timestamp, open, high, low, close, completed: true });

const win = resolveTargetOutcome({
  candles: [bar(2, 100, 105, 99, 104)], side: "BUY",
  entry: 100, stopLoss: 95, target: 104, startTimestamp: 1
});
assert.equal(win.outcome, "WIN");
assert.equal(win.resultR, 0.8);

const loss = resolveTargetOutcome({
  candles: [bar(2, 98, 99, 94, 96)], side: "BUY",
  entry: 100, stopLoss: 95, target: 110, startTimestamp: 1
});
assert.equal(loss.outcome, "LOSS");
assert.equal(loss.resultR, -1);

const ambiguous = resolveTargetOutcome({
  candles: [bar(2, 100, 111, 94, 105)], side: "BUY",
  entry: 100, stopLoss: 95, target: 110, startTimestamp: 1
});
assert.equal(ambiguous.outcome, "AMBIGUOUS_STOP_FIRST");
assert.equal(ambiguous.resultR, -1);
assert.equal(ambiguous.ambiguous, true);

const open = resolveTargetOutcome({
  candles: [bar(2, 100, 103, 99, 102), bar(20, 102, 104, 100, 103)], side: "BUY",
  entry: 100, stopLoss: 95, target: 110, startTimestamp: 1, maxHoldingMs: 10000
});
assert.equal(open.outcome, "OPEN_AT_HORIZON");
assert.equal(open.markToMarketR, 0.4);

// Regression: the runner must supply bars past the maximum holding period.
// Without the first post-horizon candle, the result is indistinguishable from
// the dataset ending early and must be labelled OPEN_AT_DATA_END.
const dataEnd = resolveTargetOutcome({
  candles: [bar(2, 100, 103, 99, 102), bar(9, 102, 104, 100, 103)],
  side: "BUY", entry: 100, stopLoss: 95, target: 110,
  startTimestamp: 1, maxHoldingMs: 10000
});
assert.equal(dataEnd.outcome, "OPEN_AT_DATA_END");
const horizonWithBoundary = resolveTargetOutcome({
  candles: [bar(2, 100, 103, 99, 102), bar(9, 102, 104, 100, 103),
    bar(12, 103, 104, 101, 103)],
  side: "BUY", entry: 100, stopLoss: 95, target: 110,
  startTimestamp: 1, maxHoldingMs: 10000
});
assert.equal(horizonWithBoundary.outcome, "OPEN_AT_HORIZON");
assert.equal(horizonWithBoundary.markToMarketR, 0.6);


const ambiguousEntry = resolveTargetOutcome({
  candles: [bar(3, 100, 102, 99, 101)], side: "BUY",
  entry: 100, stopLoss: 95, target: 110, startTimestamp: 1,
  entryCandle: bar(2, 100, 111, 94, 105)
});
assert.equal(ambiguousEntry.outcome, "AMBIGUOUS_ENTRY_BAR");
assert.equal(ambiguousEntry.resultR, undefined);

const beyondHorizon = resolveTargetOutcome({
  candles: [bar(20, 100, 111, 99, 110)], side: "BUY",
  entry: 100, stopLoss: 95, target: 110, startTimestamp: 1, maxHoldingMs: 10
});
assert.equal(beyondHorizon.outcome, "NO_FUTURE_BARS");

const summary = summarizeOutcomes([win, loss, ambiguous, open, ambiguousEntry]);
assert.equal(summary.trades, 5);
assert.equal(summary.wins, 1);
assert.equal(summary.losses, 1);
assert.equal(summary.ambiguousStopFirst, 1);
assert.equal(summary.ambiguousEntryBar, 1);
assert.equal(summary.openAtHorizon, 1);
assert.equal(summary.resolved, 3);
assert.equal(summary.ambiguousEntryBar, 1);
assert.equal(summary.winRatePct, 33.33);
assert.equal(summary.expectancyR, -0.4);
assert.equal(summary.invalid, 0);
console.log("CRT backtest outcome accounting tests passed");

// CRT partial-profit model: 50% closes at +1R; original stop remains on the runner.
const partialThenTarget = resolveHalfAtOneROutcome({
  candles: [bar(2, 100, 111, 100, 105)], side: "BUY", entry: 100, stopLoss: 95,
  target: 110, startTimestamp: 1
});
assert.equal(partialThenTarget.outcome, "WIN");
assert.equal(partialThenTarget.partialAtOneR, true);
assert.equal(partialThenTarget.resultR, 1.5); // 0.5R realized + 0.5 * 2R runner
const partialThenStop = resolveHalfAtOneROutcome({
  candles: [bar(2, 100, 105, 99, 104), bar(3, 104, 104, 94, 96)],
  side: "BUY", entry: 100, stopLoss: 95, target: 110, startTimestamp: 1
});
assert.equal(partialThenStop.outcome, "STOP_AFTER_PARTIAL");
assert.equal(partialThenStop.resultR, 0); // partial +0.5R, runner stopped -0.5R

const partialOpenAtHorizon = resolveHalfAtOneROutcome({
  candles: [bar(2, 100, 103, 99, 102), bar(20, 102, 104, 100, 103)],
  side: "BUY", entry: 100, stopLoss: 95, target: 110,
  startTimestamp: 1, maxHoldingMs: 10000
});
assert.equal(partialOpenAtHorizon.outcome, "OPEN_AT_HORIZON");
assert.equal(partialOpenAtHorizon.markToMarketR, 0.4);
const partialOpenAtDataEnd = resolveHalfAtOneROutcome({
  candles: [bar(2, 100, 103, 99, 102)],
  side: "BUY", entry: 100, stopLoss: 95, target: 110,
  startTimestamp: 1, maxHoldingMs: 10000
});
assert.equal(partialOpenAtDataEnd.outcome, "OPEN_AT_DATA_END");
const sellPartialThenStop = resolveHalfAtOneROutcome({
  candles: [bar(2, 100, 101, 95, 96), bar(3, 96, 106, 96, 98)],
  side: "SELL", entry: 100, stopLoss: 105, target: 90, startTimestamp: 1
});
assert.equal(sellPartialThenStop.outcome, "STOP_AFTER_PARTIAL");
assert.equal(sellPartialThenStop.partialAtOneR, true);
assert.equal(sellPartialThenStop.resultR, 0); // SELL partial +0.5R, runner stop -0.5R
const stopBeforePartial = resolveHalfAtOneROutcome({
  candles: [bar(2, 100, 102, 94, 96)], side: "BUY", entry: 100,
  stopLoss: 95, target: 110, startTimestamp: 1
});
assert.equal(stopBeforePartial.outcome, "LOSS");
assert.equal(stopBeforePartial.resultR, -1);
const targetBeforePartial = resolveHalfAtOneROutcome({
  candles: [bar(2, 100, 103, 99, 102)], side: "BUY", entry: 100,
  stopLoss: 95, target: 102.5, startTimestamp: 1
});
assert.equal(targetBeforePartial.resultR, 0.5); // target below 1R closes full position
const ambiguousPartialBar = resolveHalfAtOneROutcome({
  candles: [], side: "BUY", entry: 100,
  stopLoss: 95, target: 110, startTimestamp: 1,
  entryCandle: bar(2, 100, 106, 94, 101)
});
assert.equal(ambiguousPartialBar.outcome, "AMBIGUOUS_ENTRY_BAR");
assert.equal(ambiguousPartialBar.resultR, undefined); // fill/stop order unresolved
console.log("CRT partial-at-1R outcome tests passed");

const sameBarMilestoneAndTarget = resolveHalfAtOneROutcome({
  candles: [bar(2, 100, 111, 99, 109)], side: "BUY", entry: 100,
  stopLoss: 95, target: 110, startTimestamp: 1
});
assert.equal(sameBarMilestoneAndTarget.resultR, 1.5);
assert.equal(sameBarMilestoneAndTarget.partialAtOneR, true);
assert.equal(sameBarMilestoneAndTarget.ambiguous, true);


// Regression: a +1R partial followed by the original stop is a resolved
// break-even outcome, not an invalid trade.
const partialStopSummary = summarizeOutcomes([partialThenStop, partialThenTarget]);
assert.equal(partialStopSummary.trades, 2);
assert.equal(partialStopSummary.partialStops, 1);
assert.equal(partialStopSummary.wins, 1);
assert.equal(partialStopSummary.resolved, 2);
assert.equal(partialStopSummary.winRatePct, 50);
assert.equal(partialStopSummary.expectancyR, 0.75);
assert.equal(partialStopSummary.grossR, 1.5);
assert.equal(partialStopSummary.invalid, 0);
console.log("CRT partial-stop summary regression passed");


// EURUSD report regression: actual outcome label is AMBIGUOUS_ENTRY_BAR.
const { isAmbiguousEntryOutcome, classifyEntryOutcomes, roundCostPriceUnits } = require("../crt-backtest");
assert.equal(isAmbiguousEntryOutcome("AMBIGUOUS_ENTRY_BAR"), true);
assert.equal(isAmbiguousEntryOutcome("AMBIGUOUS_ENTRY_BAR_STOP_FIRST"), true);
assert.equal(isAmbiguousEntryOutcome("AMBIGUOUS_STOP_FIRST"), false);
assert.deepEqual(classifyEntryOutcomes([
  "WIN", "LOSS", "OPEN_AT_HORIZON", "AMBIGUOUS_ENTRY_BAR",
  "AMBIGUOUS_ENTRY_BAR_STOP_FIRST", "INVALID", undefined
]), {
  eligibleSignals: 7, cleanEntryBars: 3, ambiguousEntryBars: 2,
  invalidOrMissingEntryBars: 2
});
assert.equal(roundCostPriceUnits(0.0000123456), 0.00001235);
assert.equal(roundCostPriceUnits(0.000000004), 0);
console.log("CRT EURUSD report classification and cost precision regressions passed");
