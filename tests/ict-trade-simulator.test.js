"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { simulateICTTrades } = require("../ict-trade-simulator");
const costs = { spreadPrice: 0.2, slippagePrice: 0.05, commissionPrice: 0.01 };
function bars(rows) {
  return rows.map((r,i)=>({timestamp:1000+i*60000,open:r[0],high:r[1],low:r[2],close:r[3]}));
}

test("signal enters no earlier than the next candle open",()=>{
  const candles=bars([[100,101,99,100],[101,102,100,101],[101,104,100,103]]);
  const r=simulateICTTrades({candles,signals:[{candleIndex:0,direction:"BUY",stopPrice:98,targetPrice:104}],config:costs});
  assert.equal(r.ok,true); assert.equal(r.trades[0].entryIndex,1);
  assert.equal(r.trades[0].entryMidPrice,101);
});

test("same-bar stop and target touch is pessimistically recorded as stop",()=>{
  const candles=bars([[100,101,99,100],[100,105,95,101]]);
  const r=simulateICTTrades({candles,signals:[{candleIndex:0,direction:"BUY",stopPrice:98,targetPrice:104}],config:costs});
  assert.equal(r.trades.length,1); assert.equal(r.trades[0].outcome,"STOP");
});

test("gap through stop fills at worse opening price",()=>{
  const candles=bars([[100,101,99,100],[100,101,99,100],[95,97,94,96]]);
  const r=simulateICTTrades({candles,signals:[{candleIndex:0,direction:"BUY",stopPrice:98,targetPrice:104}],config:costs});
  assert.equal(r.trades[0].exitMidPrice,95);
});

test("explicit spread, slippage and commission reduce net R",()=>{
  const candles=bars([[100,101,99,100],[100,101,99,100],[100,105,99,104]]);
  const signal={candleIndex:0,direction:"BUY",stopPrice:98,targetPrice:104};
  const gross=simulateICTTrades({candles,signals:[signal],config:{spreadPrice:0,slippagePrice:0,commissionPrice:0}});
  const charged=simulateICTTrades({candles,signals:[signal],config:costs});
  assert.ok(charged.trades[0].netR < gross.trades[0].netR);
});

test("conflicting same-close signals are skipped, not arbitrarily selected",()=>{
  const candles=bars([[100,101,99,100],[100,101,99,100]]);
  const signals=[
    {candleIndex:0,direction:"BUY",stopPrice:98,targetPrice:104},
    {candleIndex:0,direction:"SELL",stopPrice:102,targetPrice:96}
  ];
  const r=simulateICTTrades({candles,signals,config:costs});
  assert.equal(r.trades.length,0); assert.equal(r.skippedSignals,2);
});

test("missing costs and malformed data fail closed",()=>{
  const candles=bars([[100,101,99,100],[100,101,99,100]]);
  assert.equal(simulateICTTrades({candles,signals:[],config:{}}).reason,"EXPLICIT_NONNEGATIVE_COSTS_REQUIRED");
  assert.equal(simulateICTTrades({candles:[...candles].reverse(),signals:[],config:costs}).reason,"INVALID_OR_NONCHRONOLOGICAL_CANDLES");
});

test("unclosed trade remains open and is not counted as a win or loss",()=>{
  const candles=bars([[100,101,99,100],[100,102,99,101],[101,102,99,100]]);
  const r=simulateICTTrades({candles,signals:[{candleIndex:0,direction:"BUY",stopPrice:98,targetPrice:110}],config:costs});
  assert.equal(r.closedTrades,0); assert.ok(r.openTrade); assert.equal(r.metrics.winRatePercent,null);
});
