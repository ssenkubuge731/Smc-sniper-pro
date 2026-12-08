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
 assert.ok(Array.isArray(r.tradeDiagnostics));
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


const { IncrementalICTObservationEngine } = require("../ict-incremental-observation-engine");
const { deriveICTSequence } = require("../ict-market-data");

test("incremental ICT observations match full causal recomputation at each prefix", () => {
 const config = { swingLookback:2, liquidityTolerance:0.25, displacementBodyRatio:0.6,
  minimumDisplacementRange:0.5, fvgInvalidationRule:"CLOSE_BEYOND_FAR_EDGE",
  setupInvalidationRule:"CLOSE_BEYOND_SWEEP_EXTREME", maximumSetupAgeBars:12 };
 let seed=20261206, close=100;
 const candles=Array.from({length:180},(_,i)=>{
  seed=(seed*1664525+1013904223)>>>0;
  const random=seed/0x100000000, open=close, move=(random-0.49)*2.4;
  close=open+move;
  seed=(seed*1664525+1013904223)>>>0;
  const wick=0.15+(seed/0x100000000)*0.9;
  seed=(seed*1664525+1013904223)>>>0;
  const high=Math.max(open,close)+wick*(seed/0x100000000);
  seed=(seed*1664525+1013904223)>>>0;
  const low=Math.min(open,close)-wick*(seed/0x100000000);
  return {timestamp:1735689600000+i*60000,open,high,low,close};
 });
 const engine=new IncrementalICTObservationEngine(config);
 for(let end=0;end<candles.length;end++){
  const actual=engine.append(candles[end]);
  if(end<8) continue;
  const expected=deriveICTSequence(candles.slice(0,end+1),config);
  assert.deepEqual(actual.confirmedPivots,expected.confirmedPivots,"pivots at "+end);
  assert.deepEqual(actual.liquidityPools,expected.liquidityPools,"pools at "+end);
  assert.deepEqual(actual.liquidityLevels,expected.liquidityLevels,"levels at "+end);
  assert.deepEqual(actual.sequences,expected.sequences,"sequences at "+end);
  assert.deepEqual(actual.latestSequence,expected.latestSequence,"latest sequence at "+end);
 }
 assert.equal(engine.snapshot().work.candlesProcessed,candles.length);
});


test("compact incremental snapshot exposes only the newest eligible setup", () => {
 const config={swingLookback:2,liquidityTolerance:0.25,displacementBodyRatio:0.6,
  minimumDisplacementRange:0.5,fvgInvalidationRule:"CLOSE_BEYOND_FAR_EDGE",
  setupInvalidationRule:"CLOSE_BEYOND_SWEEP_EXTREME",maximumSetupAgeBars:12};
 const engine=new IncrementalICTObservationEngine(config);
 let seed=20261207, close=100;
 for(let i=0;i<240;i++){
  seed=(seed*1664525+1013904223)>>>0;
  const open=close, move=(seed/0x100000000-0.49)*2.4;
  close=open+move;
  seed=(seed*1664525+1013904223)>>>0;
  const high=Math.max(open,close)+0.1+seed/0x100000000;
  seed=(seed*1664525+1013904223)>>>0;
  const low=Math.min(open,close)-0.1-seed/0x100000000;
  engine.append({timestamp:1735689600000+i*60000,open,high,low,close});
 }
 const full=engine.snapshot();
 const compact=engine.snapshot({compact:true});
 const eligible=full.sequences.filter(s=>s.sweep&&s.mss&&s.displacement&&s.fvg&&
  ["FVG_FRESH","PARTIALLY_MITIGATED"].includes(s.status));
 assert.ok(compact.sequences.length<=1);
 assert.deepEqual(compact.sequences,eligible.length?[eligible[eligible.length-1]]:[]);
 assert.deepEqual(compact.latestSequence,full.latestSequence);
});


test("replay records evaluations before the first causal HTF snapshot instead of silently skipping them",()=>{
 const future="2025-01-01T00:20:00.000Z";
 const input={...base,includeObservations:true,contextSnapshots:[{asOfTimestamp:future,context:{asOfTimestamp:future}}]};
 const replay=runICTPdfHistoricalReplay(input);
 assert.equal(replay.ok,true);
 assert.equal(replay.data.unavailableContextEvaluations,replay.observationCount);
 assert.ok(replay.observations.every(x=>x.reason==="NO_CAUSAL_HTF_CONTEXT_AVAILABLE"));
 assert.equal(replay.diagnostics.stageCounts.context,replay.observationCount);
});

test("optional setup trace is explicit and omitted by default",()=>{
 const ordinary=runICTPdfHistoricalReplay(base);
 const traced=runICTPdfHistoricalReplay({...base,includeSetupTrace:true});
 assert.equal(Object.hasOwn(ordinary,"setupTrace"),false);
 assert.ok(Array.isArray(traced.setupTrace));
});


