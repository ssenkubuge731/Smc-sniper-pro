"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {aggregateM1Candles}=require("../ict-timeframe-aggregation");
test("independent ICT timeframe set is M1, M5, M15, M30 and H1",()=>{
 const candles=Array.from({length:60},(_,i)=>({timestamp:i*60000,open:100+i,high:102+i,low:99+i,close:101+i}));
 for(const tf of ["M1","M5","M15","M30","H1"])assert.equal(aggregateM1Candles(candles,tf).ok,true,tf);
 assert.equal(aggregateM1Candles(candles,"H4").reason,"UNSUPPORTED_TIMEFRAME");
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
