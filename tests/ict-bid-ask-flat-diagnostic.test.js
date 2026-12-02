const test = require("node:test");
const assert = require("node:assert/strict");
const { analyzePairs, parseCsv } = require("../ict-bid-ask-flat-diagnostic");

test("pairs BID and ASK strictly by timestamp and reports flat-side differences", () => {
  const bid = [
    {timestamp:0,open:10,high:10,low:10,close:10},
    {timestamp:60000,open:10,high:11,low:10,close:11},
    {timestamp:120000,open:11,high:11,low:11,close:11}
  ];
  const ask = [
    {timestamp:0,open:10.1,high:10.2,low:10.1,close:10.1},
    {timestamp:60000,open:10.1,high:11.1,low:10.1,close:11.1},
    {timestamp:180000,open:11.2,high:11.2,low:11.2,close:11.2}
  ];
  const r = analyzePairs(bid, ask);
  assert.equal(r.matchedTimestamps, 2);
  assert.equal(r.unmatchedBidTimestamps, 1);
  assert.equal(r.unmatchedAskTimestamps, 1);
  assert.equal(r.flatClassification.bidOnlyFlat, 1);
  assert.equal(r.flatClassification.neitherFlat, 1);
  assert.equal(r.closeSpread.negativeCount, 0);
  assert.ok(Math.abs(r.closeSpread.median - 0.1) < 1e-9);
});

test("CSV parser reads timestamp and OHLC columns", () => {
  const rows = parseCsv("timestamp,open,high,low,close\n0,1,2,0.5,1.5");
  assert.deepEqual(rows, [{timestamp:0,open:1,high:2,low:0.5,close:1.5}]);
});

test("distinguishes flat candles from repeated unchanged prices across minutes", () => {
  const bid = [
    {timestamp:0,open:10,high:10,low:10,close:10},
    {timestamp:60000,open:10,high:10,low:10,close:10}
  ];
  const ask = [
    {timestamp:0,open:10.2,high:10.2,low:10.2,close:10.2},
    {timestamp:60000,open:10.2,high:10.2,low:10.2,close:10.2}
  ];
  const r = analyzePairs(bid, ask);
  assert.equal(r.bothFlatPct, 100);
  assert.equal(r.repeatedPriceAcrossConsecutiveMinutes.bothSameOHLC.count, 1);
  assert.equal(r.repeatedPriceAcrossConsecutiveMinutes.bothSameClose.pct, 100);
});
