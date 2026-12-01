"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {isFlatCandle,flatRunLengths,filterLongFlatRuns}=require("../ict-data-quality");
const flat=(t,p=100)=>({timestamp:t,open:p,high:p,low:p,close:p});
const candle=(t,p=100)=>({timestamp:t,open:p,high:p+1,low:p-1,close:p});
test("detect flat candles and contiguous flat runs",()=>{
 const a=[flat(0),flat(1),candle(2),flat(3),candle(4)];
 assert.equal(isFlatCandle(a[0]),true);assert.equal(isFlatCandle(a[2]),false);
 assert.deepEqual(flatRunLengths(a),[{start:0,end:1,length:2},{start:3,end:3,length:1}]);
});
test("removes only flat runs meeting threshold and retains short flat candles",()=>{
 const a=[candle(0),flat(1),flat(2),flat(3),flat(4),flat(5),candle(6),flat(7),candle(8)];
 const r=filterLongFlatRuns(a,5);
 assert.equal(r.removedBars,5);assert.equal(r.removedRuns,1);assert.deepEqual(r.removedIndices,[1,2,3,4,5]);
 assert.deepEqual(r.candles.map(x=>x.timestamp),[0,6,7,8]);
});
test("fails closed on invalid threshold",()=>assert.equal(filterLongFlatRuns([],1).ok,false));
