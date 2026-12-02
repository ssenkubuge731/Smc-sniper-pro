/** Aggregate independent monthly ICT sensitivity reports without joining raw candles. */
"use strict";
const fs=require("node:fs");
const paths=process.argv.slice(2);
if(!paths.length){console.error("MONTHLY_REPORTS_REQUIRED");process.exit(2);}
const reports=paths.map(path=>JSON.parse(fs.readFileSync(path,"utf8")));
const months=reports.map(r=>r.dateRange?.start?.slice(0,7));
if(months.some(m=>!m)||new Set(months).size!==months.length){console.error("INVALID_OR_DUPLICATE_MONTH_REPORT");process.exit(1);}
const costs=[0,0.2,0.5];
const aggregate=(key,cost)=>{
 const rows=reports.map(r=>({month:r.dateRange.start.slice(0,7),summary:r.comparisons.find(c=>c.roundTripCostPrice===cost)?.[key]}));
 if(rows.some(x=>!x.summary)){throw new Error("MISSING_MONTHLY_COMPARISON");}
 const scored=rows.reduce((n,x)=>n+x.summary.scoredTrades,0);
 const wins=rows.reduce((n,x)=>n+x.summary.wins,0);
 const total=rows.reduce((n,x)=>n+x.summary.totalNetR,0);
 return {
  scoredTrades:scored,wins,losses:scored-wins,
  winRatePct:scored?+(wins/scored*100).toFixed(2):null,
  totalNetR:+total.toFixed(5),
  expectancyNetR:scored?+(total/scored).toFixed(5):null,
  positiveExpectancyMonths:rows.filter(x=>x.summary.expectancyNetR>0).length,
  months:rows.map(x=>({month:x.month,scoredTrades:x.summary.scoredTrades,winRatePct:x.summary.winRatePct,totalNetR:x.summary.totalNetR,expectancyNetR:x.summary.expectancyNetR}))
 };
};
const result={
 report:"ICT 2025 full-year monthly flagged sensitivity aggregate",
 source:"Independent monthly replay reports; no raw months concatenated across calendar boundaries",
 months:months.sort(),
 totalCandles:reports.reduce((n,r)=>n+r.candles,0),
 totalUniqueFlagsPresent:reports.reduce((n,r)=>n+r.comparisons[0].flagCounts.flaggedMinutesPresentInInput,0),
 sequenceImpact:{sequences:reports.reduce((n,r)=>n+r.comparisons[0].sequenceImpact.totalSequences,0),affected:reports.reduce((n,r)=>n+r.comparisons[0].sequenceImpact.affectedSequences,0),completedAffected:reports.reduce((n,r)=>n+r.comparisons[0].sequenceImpact.completedAffectedSequences,0)},
 tradeImpact:{baselineRecords:reports.reduce((n,r)=>n+r.comparisons[0].tradeImpact.baselineRecords,0),affectedRecords:reports.reduce((n,r)=>n+r.comparisons[0].tradeImpact.affectedRecords,0),retainedRecords:reports.reduce((n,r)=>n+r.comparisons[0].tradeImpact.retainedRecords,0)},
 costs:costs.map(cost=>({roundTripCostPrice:cost,baseline:aggregate("baseline",cost),flaggedExcluded:aggregate("flaggedExcluded",cost)})),
 limitations:[
  "Monthly reports are replayed independently; no signals or look-ahead windows cross month boundaries.",
  "Sensitivity excludes a setup only when its sweep-to-exit path intersects a manifest flag; it does not fully recompute detector context counterfactually.",
  "Illustrative price-unit costs are not calibrated to a target broker.",
  "Mirrored public data provenance and broker-feed authority remain unauthenticated."
 ]
};
console.log(JSON.stringify(result,null,2));
