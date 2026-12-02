/**
 * Independent-timeframe ICT sequence audit from 2025 XAUUSD BID M1 history.
 * Each timeframe is audited separately; this is not cross-timeframe confluence
 * and not an outcome/profitability backtest.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {filterXauUsdTradingCandles}=require("./ict-xauusd-session-filter");
const {aggregateM1Candles,TIMEFRAME_MINUTES}=require("./ict-timeframe-aggregation");
const {diagnoseMSS}=require("./ict-mss-diagnostic");
const {auditICTSequences}=require("./ict-sequence-audit");
const TIMEFRAMES=["M1","M5","M15","M30","H1"];
const BASE_WINDOWS_MINUTES=Object.freeze({mss:15,displacement:5,fvg:5,entry:20});
function timeframeWindows(timeframe){
 const mins=TIMEFRAME_MINUTES[timeframe];
 if(!mins)return null;
 return Object.fromEntries(Object.entries(BASE_WINDOWS_MINUTES).map(([k,v])=>[k,Math.max(1,Math.ceil(v/mins))]));
}
function segmentCandles(candles,timeframe){
 const mins=TIMEFRAME_MINUTES[timeframe];
 if(!mins||!Array.isArray(candles))return [];
 const step=mins*60000,segments=[];let current=[];
 for(const candle of candles){
  if(current.length&&candle.timestamp-current[current.length-1].timestamp!==step){segments.push(current);current=[];}
  current.push(candle);
 }
 if(current.length)segments.push(current);
 return segments;
}
function monthKey(timestamp){return new Date(timestamp).toISOString().slice(0,7);}
function createMonth(){return {candles:0,segments:0,sweeps:0,ambiguousSweeps:0,mss:0,displacement:0,fvg:0,entryRevisits:0};}
function auditICTMultiTimeframes(m1Candles){
 if(!Array.isArray(m1Candles)||m1Candles.length<8)return {ok:false,reason:"INSUFFICIENT_M1_CANDLES"};
 for(let i=0;i<m1Candles.length;i++){
  const c=m1Candles[i];
  if(!c||!Number.isFinite(c.timestamp)||![c.open,c.high,c.low,c.close].every(Number.isFinite)||
   c.high<Math.max(c.open,c.close,c.low)||c.low>Math.min(c.open,c.close,c.high)||
   (i&&c.timestamp<=m1Candles[i-1].timestamp))return {ok:false,reason:"INVALID_OR_NON_CHRONOLOGICAL_M1"};
 }
 const session=filterXauUsdTradingCandles(m1Candles);
 if(!session.ok||session.openSessionCount<8)return {ok:false,reason:"INSUFFICIENT_OPEN_SESSION_CANDLES"};
 const reports={};
 for(const timeframe of TIMEFRAMES){
  const aggregated=timeframe==="M1"?{ok:true,candles:session.candles,inputCount:session.openSessionCount,outputCount:session.openSessionCount,skippedIncompleteBuckets:0}:aggregateM1Candles(session.candles,timeframe);
  if(!aggregated.ok)return {ok:false,reason:"TIMEFRAME_AGGREGATION_FAILED",timeframe,detail:aggregated.reason};
  const candles=aggregated.candles,segments=segmentCandles(candles,timeframe),windows=timeframeWindows(timeframe);
  const months={};for(let m=1;m<=12;m++){const key="2025-"+String(m).padStart(2,"0");months[key]=createMonth();}
  const totals=createMonth();let auditedSegments=0,shortSegments=0;
  for(const candle of candles){const key=monthKey(candle.timestamp);if(!months[key])months[key]=createMonth();months[key].candles++;totals.candles++;}
  for(const segment of segments){
   if(segment.length<8){shortSegments++;continue;}
   auditedSegments++;
   const diagnostic=diagnoseMSS(segment,{swingLookback:3,liquidityTolerance:0.5,lagWindowsBars:[windows.mss]});
   if(!diagnostic.ok)return {ok:false,reason:"MSS_DIAGNOSTIC_FAILED",timeframe,detail:diagnostic.reason};
   const sequence=auditICTSequences(segment,diagnostic.events,{windows,displacementBodyAtrMin:0.8,closeNearExtremePct:0.25});
   if(!sequence.ok)return {ok:false,reason:"SEQUENCE_AUDIT_FAILED",timeframe,detail:sequence.reason};
   for(const row of sequence.rows){
    const key=monthKey(segment[row.sweepIndex].timestamp);if(!months[key])months[key]=createMonth();
    const monthly=months[key];
    monthly.sweeps++;totals.sweeps++;
    if(row.mssIndex!==null){monthly.mss++;totals.mss++;}
    if(row.displacementIndex!==null){monthly.displacement++;totals.displacement++;}
    if(row.fvgIndex!==null){monthly.fvg++;totals.fvg++;}
    if(row.entryIndex!==null){monthly.entryRevisits++;totals.entryRevisits++;}
   }
   for(const event of diagnostic.events.filter(e=>e.ambiguous)){
    const key=monthKey(segment[event.sweepIndex].timestamp);if(!months[key])months[key]=createMonth();
    months[key].ambiguousSweeps++;totals.ambiguousSweeps++;
   }
  }
  for(const segment of segments){const key=monthKey(segment[0].timestamp);if(!months[key])months[key]=createMonth();months[key].segments++;totals.segments++;}
  reports[timeframe]={timeframeMinutes:TIMEFRAME_MINUTES[timeframe],inputM1Count:session.openSessionCount,
   outputCandleCount:candles.length,skippedIncompleteBuckets:aggregated.skippedIncompleteBuckets??0,
   segmentCount:segments.length,auditedSegments,segmentsTooShort:shortSegments,windowsBars:windows,
   totals,months:Object.fromEntries(Object.entries(months).filter(([,v])=>v.candles>0))};
 }
 return {ok:true,instrument:"XAUUSD",source:"Dukascopy-labelled mirrored BID M1; provenance not independently authenticated",
  method:{timeframes:TIMEFRAMES,sessionMask:"baseline weekly XAU/USD mask only; holiday-specific windows not applied",flatCandles:"preserved; no stale quote filtering",
   segmentation:"each continuous timeframe run is audited separately; sequences cannot cross missing bars, daily breaks, weekends or incomplete aggregation buckets",
   windows:"M1 baseline windows expressed in minutes then rounded up to whole bars for each timeframe",
   detector:{swingLookback:3,liquidityTolerance:0.5,displacementBodyAtrMin:0.8,closeNearExtremePct:0.25},
   interpretation:"Independent timeframe sequence counts only. No HTF/LTF alignment, cross-timeframe confluence, entry outcome replay, costs, or profitability claim."},
  dataQuality:{rawM1Count:m1Candles.length,openSessionM1Count:session.openSessionCount,excludedWeeklyClosedM1Count:session.closedSessionCount,openFlatM1Count:session.openFlatCandles},
  reports};
}
if(require.main===module){
 const file=process.argv[2];if(!file||!fs.existsSync(file)){console.error("CSV_REQUIRED");process.exit(2);}
 const parsed=importHistoricalCSV(fs.readFileSync(file,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
 if(!parsed.ok){console.error(JSON.stringify({ok:false,reason:parsed.reason,errors:parsed.errors}));process.exit(1);}
 const result=auditICTMultiTimeframes(parsed.candles);if(!result.ok){console.error(JSON.stringify(result));process.exit(1);}
 console.log(JSON.stringify(result,null,2));
}
module.exports={TIMEFRAMES,BASE_WINDOWS_MINUTES,timeframeWindows,segmentCandles,auditICTMultiTimeframes};
