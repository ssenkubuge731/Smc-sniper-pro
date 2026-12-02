"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {parseBars,auditMonth}=require("../ict-market-data-integrity-audit");
const start=Date.UTC(2025,0,1),count=31*1440;
function paired(bidPrice=10,askPrice=10.1){
 const bid=Array.from({length:count},(_,i)=>({timestamp:start+i*60000,open:bidPrice,high:bidPrice+1,low:bidPrice-1,close:bidPrice}));
 const ask=Array.from({length:count},(_,i)=>({timestamp:start+i*60000,open:askPrice,high:askPrice+1,low:askPrice-1,close:askPrice}));
 return {bid,ask};
}
test("parses timestamped M1 OHLC CSV",()=>{
 const x=parseBars("timestamp,open,high,low,close\n1735689600000,10,12,9,11");
 assert.equal(x.length,1);assert.equal(x[0].timestamp,1735689600000);
});
test("accepts complete paired bid ask month with positive spread and valid OHLC",()=>{
 const {bid,ask}=paired();
 const r=auditMonth(bid,ask,"2025-01");
 assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.timestampMismatch,0);assert.equal(r.bidRows,count);
 assert.ok(Math.abs(r.closeSpread.p50-0.1)<1e-9);
});
test("flags timestamp gaps, malformed OHLC and crossed bid ask",()=>{
 const {bid,ask}=paired(10,9);
 ask[4].timestamp+=60000;ask[5].high=ask[5].low-1;
 const r=auditMonth(bid,ask,"2025-01");
 assert.equal(r.ok,false);assert.ok(r.errors.includes("TIMESTAMP_SEQUENCE_OR_PAIR_MISMATCH"));
 assert.ok(r.errors.includes("INVALID_OHLC"));assert.ok(r.errors.includes("NONPOSITIVE_CLOSE_SPREAD"));
 assert.ok(r.errors.includes("ASK_BELOW_BID"));
});
test("reports long flat market-closure runs separately from structural errors",()=>{
 const bid=Array.from({length:count},(_,i)=>({timestamp:start+i*60000,open:10,high:10,low:10,close:10}));
 const ask=Array.from({length:count},(_,i)=>({timestamp:start+i*60000,open:10.1,high:10.1,low:10.1,close:10.1}));
 const r=auditMonth(bid,ask,"2025-01");
 assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.flatBars,count);assert.equal(r.longFlatRunCount,1);
});
