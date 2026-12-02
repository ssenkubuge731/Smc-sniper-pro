/** Aggregate independent monthly ICT replay reports per timeframe and cost. */
"use strict";
const fs=require("node:fs");
const paths=process.argv.slice(2);
if(!paths.length){console.error("MONTHLY_REPORTS_REQUIRED");process.exit(2);}
const reports=paths.map(p=>JSON.parse(fs.readFileSync(p,"utf8")));
const months=reports.map(r=>r.month);
if(months.some(m=>!m)||new Set(months).size!==months.length){console.error("INVALID_OR_DUPLICATE_MONTH_REPORT");process.exit(1);}
const tfs=["M1","M5","M15","M30","H1"],costs=[0,0.2,0.5];
const output={report:"ICT independent 2025 multi-timeframe outcome replay",months:months.slice().sort(),sourceCandles:reports.reduce((n,r)=>n+r.sourceCandles,0),aggregation:"Each month and timeframe replayed independently; no raw monthly concatenation.",timeframes:{}};
for(const tf of tfs){
 const monthly=reports.map(r=>({month:r.month,view:r.timeframes[tf]}));
 if(monthly.some(x=>!x.view))throw new Error("MISSING_TIMEFRAME_REPORT "+tf);
 output.timeframes[tf]={barMinutes:monthly[0].view.barMinutes,settings:monthly[0].view.settings,monthly:monthly.map(x=>({month:x.month,candles:x.view.outputCandles,diagnostics:x.view.diagnostics,sequences:x.view.sequenceCounts,outcomes:x.view.outcomes})),costs:costs.map(cost=>{
  const rows=monthly.map(x=>x.view.outcomes.find(o=>o.roundTripCostPrice===cost));
  if(rows.some(x=>!x))throw new Error("MISSING_COST_REPORT "+tf+" "+cost);
  const trades=rows.reduce((n,x)=>n+x.scoredTrades,0),wins=rows.reduce((n,x)=>n+x.wins,0),netR=rows.reduce((n,x)=>n+x.totalNetR,0);
  return {roundTripCostPrice:cost,scoredTrades:trades,wins,losses:trades-wins,winRatePct:trades?+(wins/trades*100).toFixed(2):null,totalNetR:+netR.toFixed(5),expectancyNetR:trades?+(netR/trades).toFixed(5):null,positiveExpectancyMonths:rows.filter(x=>x.expectancyNetR>0).length,monthly:rows.map((x,i)=>({month:monthly[i].month,scoredTrades:x.scoredTrades,winRatePct:x.winRatePct,expectancyNetR:x.expectancyNetR}))};
 })};
}
output.limitations=["Research-only; each timeframe runs independently with no cross-timeframe confluence.","M1 baseline windows are normalized to clock durations using ceil-to-whole-bar rounding; effective durations are included.","Monthly files are processed independently to prevent month-boundary sequences.","Costs are illustrative price units and are not broker-calibrated.","Mirrored public BID history is not authenticated as a broker-executable feed; no ASK-side spread/slippage model.","No live strategy configuration, app integration, merge, deployment or order execution."];
console.log(JSON.stringify(output,null,2));
