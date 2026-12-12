"use strict";
const assert=require("node:assert/strict");
const {classifySweep,contiguousSegments,resolveTrade}=(()=>{const x=require("../scripts/research/crt-gc-full-confirmation-replay.cjs");return {...x,contiguousSegments:require("../scripts/research/crt-gc-scalping-route-diagnostics.cjs").contiguousSegments};})();
const c=(timestamp,open,high,low,close)=>({timestamp,open,high,low,close});
assert.equal(classifySweep(c(0,10,12,8,10),c(1,9,11,7,9)),"BUY");
assert.equal(classifySweep(c(0,10,12,8,10),c(1,11,13,9,11)),"SELL");
assert.equal(classifySweep(c(0,10,12,8,10),c(1,9,13,7,10)),null); // both-side sweep is ambiguous
assert.deepEqual(contiguousSegments([c(0,1,2,0,1),c(60000,1,2,0,1),c(180000,1,2,0,1)],60000).map(x=>x.length),[2,1]);
const trade={preflight:"PASS",direction:"BUY",entry:100,stopLoss:98,tp1:104,tp2:108,risk:2,entryTimestamp:0};
const stop=resolveTrade(trade,[c(60000,100,101,97,99)],60000);assert.equal(stop.status,"STOP_LOSS");assert.equal(stop.resultR,-1);
const tp=resolveTrade(trade,[c(60000,102,105,101,104),c(120000,104,109,103,108)],60000);assert.equal(tp.status,"TP2");assert.equal(tp.resultR,3);
const gap=resolveTrade(trade,[c(120000,100,101,99,100)],60000);assert.equal(gap.status,"DATA_GAP_UNRESOLVED");
const gapAfterEntry=resolveTrade(trade,[c(60000,100,101,99,100),c(180000,100,101,99,100)],60000,true);assert.equal(gapAfterEntry.status,"DATA_GAP_UNRESOLVED");
const periodEnd=resolveTrade(trade,[c(60000,100,101,99,100)],60000,false);assert.equal(periodEnd.status,"OPEN_AT_PERIOD_END");
console.log("CRT full confirmation replay tests passed");
