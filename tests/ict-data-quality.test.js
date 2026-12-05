"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {isFlatCandle,flatRunLengths,filterLongFlatRuns,filterFlatCandles,gapSummary}=require("../ict-data-quality");
const flat=t=>({timestamp:t,open:100,high:100,low:100,close:100}),moving=t=>({timestamp:t,open:100,high:101,low:99,close:100});
test("identifies zero-range bars and runs",()=>{const a=[flat(0),flat(1),moving(2),flat(3)];assert.equal(isFlatCandle(a[0]),true);assert.deepEqual(flatRunLengths(a),[{start:0,end:1,length:2},{start:3,end:3,length:1}]);});
test("legacy long-run filter remains unchanged",()=>{const a=[moving(0),flat(1),flat(2),flat(3),flat(4),flat(5),moving(6)];const r=filterLongFlatRuns(a,5);assert.equal(r.removedBars,5);assert.deepEqual(r.candles.map(c=>c.timestamp),[0,6]);});
test("activity-aware filter removes all flat bars only from copied series",()=>{const a=[moving(0),flat(1),moving(2),flat(3),flat(4),moving(5)];const r=filterFlatCandles(a);assert.equal(r.removedBars,3);assert.equal(r.method,"ZERO_RANGE_REMOVAL_SENSITIVITY_ONLY");assert.match(r.note,/does not establish no tick activity/);assert.deepEqual(r.removedIndices,[1,3,4]);assert.deepEqual(r.candles.map(c=>c.timestamp),[0,2,5]);assert.equal(a.length,6);});
test("invalid input rejected and removed bars create measurable gaps",()=>{assert.equal(filterFlatCandles(null).ok,false);assert.deepEqual(gapSummary([moving(0),moving(120000),moving(240000)]),{gapCount:2,largestGapMinutes:2});});
test("threshold validation",()=>assert.equal(filterLongFlatRuns([],1).ok,false));