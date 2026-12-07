"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {aggregateM1Candles,auditICTRawData,resolveEvaluationInterval,validateResearchConfig,REPLAY_PLAN}=require("../ict-pdf-real-data-replay");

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
 const minutes={M1:1,M5:5,M15:15,M30:30,H1:60,H4:240,D1:1440};
 assert.ok(REPLAY_PLAN.every(x=>minutes[x.context] > minutes[x.entry]));
});

test("audits real-data timeframe coverage without removing flat candles",()=>{
 const rows=["timestamp,open,high,low,close"];
 const start=Date.UTC(2025,0,1);
 for(let i=0;i<60;i++)rows.push([new Date(start+i*60000).toISOString(),100,101,99,100].join(","));
 const audit=auditICTRawData(rows.join("\n"));
 assert.equal(audit.ok,true);
 assert.equal(audit.raw.candles,60);
 assert.equal(audit.raw.flatCandles,0);
 assert.equal(audit.raw.flatCandlesRetained,true);
 assert.deepEqual(audit.resampled.map(x=>x.completeCandles),[60,12,4,2,1,0,0]);
});


test("January ICT research replay includes Asia, London, and New York kill zones",()=>{
 const config=JSON.parse(fs.readFileSync(path.join(__dirname,"../ict-pdf-january-2025-research-config.json"),"utf8"));
 assert.equal(config.model.sessionTimezone,"America/New_York");
 assert.deepEqual(config.model.killZoneWindows.map(x=>x.name),["Asia","London","New York"]);
 assert.deepEqual(config.model.killZoneWindows[2],{name:"New York",start:"07:00",end:"10:00"});
});

test("M1 can evaluate every closed candle while higher timeframes retain the five-minute baseline",()=>{
 const config={evaluationInterval:5,evaluationIntervalByTimeframe:{M1:1}};
 assert.equal(resolveEvaluationInterval(config,"M1"),1);
 for(const timeframe of ["M5","M15","M30","H1"])assert.equal(resolveEvaluationInterval(config,timeframe),5);
});
test("rejects invalid timeframe-specific evaluation intervals",()=>{
 const config={approvalStatus:"PROVISIONAL_RESEARCH_ONLY",mode:"intraday",
  model:{swingLookback:2,liquidityTolerance:0.2,displacementBodyRatio:0.6,minimumDisplacementRange:0.5,
   fvgInvalidationRule:"CLOSE_BEYOND_FAR_EDGE",setupInvalidationRule:"CLOSE_BEYOND_SWEEP_EXTREME",
   maximumSetupAgeBars:30,sessionTimezone:"America/New_York",killZoneWindows:[],minimumRiskReward:2,
   orderBlockBounds:"FULL_CANDLE",stopBuffer:0.1},
  htfContext:{lookback:2,liquidityTolerance:0.2,maximumContextAgeBars:20},
  costs:{spreadPrice:0,slippagePrice:0,commissionPrice:0},evaluationInterval:5,
  evaluationIntervalByTimeframe:{M1:0}};
 assert.equal(validateResearchConfig(config),"TIMEFRAME_EVALUATION_INTERVALS_INVALID");
});
