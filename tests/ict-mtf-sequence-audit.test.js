"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {TIMEFRAMES,timeframeWindows,segmentCandles,auditICTMultiTimeframes}=require("../ict-mtf-sequence-audit");
test("timeframe windows preserve the same minimum minute horizons",()=>{
 assert.deepEqual(timeframeWindows("M1"),{mss:15,displacement:5,fvg:5,entry:20});
 assert.deepEqual(timeframeWindows("M5"),{mss:3,displacement:1,fvg:1,entry:4});
 assert.deepEqual(timeframeWindows("M15"),{mss:1,displacement:1,fvg:1,entry:2});
 assert.deepEqual(timeframeWindows("M30"),{mss:1,displacement:1,fvg:1,entry:1});
 assert.deepEqual(timeframeWindows("H1"),{mss:1,displacement:1,fvg:1,entry:1});
 assert.equal(timeframeWindows("D1"),null);
});
test("continuous segments split on missing bars and never bridge gaps",()=>{
 const t=Date.parse("2025-01-06T14:00:00Z"),c=[0,1,2,5,6,7].map(i=>({timestamp:t+i*60000,open:1,high:2,low:0,close:1}));
 const parts=segmentCandles(c,"M1");assert.deepEqual(parts.map(x=>x.length),[3,3]);
});
test("segmenting uses the selected timeframe interval",()=>{
 const t=Date.parse("2025-01-06T14:00:00Z"),c=[0,5,10,20,25].map(i=>({timestamp:t+i*60000,open:1,high:2,low:0,close:1}));
 assert.deepEqual(segmentCandles(c,"M5").map(x=>x.length),[3,2]);
});
test("rejects invalid chronology and invalid OHLC before auditing",()=>{
 const t=Date.parse("2025-01-06T14:00:00Z"),c=Array.from({length:10},(_,i)=>({timestamp:t+i*60000,open:1,high:2,low:0,close:1}));
 assert.equal(auditICTMultiTimeframes(c.slice(0,7)).reason,"INSUFFICIENT_M1_CANDLES");
 assert.equal(auditICTMultiTimeframes([...c.slice(0,5),{...c[5],timestamp:c[3].timestamp},...c.slice(6)]).reason,"INVALID_OR_NON_CHRONOLOGICAL_M1");
 assert.equal(auditICTMultiTimeframes([...c.slice(0,5),{...c[5],high:0.5},...c.slice(6)]).reason,"INVALID_OR_NON_CHRONOLOGICAL_M1");
});
test("audits independent timeframes and does not claim cross-timeframe confluence",()=>{
 const t=Date.parse("2025-01-06T14:00:00Z"),c=Array.from({length:180},(_,i)=>{
  const base=2000+Math.sin(i/4)*2+i*0.02,open=base,close=base+Math.sin(i)*0.3;
  return {timestamp:t+i*60000,open,high:Math.max(open,close)+0.5,low:Math.min(open,close)-0.5,close};
 });
 const r=auditICTMultiTimeframes(c);assert.equal(r.ok,true);assert.deepEqual(Object.keys(r.reports),TIMEFRAMES);
 assert.equal(r.dataQuality.rawM1Count,180);assert.ok(r.reports.M5.outputCandleCount>0);
 assert.match(r.method.interpretation,/No HTF\/LTF alignment/);
 assert.match(r.method.flatCandles,/preserved/);
});
