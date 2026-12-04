"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {aggregateM1Candles,validateResearchConfig,REPLAY_PLAN}=require("../ict-pdf-real-data-replay");

function m1(count,start=Date.UTC(2025,0,1)){
 return Array.from({length:count},(_,i)=>({timestamp:start+i*60000,open:100+i,high:102+i,low:99+i,close:101+i}));
}
test("aggregates complete UTC candles and timestamps them at their close",()=>{
 const bars=aggregateM1Candles(m1(10),5);
 assert.equal(bars.length,2);
 assert.equal(bars[0].timestamp,Date.UTC(2025,0,1,0,5));
 assert.equal(bars[0].closeTimestamp,bars[0].timestamp);
 assert.equal(bars[0].open,100);assert.equal(bars[0].close,105);
 assert.equal(bars[0].high,106);assert.equal(bars[0].low,99);
});
test("does not fabricate partial or gapped higher-timeframe candles",()=>{
 const rows=m1(10).filter((_,i)=>i!==3);
 assert.equal(aggregateM1Candles(rows,5).length,1);
 assert.equal(aggregateM1Candles(m1(4),5).length,0);
});
test("preserves zero-range source bars in resampled OHLC",()=>{
 const rows=m1(5);rows[2]={timestamp:rows[2].timestamp,open:100,high:100,low:100,close:100};
 const bars=aggregateM1Candles(rows,5);
 assert.equal(bars.length,1);assert.equal(bars[0].low,99);
});
test("requires explicit provisional research configuration and cost assumptions",()=>{
 assert.equal(validateResearchConfig({}),"CONFIG_MUST_BE_MARKED_PROVISIONAL_RESEARCH_ONLY");
 assert.equal(validateResearchConfig({approvalStatus:"PROVISIONAL_RESEARCH_ONLY",mode:"intraday"}),"MODEL_CONTEXT_AND_COSTS_REQUIRED");
});
test("replay plan covers all supported intraday entry timeframes with higher-timeframe context",()=>{
 assert.deepEqual(REPLAY_PLAN.map(x=>x.entry),["M1","M5","M15","M30","H1"]);
 const minutes={M1:1,M5:5,M15:15,M30:30,H1:60,H4:240,D1:1440};\n assert.ok(REPLAY_PLAN.every(x=>minutes[x.context] > minutes[x.entry]));
});
