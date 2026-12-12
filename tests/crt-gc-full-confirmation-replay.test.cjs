"use strict";
const assert=require("node:assert/strict");
const {classifySweep,pivotAt,contiguousSegments,resolveTrade,newYorkSession,buildAttribution}=(()=>{const x=require("../scripts/research/crt-gc-full-confirmation-replay.cjs");return {...x,contiguousSegments:require("../scripts/research/crt-gc-scalping-route-diagnostics.cjs").contiguousSegments};})();
const {classifyGcScheduledGap}=require("../scripts/research/crt-gc-session-calendar.cjs");
const c=(timestamp,open,high,low,close)=>({timestamp,open,high,low,close});
assert.equal(classifySweep(c(0,10,12,8,10),c(1,9,11,7,9)),"BUY");
assert.equal(classifySweep(c(0,10,12,8,10),c(1,11,13,9,11)),"SELL");
assert.equal(classifySweep(c(0,10,12,8,10),c(1,9,13,7,10)),null); // both-side sweep is ambiguous
assert.deepEqual(contiguousSegments([c(0,1,2,0,1),c(60000,1,2,0,1),c(180000,1,2,0,1)],60000).map(x=>x.length),[2,1]);
const swing=[c(0,1,3,0,2),c(60000,2,4,1,3),c(120000,3,10,2,9),c(180000,4,8,3,7),c(240000,5,9,4,8),c(300000,8,12,7,11)];
assert.equal(pivotAt(swing,2,"HIGH"),true);assert.equal(pivotAt(swing,3,"HIGH"),false); // breakout candle cannot confirm its own MSS pivot
const trade={preflight:"PASS",direction:"BUY",entry:100,stopLoss:98,tp1:104,tp2:108,risk:2,entryTimestamp:0};
const stop=resolveTrade(trade,[c(60000,100,101,97,99)],60000);assert.equal(stop.status,"STOP_LOSS");assert.equal(stop.resultR,-1);
const tp=resolveTrade(trade,[c(60000,102,105,101,104),c(120000,104,109,103,108)],60000);assert.equal(tp.status,"TP2");assert.equal(tp.resultR,3);
const gap=resolveTrade(trade,[c(120000,100,101,99,100)],60000);assert.equal(gap.status,"DATA_GAP_UNRESOLVED");
const gapAfterEntry=resolveTrade(trade,[c(60000,100,101,99,100),c(180000,100,101,99,100)],60000,true);assert.equal(gapAfterEntry.status,"DATA_GAP_UNRESOLVED");
const periodEnd=resolveTrade(trade,[c(60000,100,101,99,100)],60000,false);assert.equal(periodEnd.status,"OPEN_AT_PERIOD_END");
// Epochs below represent Eastern wall-clock timestamps on standard-time dates.
const dailyFrom=Date.parse("2025-01-02T21:59:00Z"); // Thu 16:59 ET
const dailyTo=Date.parse("2025-01-02T23:00:00Z"); // Thu 18:00 ET
assert.equal(classifyGcScheduledGap(dailyFrom,dailyTo,60000),"DAILY_MAINTENANCE");
const weekendFrom=Date.parse("2025-01-03T21:59:00Z"); // Fri 16:59 ET
const weekendTo=Date.parse("2025-01-05T23:00:00Z"); // Sun 18:00 ET
assert.equal(classifyGcScheduledGap(weekendFrom,weekendTo,60000),"WEEKEND_CLOSURE");
const unknownFrom=Date.parse("2025-01-06T15:00:00Z");
const unknownTo=Date.parse("2025-01-06T16:00:00Z");
assert.equal(classifyGcScheduledGap(unknownFrom,unknownTo,60000),null);
// A known maintenance closure resumes the replay; an unknown gap still blocks it.
const closureTrade={...trade,entryTimestamp:dailyFrom};
const afterMaintenance=resolveTrade(closureTrade,[c(dailyTo,102,105,101,104),c(dailyTo+60000,104,109,103,108)],60000);
assert.equal(afterMaintenance.status,"TP2");
const unknownTrade={...trade,entryTimestamp:unknownFrom};
const afterUnknown=resolveTrade(unknownTrade,[c(unknownTo,100,105,99,104)],60000);
assert.equal(afterUnknown.status,"DATA_GAP_UNRESOLVED");
// If reopening opens through the stop, fill at the worse reopening open.
const gapStopTrade={...trade,stopLoss:98};
const reopenStop=resolveTrade({...gapStopTrade,entryTimestamp:dailyFrom},[c(dailyTo,95,97,94,96)],60000);
assert.equal(reopenStop.status,"STOP_LOSS");
assert.equal(reopenStop.exitPrice,95);
assert.equal(reopenStop.resultR,-2.5);
// Session attribution uses New York wall-clock time, including DST handling.
assert.equal(newYorkSession(Date.parse("2025-01-06T01:00:00Z")).session,"ASIA"); // Sun 20:00 ET
assert.equal(newYorkSession(Date.parse("2025-01-06T08:00:00Z")).session,"LONDON"); // Mon 03:00 ET
const attributed=buildAttribution([
 {entryTimestamp:Date.parse("2025-01-06T08:00:00Z"),direction:"BUY",stopModel:"STRUCTURAL_SWING",preflight:"PASS",outcome:{status:"TP2",resultR:2}},
 {entryTimestamp:Date.parse("2025-01-06T09:00:00Z"),direction:"SELL",stopModel:"STRUCTURAL_SWING",preflight:"PASS",outcome:{status:"STOP_LOSS",resultR:-1}}
]);
assert.equal(attributed.find(x=>x.dimension==="session"&&x.key==="LONDON").resolved,2);
assert.equal(attributed.find(x=>x.dimension==="direction"&&x.key==="BUY").wins,1);
console.log("CRT full confirmation replay tests passed");
