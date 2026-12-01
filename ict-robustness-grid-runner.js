/**
 * ICT outcome robustness grid. Research-only; no trading.
 * Sensitivity ranges are diagnostic price-unit assumptions, not broker cost estimates.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {diagnoseMSS}=require("./ict-mss-diagnostic");
const {auditICTSequences}=require("./ict-sequence-audit");
const {replayICTSequenceOutcomes}=require("./ict-sequence-outcome-replay");
const file=process.argv[2];
if(!file||!fs.existsSync(file)){console.error("CSV_REQUIRED");process.exit(2);}
const p=importHistoricalCSV(fs.readFileSync(file,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
if(!p.ok){console.error(JSON.stringify({ok:false,reason:p.reason,errors:p.errors}));process.exit(1);}
const d=diagnoseMSS(p.candles,{swingLookback:3,liquidityTolerance:0.5});
const seq=auditICTSequences(p.candles,d.events,{windows:{mss:15,displacement:5,fvg:5,entry:20},displacementBodyAtrMin:0.8,closeNearExtremePct:0.25});
if(!seq.ok){console.error(JSON.stringify(seq));process.exit(1);}
const targets=[1,1.5,2,3],buffers=[0,0.1,0.25,0.5],costs=[0,0.2,0.5,1];
const rows=[];
for(const targetR of targets)for(const stopBufferPrice of buffers)for(const roundTripCostPrice of costs){
 const r=replayICTSequenceOutcomes(p.candles,seq.rows,{targetR,maxHoldBars:120,stopBufferPrice,roundTripCostPrice});
 if(!r.ok){console.error(JSON.stringify({ok:false,reason:r.reason,config:{targetR,stopBufferPrice,roundTripCostPrice}}));process.exit(1);}
 rows.push({targetR,stopBufferPrice,roundTripCostPrice,tradeCount:r.tradeCount,censoredCount:r.censoredCount,rejectedCount:r.rejectedCount,wins:r.wins,losses:r.losses,winRatePct:r.winRatePct,totalNetR:r.totalNetR,expectancyNetR:r.expectancyNetR,timeoutCount:r.timeoutCount,ambiguousBars:r.ambiguousBars});
}
const baseline=rows.find(x=>x.targetR===2&&x.stopBufferPrice===0&&x.roundTripCostPrice===0);
console.log(JSON.stringify({source:"Mirrored BID dataset; provenance not authenticated",instrument:"XAUUSD",timeframe:"M1",candles:p.candles.length,sequenceAuditSettings:seq.settings,completeSequences:seq.counts.entryRevisit,grid:{targetR:targets,stopBufferPrice:buffers,roundTripCostPrice:costs,maxHoldBars:120,configurations:rows.length},baseline,results:rows,caveat:"Exploratory sensitivity only. Costs and stop buffers are illustrative price-unit assumptions, not verified broker conditions. No slippage beyond the round-trip cost input; same-candle SL/TP resolves to stop; end-of-data censoring excluded. Single month, unauthenticated mirrored data, no out-of-sample validation."},null,2));
