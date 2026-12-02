"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { detectICTCourseCandles, pivotsConfirmedBefore, findOrderBlock, zoneOverlap, isConfirmedArrayRetest, setupDeadlineIndex } = require("../ict-course-candle-detector");

const baseConfig = {
  swingLookback: 1, liquidityTolerance: 0.2, displacementBodyRatio: 0.6,
  minimumDisplacementRange: 0.5, stopBuffer: 0.1, maximumSetupAgeBars: 20,
  sessionTimezone: "UTC", killZoneWindows: [{start:"00:00",end:"23:59"}],
  sessionLabel: "TEST_WINDOW", targetTolerancePrice: 0.001
};
const baseContext = {sourceTimeframe:"H1",bias:"BULLISH",rangeLow:90,rangeHigh:110,liquidityDraw:120};

test("confirmed pivots only become available after their right-side bars", () => {
  const c = [
    {timestamp:1,open:9,high:10,low:8,close:9},
    {timestamp:2,open:9,high:12,low:8.5,close:11},
    {timestamp:3,open:11,high:11,low:9,close:10}
  ];
  assert.deepEqual(pivotsConfirmedBefore(c,2,1), []);
  assert.equal(pivotsConfirmedBefore(c,3,1)[0].confirmedAtIndex,2);
});

test("finds the last opposing candle as OB origin before displacement", () => {
  const c = [
    {timestamp:1,open:10,high:11,low:9,close:9.5},
    {timestamp:2,open:9.5,high:10,low:9,close:9.8},
    {timestamp:3,open:9.8,high:12,low:9.7,close:11.8}
  ];
  const ob = findOrderBlock(c,0,2,"BUY");
  assert.equal(ob.originIndex,0);
  assert.equal(ob.originDirection,"SELL");
});

test("zone overlap returns only a positive shared price interval", () => {
  assert.deepEqual(zoneOverlap({low:1,high:3},{low:2,high:4}),{low:2,high:3});
  assert.equal(zoneOverlap({low:1,high:2},{low:3,high:4}),null);
});

test("missing context, kill-zone, or detector rules fail closed", () => {
  const result = detectICTCourseCandles({instrument:"XAUUSD",mode:"intraday",timeframe:"M5",candles:[],config:{}});
  assert.equal(result.signal,"WAIT");
  assert.equal(result.reason,"INVALID_CANDLE_SERIES");
  const data = {instrument:"XAUUSD",mode:"intraday",timeframe:"M5",candles:Array.from({length:10},(_,i)=>({timestamp:i+1,open:1,high:2,low:0,close:1}))};
  assert.equal(detectICTCourseCandles({...data,config:{}}).reason,"DETECTOR_CONFIG_REQUIRED");
});

test("never reports BUY from bearish higher-timeframe context", () => {
  const data = {instrument:"XAUUSD",mode:"intraday",timeframe:"M5",candles:Array.from({length:20},(_,i)=>({timestamp:i+1,open:1,high:2,low:0,close:1})),config:baseConfig,context:{...baseContext,bias:"BEARISH"}};
  const result = detectICTCourseCandles(data);
  assert.equal(result.signal,"WAIT");
  assert.equal(result.reason,"NO_COMPLETE_CONFIRMED_COURSE_SEQUENCE");
});

test("rejects swing mode and H4/D1 as entry timeframe", () => {
  const candles=Array.from({length:20},(_,i)=>({timestamp:i+1,open:1,high:2,low:0,close:1}));
  assert.equal(detectICTCourseCandles({instrument:"XAUUSD",mode:"swing",timeframe:"H1",candles,config:baseConfig,context:baseContext}).reason,"TIMEFRAME_OR_MODE_NOT_ALLOWED");
  assert.equal(detectICTCourseCandles({instrument:"XAUUSD",mode:"intraday",timeframe:"H4",candles,config:baseConfig,context:baseContext}).reason,"TIMEFRAME_OR_MODE_NOT_ALLOWED");
});

test("confirmed array retest must touch and close inside OB/FVG overlap in directional half", () => {
  const zone = { low: 100, high: 102 };
  assert.equal(isConfirmedArrayRetest({ low: 100.5, high: 102.5, close: 101.6 }, zone, "BUY"), true);
  assert.equal(isConfirmedArrayRetest({ low: 99.5, high: 101, close: 100.4 }, zone, "SELL"), true);
  // A wick through the zone followed by a close outside it is not an entry.
  assert.equal(isConfirmedArrayRetest({ low: 100, high: 103, close: 102.4 }, zone, "BUY"), false);
  assert.equal(isConfirmedArrayRetest({ low: 99, high: 102, close: 99.4 }, zone, "SELL"), false);
  assert.equal(isConfirmedArrayRetest({ low: 100.2, high: 101.8, close: 100.5 }, zone, "BUY"), false);
});


test("all ICT confirmation stages share one maximum setup-age deadline", () => {
  assert.equal(setupDeadlineIndex(10, 100, 20), 30);
  assert.equal(setupDeadlineIndex(90, 100, 20), 99);
});
