/** ICT baseline-versus-flagged sensitivity runner. Research-only; no data mutation. */
"use strict";
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {diagnoseMSS}=require("./ict-mss-diagnostic");
const {auditICTSequences}=require("./ict-sequence-audit");
const {replayICTSequenceOutcomes}=require("./ict-sequence-outcome-replay");
const {compareFlaggedSensitivity}=require("./ict-flagged-sensitivity");
const manifest=require("./data/ict-xauusd-2025-research-flags.json");
const file=process.argv[2];
if(!file||!fs.existsSync(file)){console.error("CSV_REQUIRED");process.exit(2);}
const parsed=importHistoricalCSV(fs.readFileSync(file,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
if(!parsed.ok){console.error(JSON.stringify({ok:false,reason:parsed.reason,errors:parsed.errors}));process.exit(1);}
const candles=parsed.candles;
const diagnostics=diagnoseMSS(candles,{swingLookback:3,liquidityTolerance:0.5});
const sequences=auditICTSequences(candles,diagnostics.events,{windows:{mss:15,displacement:5,fvg:5,entry:20},displacementBodyAtrMin:0.8,closeNearExtremePct:0.25});
if(!sequences.ok){console.error(JSON.stringify(sequences));process.exit(1);}
const costs=[0,0.2,0.5];
const comparisons=[];
for(const cost of costs){
 const replay=replayICTSequenceOutcomes(candles,sequences.rows,{targetR:2,maxHoldBars:120,roundTripCostPrice:cost});
 if(!replay.ok){console.error(JSON.stringify(replay));process.exit(1);}
 const comparison=compareFlaggedSensitivity(candles,sequences.rows,replay,manifest);
 if(!comparison.ok){console.error(JSON.stringify(comparison));process.exit(1);}
 comparisons.push({roundTripCostPrice:cost,...comparison});
}
console.log(JSON.stringify({
 report:"ICT XAUUSD flagged sensitivity replay; research-only",
 source:"Mirrored BID CSV supplied to runner; vendor provenance is not authenticated and feed is not confirmed as broker-executable",
 instrument:"XAUUSD",timeframe:"M1",candles:candles.length,
 dateRange:{start:new Date(candles[0].timestamp).toISOString(),end:new Date(candles[candles.length-1].timestamp).toISOString()},
 detectorSettings:sequences.settings,outcomeSettings:{targetR:2,maxHoldBars:120,entryRule:"next candle open after FVG retest",sameCandleSLTP:"conservative stop"},
 comparisons,
 limitations:[
  "Raw candles are never removed, rewritten, interpolated, or replaced.",
  "Sensitivity excludes complete trade paths that intersect any manifest flag; baseline remains unchanged.",
  "Flags outside the supplied CSV date range naturally have no effect; inspect flaggedMinutesPresentInInput before interpreting results.",
  "The detector itself can be influenced by flagged candles outside a completed trade's path; this path-based test does not fully recompute a counterfactual detector on cleaned data.",
  "Simplified exploratory ICT definitions and illustrative costs do not establish a profitable or broker-validated edge."
 ]
},null,2));
