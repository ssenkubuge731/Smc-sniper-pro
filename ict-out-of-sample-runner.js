/**
 * Fixed-rule ICT out-of-sample replay across independent monthly files.
 * No parameter fitting on OOS months. Diagnostic cost inputs are price units.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {diagnoseMSS}=require("./ict-mss-diagnostic");
const {auditICTSequences}=require("./ict-sequence-audit");
const {replayICTSequenceOutcomes}=require("./ict-sequence-outcome-replay");
const files=process.argv.slice(2);
if(!files.length){console.error("CSV_FILES_REQUIRED");process.exit(2);}
const configs=[
 {name:"2R_sweep_stop_zero_cost",targetR:2,stopBufferPrice:0,roundTripCostPrice:0},
 {name:"2R_sweep_stop_cost_0.20",targetR:2,stopBufferPrice:0,roundTripCostPrice:0.2},
 {name:"2R_sweep_stop_cost_0.50",targetR:2,stopBufferPrice:0,roundTripCostPrice:0.5},
 {name:"2R_buffer_0.25_cost_0.20",targetR:2,stopBufferPrice:0.25,roundTripCostPrice:0.2}
];
const months=[];
for(const file of files){
 if(!fs.existsSync(file)){console.error("MISSING_FILE "+file);process.exit(2);}
 const p=importHistoricalCSV(fs.readFileSync(file,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
 if(!p.ok){console.error(JSON.stringify({ok:false,file,reason:p.reason,errors:p.errors}));process.exit(1);}
 const d=diagnoseMSS(p.candles,{swingLookback:3,liquidityTolerance:0.5});
 const seq=auditICTSequences(p.candles,d.events,{windows:{mss:15,displacement:5,fvg:5,entry:20},displacementBodyAtrMin:0.8,closeNearExtremePct:0.25});
 if(!seq.ok){console.error(JSON.stringify({ok:false,file,reason:"SEQUENCE_AUDIT_FAILED"}));process.exit(1);}
 const results=configs.map(c=>{
  const r=replayICTSequenceOutcomes(p.candles,seq.rows,{targetR:c.targetR,maxHoldBars:120,stopBufferPrice:c.stopBufferPrice,roundTripCostPrice:c.roundTripCostPrice});
  if(!r.ok){console.error(JSON.stringify({ok:false,file,config:c,reason:r.reason}));process.exit(1);}
  return {config:c.name,tradeCount:r.tradeCount,wins:r.wins,losses:r.losses,winRatePct:r.winRatePct,totalNetR:r.totalNetR,expectancyNetR:r.expectancyNetR,timeoutCount:r.timeoutCount,rejectedCount:r.rejectedCount,censoredCount:r.censoredCount};
 });
 months.push({file,candles:p.candles.length,utcStart:new Date(p.candles[0].timestamp).toISOString(),utcEnd:new Date(p.candles[p.candles.length-1].timestamp).toISOString(),completeSequences:seq.counts.entryRevisit,results});
}
const aggregate=configs.map(c=>{
 const rows=months.map(m=>m.results.find(r=>r.config===c.name));
 const trades=rows.reduce((s,r)=>s+r.tradeCount,0),wins=rows.reduce((s,r)=>s+r.wins,0),net=rows.reduce((s,r)=>s+r.totalNetR,0);
 return {config:c.name,months:rows.length,tradeCount:trades,wins,losses:trades-wins,winRatePct:trades?+(wins/trades*100).toFixed(2):null,totalNetR:+net.toFixed(5),expectancyNetR:trades?+(net/trades).toFixed(5):null,positiveMonths:rows.filter(r=>r.totalNetR>0).length,monthlyNetR:rows.map(r=>r.totalNetR)};
});
console.log(JSON.stringify({source:"Mirrored BID dataset; provenance not authenticated",instrument:"XAUUSD",timeframe:"M1",design:"Chronological holdout: January 2025 was used for initial exploration; these months are held out and no parameters are fit here.",fixedRules:{swingLookback:3,liquidityTolerance:0.5,mssWindow:15,displacementWindow:5,fvgWindow:5,entryWindow:20,displacementBodyAtrMin:0.8,closeNearExtremePct:0.25,maxHoldBars:120},costsAreIllustrativePriceUnits:true,months,aggregate,monthlyFileCount:months.length,caveat:"Exploratory holdout only, not fully independent vendor data. Single-sided BID bars, no authenticated provenance, no spread model calibrated to a broker, and no separate slippage model. Sequence parameters were fixed from January research, so this tests temporal transfer but not strategy validity."},null,2));
