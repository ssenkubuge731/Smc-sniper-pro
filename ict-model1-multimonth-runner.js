/**
 * Fixed-rule 12-month ICT Model 1 robustness replay.
 * Uses separate monthly CSVs to avoid artificial month-boundary candles.
 * Costs are stress-test assumptions in XAUUSD price units, not broker quotes.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {diagnoseMSS}=require("./ict-mss-diagnostic");
const {auditICTSequences}=require("./ict-sequence-audit");
const {replayICTModel1}=require("./ict-model1-replay");
const {summarizeTrades}=require("./ict-model1-robustness");

const files=process.argv.slice(2).filter(x=>!x.startsWith("--"));
const costsArg=process.argv.find(x=>x.startsWith("--costs="));
const costs=(costsArg?costsArg.slice(8):"0,0.1,0.2,0.3").split(",").map(Number);
if(files.length!==12){console.error("EXPECTED_EXACTLY_12_MONTHLY_CSV_FILES");process.exit(2);}
if(costs.length===0||costs.some(x=>!Number.isFinite(x)||x<0)||new Set(costs).size!==costs.length){
 console.error("INVALID_COST_SCENARIOS");process.exit(2);
}
const months=[];
for(const file of files){
 if(!fs.existsSync(file)||!fs.statSync(file).size){console.error("MISSING_OR_EMPTY_FILE "+file);process.exit(2);}
 const name=path.basename(file);
 const match=name.match(/(2025_\d{2})/);
 if(!match){console.error("MONTH_FILENAME_MUST_INCLUDE_2025_MM "+name);process.exit(2);}
 const month=match[1];
 const raw=fs.readFileSync(file);
 const imported=importHistoricalCSV(raw.toString("utf8"),{instrument:"XAUUSD",timeframe:"M1"});
 if(!imported.ok){console.error(JSON.stringify({month,ok:false,reason:imported.reason,errors:imported.errors?.slice(0,10)}));process.exit(1);}
 const candles=imported.candles;
 const diagnostic=diagnoseMSS(candles,{swingLookback:3,liquidityTolerance:0.5});
 if(!diagnostic.ok){console.error(JSON.stringify({month,reason:"MSS_DIAGNOSTIC_FAILED",detail:diagnostic}));process.exit(1);}
 const audit=auditICTSequences(candles,diagnostic.events,{
  windows:{mss:15,displacement:5,fvg:5,entry:20},
  displacementBodyAtrMin:0.8,closeNearExtremePct:0.25
 });
 if(!audit.ok){console.error(JSON.stringify({month,reason:"SEQUENCE_AUDIT_FAILED",detail:audit}));process.exit(1);}
 const sequences=audit.rows.filter(x=>x.reason==="SEQUENCE_COMPLETE");
 const scenarios={};
 for(const cost of costs){
  const replay=replayICTModel1(candles,sequences,{
   targetR:2,maxHoldBars:120,confirmationWindowBars:5,
   stopBufferPrice:0,roundTripCostPrice:cost
  });
  if(!replay.ok){console.error(JSON.stringify({month,cost,reason:"REPLAY_FAILED",detail:replay}));process.exit(1);}
  scenarios[String(cost)]={...summarizeTrades(replay.trades,cost),rejectedCount:replay.rejectedCount};
 }
 months.push({
  month,candles:candles.length,firstTimestamp:candles[0].timestamp,lastTimestamp:candles.at(-1).timestamp,
  sha256:crypto.createHash("sha256").update(raw).digest("hex"),bytes:raw.length,
  detector:{sweeps:audit.counts.sweeps,mss:audit.counts.mss,displacement:audit.counts.displacement,
   fvg:audit.counts.fvg,entryRevisit:audit.counts.entryRevisit,completeSequences:sequences.length},
  scenarios
 });
}
months.sort((a,b)=>a.month.localeCompare(b.month));
const aggregate={};
for(const cost of costs){
 const trades=months.flatMap(m=>{
  // Re-run aggregation from compact monthly summaries is not statistically valid;
  // the full trade rows are accumulated below in the private array.
  return [];
 });
 aggregate[String(cost)]={
  monthly:months.map(m=>({month:m.month,...m.scenarios[String(cost)]})),
  note:"Monthly metrics are reported separately; aggregate is intentionally not fabricated from summary-only data."
 };
}
const output={
 ok:true,model:"ICT_MODEL_1_SWEEP_MSS_FVG",period:"2025-01 through 2025-12",
 instrument:"XAUUSD",timeframe:"M1",fixedRules:true,
 detectorSettings:{swingLookback:3,liquidityTolerance:0.5,
  windows:{mss:15,displacement:5,fvg:5,entry:20},displacementBodyAtrMin:0.8,closeNearExtremePct:0.25},
 replaySettings:{targetR:2,maxHoldBars:120,confirmationWindowBars:5,stopBufferPrice:0,
  confirmation:"BUY bullish close above prior candle high; SELL bearish close below prior candle low",
  entry:"next candle open after confirmation close",sameBarAmbiguity:"STOP"},
 costScenariosPriceUnits:costs,
 months,
 aggregates:aggregate,
 limitations:[
  "Mirrored BID-only CSV source; provenance and feed equivalence are not authenticated.",
  "Cost scenarios are illustrative fixed XAUUSD price-unit deductions, not measured broker spread or slippage.",
  "No ask-side execution, variable spread, slippage, commission, financing, session or news filters.",
  "Exploratory sequence detector thresholds remain unvalidated against a fully operationalized ICT rulebook.",
  "Trade overlap is reported; this replay does not impose a portfolio concurrency or risk cap.",
  "Historical simulation is not proof of future profitability and does not authorize live trading."
 ]
};
console.log(JSON.stringify(output,null,2));
