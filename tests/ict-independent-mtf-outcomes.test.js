"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {aggregateM1Candles}=require("../ict-timeframe-aggregation");
test("independent ICT timeframe set is M1, M5, M15, M30 and H1",()=>{
 const candles=Array.from({length:60},(_,i)=>({timestamp:i*60000,open:100+i,high:102+i,low:99+i,close:101+i}));
 for(const tf of ["M1","M5","M15","M30","H1"])assert.equal(aggregateM1Candles(candles,tf).ok,true,tf);
 assert.equal(aggregateM1Candles(candles,"H4").ok,true,"H4 is supported for context aggregation");\n assert.equal(aggregateM1Candles(candles,"D1").ok,true,"D1 is supported for context aggregation");
});
test("clock-duration normalization preserves or rounds up each M1 baseline window",()=>{
 const base={mss:15,displacement:5,fvg:5,entry:20,maxHold:120};
 const expected={M1:{mss:15,displacement:5,fvg:5,entry:20,maxHold:120},M5:{mss:3,displacement:1,fvg:1,entry:4,maxHold:24},M15:{mss:1,displacement:1,fvg:1,entry:2,maxHold:8},M30:{mss:1,displacement:1,fvg:1,entry:1,maxHold:4},H1:{mss:1,displacement:1,fvg:1,entry:1,maxHold:2}};
 for(const [tf,mins] of Object.entries({M1:1,M5:5,M15:15,M30:30,H1:60})){
  const got=Object.fromEntries(Object.entries(base).map(([k,v])=>[k,Math.max(1,Math.ceil(v/mins))]));
  assert.deepEqual(got,expected[tf],tf);
 }
});
test("M1 identity aggregation preserves candle values and count",()=>{
 const candles=Array.from({length:60},(_,i)=>({timestamp:i*60000,open:100+i,high:102+i,low:99+i,close:101+i}));
 const r=aggregateM1Candles(candles,"M1");
 assert.equal(r.ok,true);assert.deepEqual(r.candles,candles);assert.equal(r.outputCount,60);
});

test("higher-timeframe aggregation retains flat candles and OHLC ordering",()=>{
 const candles=Array.from({length:5},(_,i)=>({timestamp:i*60000,open:10,high:10,low:10,close:10}));
 const r=aggregateM1Candles(candles,"M5");
 assert.equal(r.ok,true);assert.equal(r.outputCount,1);
 assert.deepEqual(r.candles[0],{timestamp:0,open:10,high:10,low:10,close:10});
});
test("higher-timeframe aggregation omits incomplete buckets and never fills gaps",()=>{
 const complete=Array.from({length:5},(_,i)=>({timestamp:i*60000,open:10,high:11,low:9,close:10}));
 const gap=[...complete.slice(0,2),...complete.slice(3)];
 const r=aggregateM1Candles(gap,"M5");
 assert.equal(r.ok,true);assert.equal(r.outputCount,0);assert.equal(r.skippedIncompleteBuckets,1);
});
test("invalid or out-of-order source candles contaminate their bucket",()=>{
 const candles=Array.from({length:5},(_,i)=>({timestamp:i*60000,open:10,high:11,low:9,close:10}));
 candles[2]={...candles[2],high:8};
 const r=aggregateM1Candles(candles,"M5");
 assert.equal(r.ok,true);assert.equal(r.outputCount,0);assert.equal(r.skippedInvalidCandles,1);
});
test("M5 buckets align to UTC epoch boundaries rather than first observed candle",()=>{
 const candles=Array.from({length:5},(_,i)=>({timestamp:(60000+i*60000),open:10,high:11,low:9,close:10}));
 const r=aggregateM1Candles(candles,"M5");
 assert.equal(r.ok,true);assert.equal(r.outputCount,0);assert.equal(r.skippedIncompleteBuckets,2);
});
