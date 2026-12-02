"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {findLastClosedHTFContext,alignHTFContextToLTF}=require("../ict-htf-ltf-alignment");
const ts=s=>Date.parse(s),c=(t,n)=>({timestamp:t,open:n,high:n+1,low:n-1,close:n+0.5});
test("does not expose an HTF candle before its close",()=>{
 const h=[c(ts("2025-01-06T10:00:00Z"),1)];
 assert.equal(findLastClosedHTFContext(h,ts("2025-01-06T10:14:59Z"),"M15").reason,"NO_CLOSED_HTF_CONTEXT");
 const atClose=findLastClosedHTFContext(h,ts("2025-01-06T10:15:00Z"),"M15");
 assert.equal(atClose.status,"READY");assert.equal(atClose.contextTimestamp,ts("2025-01-06T10:00:00Z"));
});
test("aligns LTF candle close to the latest fully closed HTF candle",()=>{
 const h=[c(ts("2025-01-06T10:00:00Z"),1),c(ts("2025-01-06T10:15:00Z"),2)];
 const l=[c(ts("2025-01-06T10:05:00Z"),10),c(ts("2025-01-06T10:10:00Z"),11),c(ts("2025-01-06T10:25:00Z"),12)];
 const r=alignHTFContextToLTF(h,l,"M15","M5");
 assert.equal(r.ok,true);assert.deepEqual(r.records.map(x=>x.status),["WAIT","READY","READY"]);
 assert.equal(r.records[1].htfTimestamp,ts("2025-01-06T10:00:00Z"));
 assert.equal(r.records[2].htfTimestamp,ts("2025-01-06T10:15:00Z"));
});
test("supports explicit stale-context limit after a market gap",()=>{
 const h=[c(ts("2025-01-03T20:00:00Z"),1)],entry=ts("2025-01-06T10:00:00Z");
 assert.equal(findLastClosedHTFContext(h,entry,"H1",{maxAgeMs:3600000}).reason,"STALE_HTF_CONTEXT");
 assert.equal(findLastClosedHTFContext(h,entry,"H1").status,"READY");
});
test("rejects same or lower timeframe context",()=>{
 const h=[c(ts("2025-01-06T10:00:00Z"),1)],l=[c(ts("2025-01-06T10:00:00Z"),2)];
 assert.equal(alignHTFContextToLTF(h,l,"M5","M5").reason,"HTF_MUST_BE_HIGHER_THAN_LTF");
 assert.equal(alignHTFContextToLTF(h,l,"M1","M5").reason,"HTF_MUST_BE_HIGHER_THAN_LTF");
});
test("rejects invalid chronology, timeframe alignment and OHLC",()=>{
 const t=ts("2025-01-06T10:00:00Z"),h=[c(t,1),c(t,2)],l=[c(t,10)];
 assert.equal(alignHTFContextToLTF(h,l,"M15","M5").detail,"NON_CHRONOLOGICAL_CANDLES");
 assert.equal(alignHTFContextToLTF([c(t+60000,1)],l,"M15","M5").detail,"INVALID_CANDLE");
 assert.equal(alignHTFContextToLTF(h.slice(0,1),[{...c(t,10),high:0}], "M15","M5").detail,"INVALID_CANDLE");
});
test("no future HTF candle can leak into earlier LTF records",()=>{
 const h=[c(ts("2025-01-06T10:00:00Z"),1),c(ts("2025-01-06T10:15:00Z"),2)];
 const l=[c(ts("2025-01-06T10:00:00Z"),10),c(ts("2025-01-06T10:05:00Z"),11)];
 const r=alignHTFContextToLTF(h,l,"M15","M5");
 assert.equal(r.records[0].status,"WAIT");assert.equal(r.records[1].status,"WAIT");
 assert.equal(r.counts.noClosedContext,2);
});

test("supports fully closed H4 context for lower-timeframe candles",()=>{
 const h=[c(ts("2025-01-06T00:00:00Z"),1)];
 const l=[c(ts("2025-01-06T03:45:00Z"),10)];
 const r=alignHTFContextToLTF(h,l,"H4","M15");
 assert.equal(r.ok,true);assert.equal(r.records[0].status,"READY");
 assert.equal(r.records[0].htfTimestamp,ts("2025-01-06T00:00:00Z"));
});
test("supports D1 context only after the daily candle has fully closed",()=>{
 const h=[c(ts("2025-01-06T00:00:00Z"),1)];
 const before=[c(ts("2025-01-06T22:00:00Z"),10)];
 const atClose=[c(ts("2025-01-06T23:00:00Z"),11)];
 assert.equal(alignHTFContextToLTF(h,before,"D1","H1").records[0].status,"WAIT");
 const r=alignHTFContextToLTF(h,atClose,"D1","H1");
 assert.equal(r.records[0].status,"READY");
 assert.equal(r.records[0].htfTimestamp,ts("2025-01-06T00:00:00Z"));
});
