/**
 * Independent per-timeframe ICT outcome replay for 2025 XAUUSD BID research.
 * Monthly files are processed separately. Higher-TF windows preserve M1 clock durations.
 * This is research normalization, not an approved live rule.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {aggregateM1Candles}=require("./ict-timeframe-aggregation");
const {filterXauUsdTradingCandles}=require("./ict-xauusd-session-filter");
const {diagnoseMSS}=require("./ict-mss-diagnostic");
const {auditICTSequences}=require("./ict-sequence-audit");
const {replayICTSequenceOutcomes}=require("./ict-sequence-outcome-replay");
const file=process.argv[2];
if(!file||!fs.existsSync(file)){console.error("CSV_REQUIRED");process.exit(2);}
const parsed=importHistoricalCSV(fs.readFileSync(file,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
if(!parsed.ok){console.error(JSON.stringify({ok:false,reason:parsed.reason,errors:parsed.errors}));process.exit(1);}
const session=filterXauUsdTradingCandles(parsed.candles);
if(!session.ok){console.error(JSON.stringify({ok:false,reason:session.reason}));process.exit(1);}
const sessionCandles=session.candles;
const base={windows:{mss:15,displacement:5,fvg:5,entry:20},displacementBodyAtrMin:0.8,closeNearExtremePct:0.25,maxHoldBars:120,targetR:2};
const minutes={M1:1,M5:5,M15:15,M30:30,H1:60},costs=[0,0.2,0.5],timeframes={};
for(const [tf,barMinutes] of Object.entries(minutes)){
 const aggregated=aggregateM1Candles(sessionCandles,tf);
 if(!aggregated.ok){console.error(JSON.stringify({ok:false,timeframe:tf,reason:aggregated.reason}));process.exit(1);}
 const candles=aggregated.candles;
 const windows=Object.fromEntries(Object.entries(base.windows).map(([k,v])=>[k,Math.max(1,Math.ceil(v/barMinutes))]));
 const maxHoldBars=Math.max(1,Math.ceil(base.maxHoldBars/barMinutes));
 const diagnostics=diagnoseMSS(candles,{swingLookback:3,liquidityTolerance:0.5});
 if(!diagnostics.ok){console.error(JSON.stringify({ok:false,timeframe:tf,reason:diagnostics.reason}));process.exit(1);}
 const sequences=auditICTSequences(candles,diagnostics.events,{windows,displacementBodyAtrMin:base.displacementBodyAtrMin,closeNearExtremePct:base.closeNearExtremePct});
 if(!sequences.ok){console.error(JSON.stringify({ok:false,timeframe:tf,reason:sequences.reason}));process.exit(1);}
 const outcomes=[];
 for(const cost of costs){
  const replay=replayICTSequenceOutcomes(candles,sequences.rows,{targetR:base.targetR,maxHoldBars,roundTripCostPrice:cost});
  if(!replay.ok){console.error(JSON.stringify({ok:false,timeframe:tf,cost,reason:replay.reason}));process.exit(1);}
  outcomes.push({roundTripCostPrice:cost,recordCount:replay.recordCount,scoredTrades:replay.tradeCount,censoredTrades:replay.censoredCount,rejectedTrades:replay.rejectedCount,wins:replay.wins,losses:replay.losses,winRatePct:replay.winRatePct,totalNetR:replay.totalNetR,expectancyNetR:replay.expectancyNetR,ambiguousBars:replay.ambiguousBars,timeoutCount:replay.timeoutCount});
 }
 timeframes[tf]={barMinutes,inputM1Candles:sessionCandles.length,outputCandles:candles.length,skippedIncompleteBuckets:aggregated.skippedIncompleteBuckets??0,settings:{windows,windowDurationsMinutes:Object.fromEntries(Object.entries(windows).map(([k,v])=>[k,v*barMinutes])),maxHoldBars,maxHoldMinutes:maxHoldBars*barMinutes,targetR:base.targetR,swingLookback:3,liquidityTolerance:0.5,displacementBodyAtrMin:base.displacementBodyAtrMin,closeNearExtremePct:base.closeNearExtremePct},diagnostics:{sweepEvents:diagnostics.uniqueSweepCandleEvents,ambiguousSweepEvents:diagnostics.ambiguousSweepEvents,pivots:diagnostics.pivotCount,liquidityPools:diagnostics.liquidityPoolCount},sequenceCounts:sequences.counts,outcomes};
}
const month=(file.match(/2025_(\d{2})/)||[])[1]||null;
console.log(JSON.stringify({ok:true,instrument:"XAUUSD",source:"Dukascopy-labelled mirrored public BID M1 history; provenance not independently authenticated",month,sourceCandles:parsed.candles.length,sessionCandles:session.openSessionCount,excludedClosedSessionCandles:session.closedSessionCount,openSessionFlatCandles:session.openFlatCandles,sessionPolicy:session.policy,sourceTimeframe:"M1",aggregation:"UTC epoch-aligned complete contiguous buckets only; no interpolation; flat candles retained",method:"Independent detector, sequence and outcome replay on each timeframe. M1 baseline windows are converted to equivalent clock durations using ceil-to-whole-bar rounding. No cross-timeframe confluence or top-down production hierarchy.",costs,timeframes,limitations:["Higher-timeframe windows are rounded up to whole bars; effective durations are reported.","Each month is replayed independently; no signals cross month boundaries.","Illustrative costs are price units, not broker-calibrated spread, commission or slippage.","Detector and sequence rules are exploratory proxies, not validated ICT rules.","D1/H4 are context-only per owner decision; this replay isolates entry timeframes and does not use D1/H4 to authorize signals.","Research flags remain in the raw replay; the prior flagged-path sensitivity study was not a full counterfactual detector rerun."]},null,2));
