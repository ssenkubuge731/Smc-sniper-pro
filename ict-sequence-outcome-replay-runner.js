/** January 2025 XAUUSD ICT outcome replay. Research-only. */
"use strict";
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {diagnoseMSS}=require("./ict-mss-diagnostic");
const {auditICTSequences}=require("./ict-sequence-audit");
const {replayICTSequenceOutcomes}=require("./ict-sequence-outcome-replay");
const file=process.argv[2],cost=Number(process.argv[3]??0);
if(!file||!fs.existsSync(file)){console.error("CSV_REQUIRED");process.exit(2);}
if(!Number.isFinite(cost)||cost<0){console.error("INVALID_COST_PRICE");process.exit(2);}
const p=importHistoricalCSV(fs.readFileSync(file,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
if(!p.ok){console.error(JSON.stringify({ok:false,reason:p.reason,errors:p.errors}));process.exit(1);}
const d=diagnoseMSS(p.candles,{swingLookback:3,liquidityTolerance:0.5});
const seq=auditICTSequences(p.candles,d.events,{windows:{mss:15,displacement:5,fvg:5,entry:20},displacementBodyAtrMin:0.8,closeNearExtremePct:0.25});
if(!seq.ok){console.error(JSON.stringify(seq));process.exit(1);}
const result=replayICTSequenceOutcomes(p.candles,seq.rows,{targetR:2,maxHoldBars:120,roundTripCostPrice:cost});
if(!result.ok){console.error(JSON.stringify(result));process.exit(1);}
console.log(JSON.stringify({source:"Mirrored BID dataset; provenance not authenticated",instrument:"XAUUSD",timeframe:"M1",candles:p.candles.length,sequenceAuditSettings:seq.settings,outcomeSettings:result.settings,summary:{completeSequences:seq.counts.entryRevisit,recordCount:result.recordCount,tradeCount:result.tradeCount,censoredCount:result.censoredCount,rejectedCount:result.rejectedCount,wins:result.wins,losses:result.losses,winRatePct:result.winRatePct,totalNetR:result.totalNetR,expectancyNetR:result.expectancyNetR,ambiguousBars:result.ambiguousBars,timeoutCount:result.timeoutCount},trades:result.trades,rejected:result.rejected,caveat:result.caveat},null,2));
