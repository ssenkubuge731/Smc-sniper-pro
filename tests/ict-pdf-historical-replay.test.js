"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {validateInput,runICTPdfHistoricalReplay,evaluationStepBars}=require("../ict-pdf-historical-replay");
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
test("converts minute-based cadence into the correct entry-bar interval",()=>{
 assert.equal(evaluationStepBars("M1",5),5);
 assert.equal(evaluationStepBars("M5",5),1);
 assert.equal(evaluationStepBars("M15",5),1);
 assert.equal(evaluationStepBars("H1",5),1);
 assert.equal(evaluationStepBars("UNKNOWN",5),null);
});
test("requires an explicit minute-based evaluation interval",()=>{
 assert.equal(validateInput({...base,evaluationInterval:undefined}),"EXPLICIT_EVALUATION_INTERVAL_MINUTES_REQUIRED");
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

const {summarizeReplayDiagnostics}=require("../ict-pdf-historical-replay");
test("diagnostics count consecutive WAIT reasons as episodes, not independent setups",()=>{
 const observations=[
  {signal:"WAIT",reason:"WAITING_FOR_MSS"},
  {signal:"WAIT",reason:"WAITING_FOR_MSS"},
  {signal:"WAIT",reason:"WAITING_FOR_MSS"},
  {signal:"WAIT",reason:"PREMIUM_DISCOUNT_MISMATCH"},
  {signal:"WAIT",reason:"WAITING_FOR_MSS"},
  {signal:"WAIT",reason:"WAITING_FOR_MSS"}
 ];
 const d=summarizeReplayDiagnostics(observations,[]);
 assert.equal(d.evaluationCount,6);
 assert.equal(d.rawEvaluationReasonCounts.WAITING_FOR_MSS,5);
 assert.equal(d.reasonEpisodeCounts.WAITING_FOR_MSS,2);
 assert.equal(d.reasonEpisodeCount,3);
 assert.equal(d.episodeStageCounts.mss,2);
 assert.equal(d.stageCounts.mss,5);
 assert.match(d.diagnosticNote,/must not be interpreted as independent setups/);
});
