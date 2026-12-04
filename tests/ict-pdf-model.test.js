"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateICTPdfModel, validContext, intersects } = require("../ict-pdf-model");

const config = {
  swingLookback: 2, liquidityTolerance: 0.2,
  displacementBodyRatio: 0.6, minimumDisplacementRange: 0.5,
  fvgInvalidationRule: "CLOSE_BEYOND_FAR_EDGE",
  setupInvalidationRule: "CLOSE_BEYOND_SWEEP_EXTREME",
  maximumSetupAgeBars: 30,
  sessionTimezone: "America/New_York",
  killZoneWindows: [{ start: "08:00", end: "11:00" }],
  minimumRiskReward: 2,
  orderBlockBounds: "FULL_CANDLE", stopBuffer: 0.1
};
const context = {
  structureBias: "BUY",
  draw: { direction: "BUY", targetPrice: 120, untapped: true, type: "BUY_SIDE_LIQUIDITY" },
  dealingRange: { low: 80, high: 120 }
};
const flat = Array.from({length:12},(_,i)=>({
  timestamp: Date.UTC(2025,0,2,14,i), open:100, high:101, low:99, close:100
}));

test("context requires a single directional bias and an explicitly untapped draw",()=>{
  assert.equal(validContext(context),true);
  assert.equal(validContext({...context,draw:{...context.draw,untapped:false}}),false);
  assert.equal(validContext({...context,draw:{...context.draw,direction:"SELL"}}),false);
  assert.equal(validContext({...context,dealingRange:{low:120,high:80}}),false);
});
test("zone overlap is inclusive and rejects separated arrays",()=>{
  assert.equal(intersects({lower:10,upper:12},{lower:12,upper:14}),true);
  assert.equal(intersects({lower:10,upper:11},{lower:12,upper:14}),false);
});
test("missing context returns WAIT rather than guessing direction or target",()=>{
  assert.equal(evaluateICTPdfModel({instrument:"XAUUSD",mode:"intraday",timeframe:"M5",candles:flat,config}).reason,
    "CLEAR_HTF_BIAS_AND_UNTAPPED_DRAW_REQUIRED");
});
test("missing session and risk rules fail closed",()=>{
  const result=evaluateICTPdfModel({instrument:"XAUUSD",mode:"intraday",timeframe:"M5",
    candles:flat,context,config:{swingLookback:2}});
  assert.equal(result.signal,"WAIT");
  assert.equal(result.reason,"PDF_MODEL_CONFIGURATION_REQUIRED");
  assert.ok(result.missingConfig.includes("killZoneWindows"));
});
test("invalid OHLC and out-of-order bars fail closed",()=>{
  const invalid=flat.map(x=>({...x}));
  invalid[4]={...invalid[4],high:90};
  assert.equal(evaluateICTPdfModel({instrument:"XAUUSD",mode:"intraday",timeframe:"M5",candles:invalid,context,config}).reason,
    "INVALID_CANDLE_SERIES");
  const unordered=flat.map(x=>({...x}));
  unordered[5].timestamp=unordered[4].timestamp;
  assert.equal(evaluateICTPdfModel({instrument:"XAUUSD",mode:"intraday",timeframe:"M5",candles:unordered,context,config}).reason,
    "CANDLES_NOT_CHRONOLOGICAL");
});
test("swing mode remains unsupported and no default settings are invented",()=>{
  const result=evaluateICTPdfModel({instrument:"XAUUSD",mode:"swing",timeframe:"H4",candles:flat,context,config});
  assert.equal(result.signal,"WAIT");
  assert.equal(result.reason,"UNSUPPORTED_MODE");
});
test("Silver Bullet and OTE are not silently made mandatory",()=>{
  const result=evaluateICTPdfModel({instrument:"XAUUSD",mode:"intraday",timeframe:"M5",candles:flat,context,config});
  assert.equal(result.signal,"WAIT");
  assert.notEqual(result.reason,"OPTIONAL_OTE_CONFLUENCE_NOT_MET");
});
