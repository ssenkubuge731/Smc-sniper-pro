"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {parseBars,auditMonth}=require("../ict-market-data-integrity-audit");
test("parses timestamped M1 OHLC CSV",()=>{
 const x=parseBars("timestamp,open,high,low,close\n1735689600000,10,12,9,11");
 assert.equal(x.length,1);assert.equal(x[0].timestamp,1735689600000);
});
test("accepts paired bid ask rows with positive spread and valid OHLC",()=>{
 const start=Date.UTC(2025,0,1);
 const bid=Array.from({length:1440},(_,i)=>({timestamp:start+i*60000,open:10,high:11,low:9,close:10}));
 const ask=Array.from({length:1440},(_,i)=>({timestamp:start+i*60000,open:10.1,high:11.1,low:9.1,close:10.1}));
 const r=auditMonth(bid,ask,"2025-01");
 assert.equal(r.ok,true);assert.equal(r.timestampMismatch,0);assert.equal(r.closeSpread.p50,0.09999999999999964);
});
test("flags timestamp gaps, malformed OHLC and crossed bid ask",()=>{
 const start=Date.UTC(2025,0,1);
 const bid=Array.from({length:1440},(_,i)=>({timestamp:start+i*60000,open:10,high:11,low:9,close:10}));
 const ask=Array.from({length:1440},(_,i)=>({timestamp:start+i*60000,open:9,high:11,low:12,close:9}));
 ask[4].timestamp+=60000;
 const r=auditMonth(bid,ask,"2025-01");
 assert.equal(r.ok,false);assert.ok(r.errors.includes("TIMESTAMP_SEQUENCE_OR_PAIR_MISMATCH"));
 assert.ok(r.errors.includes("INVALID_OHLC"));assert.ok(r.errors.includes("NONPOSITIVE_CLOSE_SPREAD"));
 assert.ok(r.errors.includes("ASK_BELOW_BID"));
});
test("reports long flat market-closure runs separately from structural errors",()=>{
 const start=Date.UTC(2025,0,1);
 const bid=Array.from({length:1440},(_,i)=>({timestamp:start+i*60000,open:10,high:10,low:10,close:10}));
 const ask=Array.from({length:1440},(_,i)=>({timestamp:start+i*60000,open:10.1,high:10.1,low:10.1,close:10.1}));
 const r=auditMonth(bid,ask,"2025-01");
 assert.equal(r.ok,true);assert.equal(r.flatBars,1440);assert.equal(r.longFlatRunCount,1);
});
