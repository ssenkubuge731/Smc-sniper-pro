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
assert.equal(ambiguousEntry.outcome, "AMBIGUOUS_ENTRY_BAR_STOP_FIRST");
assert.equal(ambiguousEntry.resultR, -1);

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
assert.equal(summary.resolved, 4);
assert.equal(summary.winRatePct, 25);
assert.equal(summary.expectancyR, -0.55);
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
const sellPartialThenStop = resolveHalfAtOneROutcome({
  candles: [bar(2, 100, 101, 95, 96), bar(3, 96, 106, 96, 98)],
  side: "SELL", entry: 100, stopLoss: 105, target: 90, startTimestamp: 1
});
assert.equal(sellPartialThenStop.outcome, "STOP_AFTER_PARTIAL");
assert.equal(sellPartialThenStop.partialAtOneR, true);
assert.equal(sellPartialThenStop.resultR, 0); // SELL partial +0.5R, runner stop -0.5R
const partialStopSummary = summarizeOutcomes([partialThenStop, sellPartialThenStop]);
assert.equal(partialStopSummary.trades, 2);
assert.equal(partialStopSummary.partialStopAfterOneR, 2);
assert.equal(partialStopSummary.resolved, 2);
assert.equal(partialStopSummary.invalid, 0);
assert.equal(partialStopSummary.wins, 0);
assert.equal(partialStopSummary.losses, 0);
assert.equal(partialStopSummary.grossR, 0);
assert.equal(partialStopSummary.expectancyR, 0);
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
  candles: [bar(2, 100, 106, 94, 101)], side: "BUY", entry: 100,
  stopLoss: 95, target: 110, startTimestamp: 1
});
assert.equal(ambiguousPartialBar.outcome, "LOSS");
assert.equal(ambiguousPartialBar.resultR, -1); // stop-first, partial not credited
console.log("CRT partial-at-1R outcome tests passed");

const sameBarMilestoneAndTarget = resolveHalfAtOneROutcome({
  candles: [bar(2, 100, 111, 99, 109)], side: "BUY", entry: 100,
  stopLoss: 95, target: 110, startTimestamp: 1
});
assert.equal(sameBarMilestoneAndTarget.resultR, 1.5);
assert.equal(sameBarMilestoneAndTarget.partialAtOneR, true);
assert.equal(sameBarMilestoneAndTarget.ambiguous, true);

// Stop-method comparisons must use the same partial-profit policy for both stops.
// A narrower MSS stop reaches +1R sooner; a later runner stop should therefore
// net 0R after the shared 50% partial, not a full-position -1R.
const pairedSweepStop = resolveHalfAtOneROutcome({
  candles: [bar(2, 100, 103, 99, 102), bar(3, 102, 102, 96, 97)],
  side: "BUY", entry: 100, stopLoss: 95, target: 110, startTimestamp: 1
});
const pairedMssStop = resolveHalfAtOneROutcome({
  candles: [bar(2, 100, 103, 99, 102), bar(3, 102, 102, 96, 97)],
  side: "BUY", entry: 100, stopLoss: 97, target: 110, startTimestamp: 1
});
assert.equal(pairedSweepStop.outcome, "OPEN_AT_DATA_END");
assert.equal(pairedMssStop.outcome, "STOP_AFTER_PARTIAL");
assert.equal(pairedMssStop.resultR, 0, "MSS-stop outcome must retain same 50% partial accounting");
console.log("CRT paired stop comparison policy tests passed");
