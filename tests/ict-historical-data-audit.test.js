"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {auditHistoricalSeries}=require("../ict-historical-data-audit");
const candle=(ts,o=10,h=11,l=9,c=10)=>({timestamp:ts,open:o,high:h,low:l,close:c});
test("audits flat bars, contiguous run sizes and time gaps without mutation",()=>{
 const a=[candle(0),candle(60000,10,10,10,10),candle(120000,10,10,10,10),candle(300000)];
 const before=JSON.stringify(a),r=auditHistoricalSeries(a);
 assert.equal(r.ok,true);assert.equal(r.candleCount,4);assert.equal(r.flatCandleCount,2);
 assert.equal(r.flatRunCount,1);assert.deepEqual(r.flatRunLengthCounts,{"2":1});
 assert.equal(r.flatRunMax,2);assert.equal(r.gapCount,1);assert.equal(r.missingExpectedBars,2);
 assert.equal(r.largestGapMinutes,3);assert.equal(JSON.stringify(a),before);
});
test("rejects nonchronological and invalid OHLC",()=>{
 assert.equal(auditHistoricalSeries([candle(0),candle(0)]).reason,"SERIES_INVALID");
 assert.equal(auditHistoricalSeries([candle(0),candle(60000,10,8,9,10)]).reason,"SERIES_INVALID");
});
test("flags off-grid gaps but does not infer their cause",()=>{
 const r=auditHistoricalSeries([candle(0),candle(90000)]);
 assert.equal(r.offGridGapCount,1);assert.match(r.warning,/Do not infer market closure/);
});
test("rejects too-short inputs",()=>assert.equal(auditHistoricalSeries([]).reason,"INVALID_AUDIT_INPUT"));
