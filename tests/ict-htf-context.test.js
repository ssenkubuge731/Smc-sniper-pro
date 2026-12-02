"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {deriveICTContextAt,isUntakenLiquidityPivot,selectUntakenOpposingLiquidityDraw}=require("../ict-htf-context");
const H=60*60*1000;
function candle(hour,open,high,low,close){return {timestamp:Date.UTC(2025,0,1)+hour*H,open,high,low,close};}
const trend=[
 candle(0,10,12,9,11),candle(4,11,13,10,12),candle(8,12,12,8,9),
 candle(12,9,14,9,13),candle(16,13,13,10,11),candle(20,11,15,11,14),
 candle(24,14,14,12,13),candle(28,13,16,13,15),candle(32,15,15,13,14),
 candle(36,14,17,14,16),candle(40,16,16,14,15),candle(44,15,18,15,17),
 candle(48,17,17,15,16),candle(52,16,19,16,18),candle(56,18,18,16,17)
];
test("HTF context only uses fully completed bars before the lower-timeframe event",()=>{
 const result=deriveICTContextAt({sourceTimeframe:"H4",asOfTimestamp:trend[10].timestamp+4*H-1,pivotLookback:1,candles:trend});
 assert.ok(result.completedBars<=10);
 assert.notEqual(result.lastCompletedBarTimestamp,trend[10].timestamp);
});
test("rejects unsupported HTF sources and insufficient history",()=>{
 assert.equal(deriveICTContextAt({sourceTimeframe:"M5"}).reason,"HTF_SOURCE_TIMEFRAME_NOT_SUPPORTED");
 const r=deriveICTContextAt({sourceTimeframe:"H4",asOfTimestamp:trend[3].timestamp+4*H,pivotLookback:1,candles:trend.slice(0,4)});
 assert.equal(r.status,"WAIT");
});
test("HTF context is fail-closed when structure is not directionally confirmed",()=>{
 const flat=Array.from({length:15},(_,i)=>candle(i*4,10,11,9,10));
 const r=deriveICTContextAt({sourceTimeframe:"H4",asOfTimestamp:flat[14].timestamp+4*H,pivotLookback:1,candles:flat});
 assert.equal(r.status,"WAIT");
});
test("does not use a currently forming HTF candle",()=>{
 const r=deriveICTContextAt({sourceTimeframe:"H4",asOfTimestamp:trend[8].timestamp+H,pivotLookback:1,candles:trend});
 assert.ok(r.completedBars<9);
});

test("HTF liquidity draw excludes a pivot already traded through after confirmation",()=>{
 const bars=[
  {high:10,low:8},{high:12,low:9},{high:11,low:9},{high:12,low:10}
 ];
 const pivot={type:"HIGH",price:12,confirmedIndex:2};
 assert.equal(isUntakenLiquidityPivot(bars,pivot),false);
});
test("HTF liquidity draw retains an untouched confirmed pivot",()=>{
 const bars=[
  {high:10,low:8},{high:12,low:9},{high:11,low:9},{high:11.5,low:10}
 ];
 const pivot={type:"HIGH",price:12,confirmedIndex:2};
 assert.equal(isUntakenLiquidityPivot(bars,pivot),true);
});

test("BUY liquidity draw must be strictly above the dealing range",()=>{
 const bars=[{high:10,low:8},{high:11,low:9},{high:10.5,low:9},{high:10,low:9}];
 const pivots=[
  {type:"HIGH",price:12,confirmedIndex:2},
  {type:"HIGH",price:14,confirmedIndex:2},
  {type:"HIGH",price:16,confirmedIndex:2}
 ];
 assert.equal(selectUntakenOpposingLiquidityDraw(pivots,bars,"BULLISH",13,12,8),14);
});
test("SELL liquidity draw must be strictly below the dealing range",()=>{
 const bars=[{high:10,low:8},{high:11,low:7},{high:10,low:8},{high:10,low:8.5}];
 const pivots=[
  {type:"LOW",price:6,confirmedIndex:2},
  {type:"LOW",price:4,confirmedIndex:2},
  {type:"LOW",price:2,confirmedIndex:2}
 ];
 assert.equal(selectUntakenOpposingLiquidityDraw(pivots,bars,"BEARISH",7,12,6),4);
});
test("does not accept a liquidity draw on the range boundary",()=>{
 const bars=[{high:10,low:8},{high:11,low:7},{high:10,low:8},{high:10,low:8.5}];
 const pivots=[{type:"LOW",price:6,confirmedIndex:2}];
 assert.equal(selectUntakenOpposingLiquidityDraw(pivots,bars,"BEARISH",7,12,6),null);
});
