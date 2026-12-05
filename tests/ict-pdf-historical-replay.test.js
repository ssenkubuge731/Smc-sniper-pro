"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {validateInput,runICTPdfHistoricalReplay}=require("../ict-pdf-historical-replay");
const base={instrument:"XAUUSD",mode:"intraday",timeframe:"M1",
 candles:Array.from({length:10},(_,i)=>({timestamp:Date.UTC(2025,0,1,0,i),open:100,high:101,low:99,close:100})),
 contextSnapshots:[{asOfTimestamp:"2024-12-31T23:59:00.000Z",context:{asOfTimestamp:"2024-12-31T23:59:00.000Z"}}],
 config:{},costs:{spreadPrice:0,slippagePrice:0,commissionPrice:0},evaluationInterval:1};
test("requires timestamped HTF context snapshots",()=>{
 const x={...base,contextSnapshots:[]};
 assert.equal(validateInput(x),"TIMESTAMPED_HTF_CONTEXT_SNAPSHOTS_OR_HTF_CANDLES_REQUIRED");
});
test("rejects context snapshots with nonchronological timestamps",()=>{
 const a={asOfTimestamp:"2024-12-31T23:58:00Z",context:{asOfTimestamp:"2024-12-31T23:58:00Z"}};
 const b={asOfTimestamp:"2024-12-31T23:57:00Z",context:{asOfTimestamp:"2024-12-31T23:57:00Z"}};
 assert.equal(validateInput({...base,contextSnapshots:[a,b]}),"CONTEXT_SNAPSHOTS_NOT_CHRONOLOGICAL");
});
test("requires explicit evaluation interval",()=>{
 assert.equal(validateInput({...base,evaluationInterval:undefined}),"EXPLICIT_EVALUATION_INTERVAL_REQUIRED");
});
test("historical replay remains WAIT-only when no valid HTF context is supplied",()=>{
 const r=runICTPdfHistoricalReplay(base);
 assert.equal(r.ok,true); assert.equal(r.signal,"WAIT"); assert.equal(r.signalCount,0);
 assert.ok(r.observationCount>0); assert.equal(r.simulation.closedTrades,0);
});

test("accepts generated causal context from explicitly closed H4 candles",()=>{
 const rows=[[100,101,99,100],[100,105,98,101],[101,103,100,102],[102,110,96,104],[104,104,99,100],[100,106,94,103],[102,102,97,100],[100,103,92,101],[101,101,95,100],[100,105,90,104]];
 const htfCandles=rows.map((r,i)=>({timestamp:Date.UTC(2025,0,1,i),closeTimestamp:Date.UTC(2025,0,1,i+1),open:r[0],high:r[1],low:r[2],close:r[3]}));
 const input={...base,contextSnapshots:[],htfCandles,htfTimeframe:"H4",htfContextConfig:{lookback:1,liquidityTolerance:0.1}};
 assert.equal(validateInput(input),null);
 const replay=runICTPdfHistoricalReplay(input);
 assert.equal(replay.ok,true);
 assert.equal(replay.data.contextSource,"GENERATED_FROM_CLOSED_HTF_CANDLES");
});

test("generated HTF context validates when caller does not supply contextSnapshots",()=>{
 const rows=[[100,101,99,100],[100,105,98,101],[101,103,100,102],[102,110,96,104],[104,104,99,100],[100,106,94,103],[102,102,97,100],[100,103,92,101],[101,101,95,100],[100,105,90,104]];
 const htfCandles=rows.map((r,i)=>({timestamp:Date.UTC(2025,0,1,i),closeTimestamp:Date.UTC(2025,0,1,i+1),open:r[0],high:r[1],low:r[2],close:r[3]}));
 const input={...base,contextSnapshots:undefined,htfCandles,htfTimeframe:"H4",htfContextConfig:{lookback:1,liquidityTolerance:0.1}};
 assert.equal(validateInput(input),null);
 const replay=runICTPdfHistoricalReplay(input);
 assert.equal(replay.ok,true);
 assert.equal(replay.data.contextSource,"GENERATED_FROM_CLOSED_HTF_CANDLES");
});
