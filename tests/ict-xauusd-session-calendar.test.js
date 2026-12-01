const test = require("node:test");
const assert = require("node:assert/strict");
const { getNewYorkParts, isXauUsdTradingMinute } = require("../ict-xauusd-session-calendar");
const ts = value => Date.parse(value);

test("Sunday open follows New York daylight-saving changes", () => {
  assert.equal(isXauUsdTradingMinute(ts("2025-01-05T22:59:00Z")), false);
  assert.equal(isXauUsdTradingMinute(ts("2025-01-05T23:00:00Z")), true);
  assert.equal(isXauUsdTradingMinute(ts("2025-03-09T21:59:00Z")), false);
  assert.equal(isXauUsdTradingMinute(ts("2025-03-09T22:00:00Z")), true);
});

test("Friday close follows New York daylight-saving changes", () => {
  assert.equal(isXauUsdTradingMinute(ts("2025-03-07T21:59:00Z")), true);
  assert.equal(isXauUsdTradingMinute(ts("2025-03-07T22:00:00Z")), false);
  assert.equal(isXauUsdTradingMinute(ts("2025-03-14T20:59:00Z")), true);
  assert.equal(isXauUsdTradingMinute(ts("2025-03-14T21:00:00Z")), false);
});

test("daily maintenance break is excluded and normal weekday trading is included", () => {
  assert.equal(isXauUsdTradingMinute(ts("2025-03-10T20:59:00Z")), true);
  assert.equal(isXauUsdTradingMinute(ts("2025-03-10T21:00:00Z")), false);
  assert.equal(isXauUsdTradingMinute(ts("2025-03-10T21:59:00Z")), false);
  assert.equal(isXauUsdTradingMinute(ts("2025-03-10T22:00:00Z")), true);
});

test("Saturday is closed and Sunday before 18:00 New York is closed", () => {
  assert.equal(isXauUsdTradingMinute(ts("2025-03-08T16:00:00Z")), false);
  assert.equal(isXauUsdTradingMinute(ts("2025-03-09T20:59:00Z")), false);
});

test("New York timezone conversion exposes correct local session clock", () => {
  assert.deepEqual(getNewYorkParts(ts("2025-03-09T22:00:00Z")), {weekday:"Sun",hour:18,minute:0});
});
