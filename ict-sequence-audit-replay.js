/**
 * January 2025 XAUUSD ICT sequence audit replay, report-only.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {diagnoseMSS}=require("./ict-mss-diagnostic");
const {auditICTSequences}=require("./ict-sequence-audit");
const file=process.argv[2];if(!file||!fs.existsSync(file)){console.error("CSV_REQUIRED");process.exit(2);}
const p=importHistoricalCSV(fs.readFileSync(file,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});if(!p.ok){console.error(JSON.stringify({ok:false,reason:p.reason,errors:p.errors}));process.exit(1);}
const d=diagnoseMSS(p.candles,{swingLookback:3,liquidityTolerance:0.5});if(!d.ok){console.error(JSON.stringify({ok:false,reason:d.reason}));process.exit(1);}
const result=auditICTSequences(p.candles,d.events,{windows:{mss:15,displacement:5,fvg:5,entry:20},displacementBodyAtrMin:0.8,closeNearExtremePct:0.25});
if(!result.ok){console.error(JSON.stringify(result));process.exit(1);}
console.log(JSON.stringify({source:"Mirrored historical BID M1; provenance not independently authenticated",instrument:"XAUUSD",timeframe:"M1",candles:p.candleCount,diagnosticSweepEvents:d.nonAmbiguousSweepCandleEvents,ambiguousSweepEvents:d.ambiguousSweepEvents,counts:result.counts,stageDropoff:Object.fromEntries(["sweeps","mss","displacement","fvg","entryRevisit"].map(k=>[k,{count:result.counts[k],fromPrevious:k==="sweeps"?null:result.counts[({mss:"sweeps",displacement:"mss",fvg:"displacement",entryRevisit:"fvg"})[k]]} ])),settings:result.settings,failures:Object.fromEntries(["MSS_MISSING_OR_STALE","DISPLACEMENT_NOT_FOUND_WITHIN_WINDOW","FVG_NOT_FOUND_AFTER_DISPLACEMENT","NO_FVG_RETEST_WITHIN_ENTRY_WINDOW"].map(k=>[k,result.rows.filter(x=>x.reason===k).length])),caveat:result.caveat},null,2));
