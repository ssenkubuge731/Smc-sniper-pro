/**
 * Dedicated ICT Model 1 historical XAUUSD M1 replay.
 * Research-only: uses existing diagnostic sequence detector, then scores (review workflow wiring verified).
 * only Sweep -> MSS -> displacement -> FVG -> retest -> close confirmation.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {diagnoseMSS}=require("./ict-mss-diagnostic");
const {auditICTSequences}=require("./ict-sequence-audit");
const {replayICTModel1}=require("./ict-model1-replay");
const file=process.argv[2],cost=Number(process.argv[3]??0);
if(!file||!fs.existsSync(file)){console.error("CSV_REQUIRED");process.exit(2);}
if(!Number.isFinite(cost)||cost<0){console.error("INVALID_COST_PRICE");process.exit(2);}
const imported=importHistoricalCSV(fs.readFileSync(file,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
if(!imported.ok){console.error(JSON.stringify({ok:false,reason:imported.reason,errors:imported.errors}));process.exit(1);}
const candles=imported.candles;
const diagnostic=diagnoseMSS(candles,{swingLookback:3,liquidityTolerance:0.5});
if(!diagnostic.ok){console.error(JSON.stringify(diagnostic));process.exit(1);}
const audit=auditICTSequences(candles,diagnostic.events,{
 windows:{mss:15,displacement:5,fvg:5,entry:20},
 displacementBodyAtrMin:0.8,closeNearExtremePct:0.25
});
if(!audit.ok){console.error(JSON.stringify(audit));process.exit(1);}
const result=replayICTModel1(candles,audit.rows.filter(x=>x.reason==="SEQUENCE_COMPLETE"),{
 targetR:2,maxHoldBars:120,confirmationWindowBars:5,stopBufferPrice:0,
 roundTripCostPrice:cost
});
if(!result.ok){console.error(JSON.stringify(result));process.exit(1);}
console.log(JSON.stringify({
 ok:true,model:"ICT_MODEL_1_SWEEP_MSS_FVG",
 source:{description:"January 2025 XAUUSD M1 public mirrored BID CSV; source provenance is not authenticated",file,
 instrument:"XAUUSD",timeframe:"M1",candles:candles.length,
 firstTimestamp:candles[0].timestamp,lastTimestamp:candles[candles.length-1].timestamp},
 detector:{diagnosticSettings:{swingLookback:3,liquidityTolerance:0.5},
 auditSettings:audit.settings,observations:audit.counts,
 completeSequences:audit.rows.filter(x=>x.reason==="SEQUENCE_COMPLETE").length},
 replay:result,
 limitations:[
 "This uses exploratory diagnostic/audit thresholds, not fully approved ICT definitions.",
 "Single month and single instrument; not enough evidence to establish a durable win rate.",
 "Round-trip transaction cost is supplied in XAUUSD price units; zero means costs are not modelled.",
 "No bid/ask spread, slippage, financing or session/news filter is applied.",
 "Results are research-only and do not authorize live trading."
 ]
},null,2));