test("direction and draw conflicts are classified in the correct diagnostic stage",()=>{
 const d=summarizeReplayDiagnostics([
  {signal:"WAIT",reason:"DRAW_AND_SWEEP_DIRECTION_CONFLICT"},
  {signal:"WAIT",reason:"DRAW_TARGET_NOT_IN_DIRECTION"},
  {signal:"WAIT",reason:"DRAW_ON_LIQUIDITY_ALREADY_TAPPED"}
 ],[]);
 assert.equal(d.stageCounts.directionAndDraw,2);
 assert.equal(d.stageCounts.context,1);
});

test("HTF contexts expire at their explicit lifecycle timestamp",()=>{
 const expiry="2025-01-01T00:04:00.000Z";
 const asOf="2024-12-31T23:59:00.000Z";
 const context={...base.contextSnapshots[0].context,asOfTimestamp:asOf};
 const snapshot={asOfTimestamp:asOf,context,lifecycle:{expiresAtTimestamp:expiry}};
 const replay=runICTPdfHistoricalReplay({...base,includeObservations:true,contextSnapshots:[snapshot]});
 assert.equal(replay.ok,true);
 assert.ok(replay.observations.some(x=>x.reason==="HTF_CONTEXT_EXPIRED"));
});

test("HTF contexts are rejected after their structural invalidation timestamp",()=>{
 const invalidated="2025-01-01T00:04:00.000Z";
 const asOf="2024-12-31T23:59:00.000Z";
 const context={...base.contextSnapshots[0].context,asOfTimestamp:asOf};
 const snapshot={asOfTimestamp:asOf,context,lifecycle:{invalidatedAtTimestamp:invalidated}};
 const replay=runICTPdfHistoricalReplay({...base,includeObservations:true,contextSnapshots:[snapshot]});
 assert.equal(replay.ok,true);
 assert.ok(replay.observations.some(x=>x.reason==="HTF_CONTEXT_STRUCTURALLY_INVALIDATED"));
});

const {buildTradeDiagnostics}=require("../ict-pdf-historical-replay");
test("trade diagnostics calculate MFE and MAE in price and R without guessing intrabar order",()=>{
 const candles=[
  {timestamp:0,open:100,high:101,low:99,close:100},
  {timestamp:60000,open:100,high:103,low:98,close:102},
  {timestamp:120000,open:102,high:104,low:97,close:99}
 ];
 const trades=[{direction:"BUY",signalIndex:0,signalTimestamp:0,entryIndex:1,
  entryTimestamp:60000,entryFill:100,exitIndex:2,exitTimestamp:120000,exitFill:98,
  outcome:"STOP",initialRisk:2,targetPrice:104,stopPrice:98,plannedRR:2,netR:-1}];
 const setupSnapshot={
  sweep:{timestamp:"s"},structuralPivot:{type:"HIGH",price:103},
  mss:{timestamp:"m"},displacement:{timestamp:"d"},fvg:{timestamp:"f"},
  status:"FVG_FRESH",setupReason:"FVG_FRESH_UNMITIGATED"
 };
 const signals=[{candleIndex:0,setupKey:"test",
  eventTimestamps:{sweep:"s",mss:"m",displacement:"d",fvg:"f"},
  setupSnapshot}];
 const unrelatedObservation={candleIndex:0,latestSequence:{
  status:"INVALIDATED",sweep:{timestamp:"wrong"},mss:null,displacement:null,fvg:null
 }};
 const out=buildTradeDiagnostics(candles,trades,signals,[unrelatedObservation]);
 assert.equal(out.length,1);
 assert.equal(out[0].mfePrice,4);
 assert.equal(out[0].mfeR,2);
 assert.equal(out[0].maePrice,3);
 assert.equal(out[0].maeR,1.5);
 assert.equal(out[0].minutesHeld,1);
 assert.equal(out[0].exitBarAlsoTouchedBothStopAndTarget,true);
 assert.equal(out[0].intrabarPathOrderingKnown,false);
 assert.deepEqual(out[0].eventTimestamps,{sweep:"s",mss:"m",displacement:"d",fvg:"f"});
 assert.equal(out[0].setupEvidenceMatchesSignal,true);
 assert.deepEqual(out[0].setupSnapshot,setupSnapshot,
  "trade must retain its own model-selected setup, not the latest observation");
});

test("trade diagnostics never substitute an unrelated latest observation for missing signal evidence",()=>{
 const candles=[
  {timestamp:0,open:100,high:101,low:99,close:100},
  {timestamp:60000,open:100,high:103,low:98,close:102}
 ];
 const trade={direction:"BUY",signalIndex:0,entryIndex:1,entryTimestamp:60000,
  entryFill:100,exitIndex:1,exitTimestamp:60000,exitFill:98,outcome:"STOP",
  initialRisk:2,targetPrice:104,stopPrice:98,plannedRR:2,netR:-1};
 const unrelated={status:"FVG_FRESH",sweep:{timestamp:"unrelated"}};
 const out=buildTradeDiagnostics(candles,[trade],
  [{candleIndex:0,eventTimestamps:{sweep:"expected"},setupSnapshot:null}],
  [{candleIndex:0,latestSequence:unrelated}]);
 assert.equal(out[0].setupSnapshot,null);
 assert.equal(out[0].setupEvidenceMatchesSignal,false);
});
