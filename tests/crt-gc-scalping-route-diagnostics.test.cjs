"use strict";
const assert=require("node:assert/strict");
const {aggregateH1,contiguousSegments,scan}=require("../scripts/research/crt-gc-scalping-route-diagnostics.cjs");
const m15=Array.from({length:4},(_,i)=>({timestamp:Date.UTC(2025,0,2,10)+i*900000,datetime_et:"2025-01-02 10:"+String(i*15).padStart(2,"0"),open:10+i,high:12+i,low:9+i,close:11+i,volume:1}));
const h=aggregateH1(m15);assert.equal(h.candles.length,1);assert.equal(h.partialHours,0);assert.equal(h.candles[0].open,10);assert.equal(h.candles[0].close,14);
assert.equal(aggregateH1(m15.slice(0,3)).candles.length,0);
const segs=contiguousSegments([{timestamp:0},{timestamp:60000},{timestamp:180000}],60000);assert.deepEqual(segs.map(x=>x.length),[2,1]);
// C1 range 8..12. C2 sweeps below 8 and closes strictly back inside.
// The lower-timeframe series starts exactly at the C2 close.
const H=[{timestamp:0,open:10,high:12,low:8,close:10,timeframe:"H1"},{timestamp:3600000,open:9,high:11,low:7,close:9,timeframe:"H1"}];
const L=[{timestamp:7200000,open:9,high:10,low:8.5,close:9.5},{timestamp:7260000,open:9.5,high:10,low:9,close:9.8}];
const result=scan(H,L,3600000,60000,"H1","M1");
assert.equal(result.route,"H1->M1");
assert.equal(result.counts.c1C2Pairs,1);
assert.equal(result.counts.contextVerified,1);
assert.equal(result.counts.ltfBarsAvailable,1);
assert.equal(result.counts.confirmedMechanicalSetups,0);
assert.equal(result.candidates[0].status,"INSUFFICIENT_POST_SWEEP_BARS");
const noExactStart=scan(H,L.slice(1),3600000,60000,"H1","M1");
assert.equal(noExactStart.counts.contextVerified,1);
assert.equal(noExactStart.counts.ltfBarsAvailable,0);
assert.equal(noExactStart.candidates[0].status,"NO_EXACT_LTF_START_BAR");
console.log("CRT context and LTF confirmation diagnostics tests passed");
