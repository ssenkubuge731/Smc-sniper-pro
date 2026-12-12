"use strict";
const assert=require("node:assert/strict");
const {aggregateH1,scanH4H1}=require("../scripts/crt-gc-mtf-diagnostics.cjs");
const base=Date.parse("2025-01-02T00:00:00Z");
const m15=Array.from({length:4},(_,i)=>({timestamp:base+i*900000,datetime_et:"2025-01-01 19:"+String(i*15).padStart(2,"0"),open:100+i,high:103+i,low:99+i,close:102+i,volume:5,completed:true,timeframe:"M15"}));
const agg=aggregateH1(m15);
assert.equal(agg.candles.length,1);
assert.deepEqual([agg.candles[0].open,agg.candles[0].high,agg.candles[0].low,agg.candles[0].close,agg.candles[0].volume],[100,106,99,105,20]);
assert.equal(aggregateH1(m15.slice(0,3)).candles.length,0);
const ref={timestamp:base,open:100,high:130,low:90,close:105,completed:true,timeframe:"H4"};
const sweep={timestamp:base+4*3600000,open:100,high:109,low:89,close:100,completed:true,timeframe:"H4"};
const h1=[
 {timestamp:base+8*3600000,open:92,high:100,low:89,close:95,completed:true,timeframe:"H1"},
 {timestamp:base+9*3600000,open:95,high:100,low:94,close:99,completed:true,timeframe:"H1"},
 {timestamp:base+10*3600000,open:99,high:102,low:98,close:101,completed:true,timeframe:"H1"}
];
const result=scanH4H1([ref,sweep],h1);
assert.equal(result.counts.htfSweepCandidates,1);
assert.equal(result.counts.breakoutCloseCandidates,1);
assert.equal(result.counts.contextVerified,0);
assert.equal(result.counts.confirmedTrades,0);
assert.equal(result.candidates[0].status,"WAIT_CONTEXT_VERIFICATION");
const gap=scanH4H1([ref,{...sweep,timestamp:base+56*3600000}],h1);
assert.equal(gap.waitReasons.H4_SEQUENCE_GAP,1);
console.log("CRT multi-timeframe diagnostics tests passed");
