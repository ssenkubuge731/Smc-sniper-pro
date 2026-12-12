"use strict";
const assert=require("node:assert/strict");
const {aggregateH1,aggregateD1,scanRoute}=require("../scripts/crt-gc-mtf-diagnostics.cjs");
const stamp=(d,h,m)=>d+" "+String(h).padStart(2,"0")+":"+String(m).padStart(2,"0");
const day="2025-01-06",bars=[];
for(let i=0;i<92;i++){const mins=18*60+i*15,dt=new Date(Date.UTC(2025,0,6,Math.floor(mins/60),mins%60));bars.push({datetime_et:dt.toISOString().slice(0,10)+" "+dt.toISOString().slice(11,16),timestamp:dt.getTime(),open:100+i,high:102+i,low:99+i,close:101+i,volume:2,completed:true,timeframe:"M15"});}
const daily=aggregateD1(bars);
assert.equal(daily.candles.length,1);
assert.deepEqual([daily.candles[0].open,daily.candles[0].high,daily.candles[0].low,daily.candles[0].close,daily.candles[0].volume],[100,193,99,192,184]);
assert.equal(aggregateD1(bars.slice(0,91)).candles.length,0);
const h1=aggregateH1(bars);
assert.equal(h1.candles.length,23);
const ref={timestamp:0,high:130,low:90,open:100,close:105};
const sweep={timestamp:86400000,high:131,low:100,open:120,close:125};
const ltf=[
 {timestamp:172800000,open:95,high:100,low:89,close:96},
 {timestamp:172800000+3600000,open:96,high:102,low:95,close:101},
 {timestamp:172800000+7200000,open:101,high:103,low:100,close:102}
];
const result=scanRoute([ref,sweep],ltf,{htfMs:86400000,ltfMs:3600000,htfName:"D1",ltfName:"H1"});
assert.equal(result.counts.htfSweepCandidates,1);
assert.equal(result.counts.breakoutCloseCandidates,1);
assert.equal(result.counts.contextVerified,0);
assert.equal(result.counts.confirmedTrades,0);
const gap=scanRoute([ref,{...sweep,timestamp:3*86400000}],ltf,{htfMs:86400000,ltfMs:3600000,htfName:"D1",ltfName:"H1"});
assert.equal(gap.waitReasons.D1_SEQUENCE_GAP,1);
console.log("CRT H4/H1/D1 route diagnostics tests passed");
