"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {diagnoseMSS}=require("../ict-mss-diagnostic");
const bars=[
{timestamp:1,open:10,high:11,low:8,close:10},
{timestamp:2,open:9,high:10,low:5,close:9},
{timestamp:3,open:9,high:10,low:7,close:9},
{timestamp:4,open:9,high:10,low:6,close:9},
{timestamp:5,open:9,high:10,low:5.1,close:9},
{timestamp:6,open:9,high:10,low:7,close:9},
{timestamp:7,open:9,high:10,low:4.8,close:9.5},
{timestamp:8,open:9.5,high:12,low:9,close:11.5},
{timestamp:9,open:11.5,high:13,low:10,close:12.5}
];
test("diagnostic rejects too-short series and is report-only",()=>{
 const r=diagnoseMSS([],{});assert.equal(r.ok,false);assert.equal(r.reason,"INVALID_DIAGNOSTIC_INPUT");
});
test("pool sweep only counted after pool confirmation (no future pivots)",()=>{
 const r=diagnoseMSS(bars,{swingLookback:1,liquidityTolerance:0.2});
 assert.equal(r.ok,true);
 for(const e of r.events) if(!e.ambiguous) assert.ok(e.pool.confirmedAtIndex<e.sweepIndex);
 assert.ok(r.events.some(e=>e.sweepIndex===6));
});
test("events are unique by sweep candle, not replay snapshot repetitions",()=>{
 const r=diagnoseMSS(bars,{swingLookback:1,liquidityTolerance:0.2});
 const ids=r.events.map(e=>e.id);assert.equal(new Set(ids).size,ids.length);
 assert.equal(r.uniqueSweepCandleEvents,r.events.length);
});
test("MSS variant fields are diagnostics and never trade signals",()=>{
 const r=diagnoseMSS(bars,{swingLookback:1,liquidityTolerance:0.2});
 assert.equal("signal" in r,false);
 for(const e of r.events) if(!e.ambiguous) {
   assert.ok("sameCandleCloseCross" in e.alternatives);
   assert.ok("strictCloseMSSIndex" in e.alternatives);
   assert.ok("wickBreakAfterSweepIndex" in e.alternatives);
 }
});

test("lag-window counts are monotonic and expose long-delay candidates",()=>{
 const r=diagnoseMSS(bars,{swingLookback:1,liquidityTolerance:0.2,lagWindowsBars:[1,5,10]});
 const m=r.metrics.strictCloseMSSWithinLagWindows;
 assert.ok(m[1]<=m[5]&&m[5]<=m[10]);
 assert.ok(r.metrics.strictMSSLagBars.max===null||r.metrics.strictMSSLagBars.max>=r.metrics.strictMSSLagBars.min);
});
test("invalid lag windows fail closed",()=>{
 const r=diagnoseMSS(bars,{swingLookback:1,liquidityTolerance:0.2,lagWindowsBars:[0]});
 assert.equal(r.ok,false);assert.equal(r.reason,"INVALID_DIAGNOSTIC_INPUT");
});
