const test = require("node:test");
const assert = require("node:assert/strict");
const { filterXauUsdTradingCandles } = require("../ict-xauusd-session-filter");
const ts = value => Date.parse(value);
const candle = (timestamp, price) => ({timestamp,open:price,high:price,low:price,close:price});

test("keeps open-session flat candles and excludes only baseline closed-session minutes", () => {
  const input = [
    candle(ts("2025-03-08T12:00:00Z"), 2900), // Saturday closed
    candle(ts("2025-03-07T21:59:00Z"), 2901), // Friday 16:59 EST open
    candle(ts("2025-03-07T22:00:00Z"), 2901), // Friday 17:00 EST closed
    candle(ts("2025-03-10T21:30:00Z"), 2902), // Monday daily break
    candle(ts("2025-03-10T22:00:00Z"), 2902)  // Monday 18:00 EDT open
  ];
  const snapshot = JSON.stringify(input);
  const result = filterXauUsdTradingCandles(input);
  assert.equal(result.ok, true);
  assert.equal(result.openSessionCount, 2);
  assert.equal(result.closedSessionCount, 3);
  assert.equal(result.openFlatCandles, 2);
  assert.equal(result.closedFlatCandles, 3);
  assert.deepEqual(result.candles.map(c => c.timestamp), [input[1].timestamp, input[4].timestamp]);
  assert.equal(JSON.stringify(input), snapshot);
});

test("preserves open Sunday candles after the DST-aware weekly open", () => {
  const input = [
    candle(ts("2025-03-09T21:59:00Z"), 2900),
    candle(ts("2025-03-09T22:00:00Z"), 2901)
  ];
  const result = filterXauUsdTradingCandles(input);
  assert.equal(result.openSessionCount, 1);
  assert.equal(result.closedSessionCount, 1);
  assert.equal(result.candles[0].timestamp, input[1].timestamp);
});

test("rejects non-array input without throwing", () => {
  assert.deepEqual(filterXauUsdTradingCandles(null), {ok:false,reason:"CANDLES_ARRAY_REQUIRED"});
});
