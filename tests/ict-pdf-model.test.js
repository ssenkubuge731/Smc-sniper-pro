"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateICTPdfModel, validContext, intersects, validateContextAvailability } = require("../ict-pdf-model");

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
  asOfTimestamp: Date.UTC(2025,0,2,13,59),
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

test("HTF context must be timestamped and cannot come from after the replay candle",()=>{
  assert.equal(validContext({...context,asOfTimestamp:undefined}),false);
  assert.equal(validateContextAvailability(flat,{...context,asOfTimestamp:Date.UTC(2025,0,2,14,30)}),
    "HTF_CONTEXT_FROM_FUTURE");
});

test("a draw-on-liquidity target becomes invalid after price has already reached it",()=>{
  const candles=[
    {...flat[0],timestamp:Date.UTC(2025,0,2,14,0),high:105},
    {...flat[1],timestamp:Date.UTC(2025,0,2,14,1),high:120}
  ];
  assert.equal(validateContextAvailability(candles,context),"DRAW_ON_LIQUIDITY_ALREADY_TAPPED");
});

test("a future target remains available only while untouched after the context timestamp",()=>{
  assert.equal(validateContextAvailability(flat,context),null);
});

test("core sweep-MSS-FVG model does not require an order block", () => {
  const candles = Array.from({length:12},(_,i)=>({
    timestamp:Date.UTC(2025,0,2,14,i),
    open:95, high:96, low:94, close:95
  }));
  candles[2] = {...candles[2], low:90};
  const sequence = {
    status:"FVG_FRESH",
    sweep:{direction:"BUY",level:91,timestamp:candles[2].timestamp,index:2},
    mss:{direction:"BUY",level:99,timestamp:candles[4].timestamp,index:4},
    displacement:{direction:"BUY",timestamp:candles[6].timestamp,index:6},
    fvg:{direction:"BUY",lower:94,upper:96,timestamp:candles[8].timestamp,index:8}
  };
  const result = evaluateICTPdfModel({
    instrument:"XAUUSD", mode:"intraday", timeframe:"M5", candles, context,
    config:{...config, orderBlockBounds:undefined},
    precomputedObservations:{sequences:[sequence],latestSequence:sequence}
  });
  assert.equal(result.signal,"BUY");
  assert.equal(result.entryModel,"SWEEP_MSS_FVG");
  assert.equal(result.stopPrice,89.9);
  assert.equal(result.levels.orderBlock,null);
  assert.equal(result.levels.orderBlockConfluence,false);
  assert.ok(result.confirmations.includes("FVG_RETRACE"));
  assert.ok(!result.confirmations.includes("ORDER_BLOCK_CONFLUENCE"));
});

test("core model waits for an FVG retrace without requiring OB overlap", () => {
  const candles = Array.from({length:12},(_,i)=>({
    timestamp:Date.UTC(2025,0,2,14,i),
    open:98, high:99, low:97, close:98
  }));
  candles[2] = {...candles[2], low:90};
  const sequence = {
    status:"FVG_FRESH",
    sweep:{direction:"BUY",level:91,timestamp:candles[2].timestamp,index:2},
    mss:{direction:"BUY",level:99,timestamp:candles[4].timestamp,index:4},
    displacement:{direction:"BUY",timestamp:candles[6].timestamp,index:6},
    fvg:{direction:"BUY",lower:94,upper:96,timestamp:candles[8].timestamp,index:8}
  };
  const result = evaluateICTPdfModel({
    instrument:"XAUUSD", mode:"intraday", timeframe:"M5", candles, context,
    config:{...config, orderBlockBounds:undefined},
    precomputedObservations:{sequences:[sequence],latestSequence:sequence}
  });
  assert.equal(result.signal,"WAIT");
  assert.equal(result.reason,"WAITING_FOR_FVG_RETRACE");
  assert.deepEqual(result.entryZone,{lower:94,upper:96});
});
