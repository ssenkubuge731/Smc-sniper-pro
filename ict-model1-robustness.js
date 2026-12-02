"use strict";

function summarizeTrades(trades, costPrice) {
  const wins=trades.filter(t=>t.netR>0).length;
  const losses=trades.filter(t=>t.netR<0).length;
  const breakeven=trades.length-wins-losses;
  const netR=trades.reduce((s,t)=>s+t.netR,0);
  const byOutcome={TARGET:0,STOP:0,TIMEOUT:0,CENSORED:0};
  const byDirection={BUY:{count:0,wins:0,netR:0},SELL:{count:0,wins:0,netR:0}};
  for(const t of trades){
    byOutcome[t.outcome]=(byOutcome[t.outcome]||0)+1;
    const d=byDirection[t.direction];
    if(d){d.count++;if(t.netR>0)d.wins++;d.netR+=t.netR;}
  }
  const intervals=trades.map(t=>({start:t.entryIndex,end:t.entryIndex+t.barsHeld-1}));
  let maxConcurrent=0,overlappingTrades=0;
  for(let i=0;i<intervals.length;i++){
    let concurrent=0;
    for(let j=0;j<intervals.length;j++){
      if(intervals[j].start<=intervals[i].end&&intervals[j].end>=intervals[i].start)concurrent++;
    }
    maxConcurrent=Math.max(maxConcurrent,concurrent);
    if(concurrent>1)overlappingTrades++;
  }
  return {costPrice,tradeCount:trades.length,wins,losses,breakeven,
    winRatePct:trades.length?+(wins/trades.length*100).toFixed(2):null,
    totalNetR:+netR.toFixed(5),
    expectancyNetR:trades.length?+(netR/trades.length).toFixed(5):null,
    byOutcome,byDirection,maxConcurrentTrades:maxConcurrent,tradesInAnyOverlap:overlappingTrades};
}
function filterSinglePosition(trades){
  const ordered=[...trades].sort((a,b)=>a.entryIndex-b.entryIndex||
    (a.sweepIndex??0)-(b.sweepIndex??0));
  const accepted=[];let lastExit=-Infinity,skipped=0;
  for(const t of ordered){
    const exitIndex=t.entryIndex+t.barsHeld-1;
    if(t.entryIndex>lastExit){accepted.push(t);lastExit=exitIndex;}
    else skipped++;
  }
  return {accepted,skipped};
}
function combineRows(rows,costPrice){
  const sum=key=>rows.reduce((s,r)=>s+(r[key]||0),0);
  const tradeCount=sum("tradeCount"),wins=sum("wins"),losses=sum("losses"),breakeven=sum("breakeven");
  const totalNetR=rows.reduce((s,r)=>s+r.totalNetR,0);
  const byOutcome={TARGET:0,STOP:0,TIMEOUT:0,CENSORED:0};
  const byDirection={BUY:{count:0,wins:0,netR:0},SELL:{count:0,wins:0,netR:0}};
  for(const r of rows){
    for(const k of Object.keys(byOutcome))byOutcome[k]+=r.byOutcome[k]||0;
    for(const d of ["BUY","SELL"]){
      byDirection[d].count+=r.byDirection[d].count;
      byDirection[d].wins+=r.byDirection[d].wins;
      byDirection[d].netR+=r.byDirection[d].netR;
    }
  }
  return {costPrice,tradeCount,wins,losses,breakeven,
    winRatePct:tradeCount?+(wins/tradeCount*100).toFixed(2):null,
    totalNetR:+totalNetR.toFixed(5),
    expectancyNetR:tradeCount?+(totalNetR/tradeCount).toFixed(5):null,
    rejectedCount:sum("rejectedCount"),byOutcome,byDirection,
    maxConcurrentTrades:Math.max(0,...rows.map(r=>r.maxConcurrentTrades)),
    tradesInAnyOverlap:sum("tradesInAnyOverlap")};
}
function aggregateMonthly(months,costPrice){
  const rows=months.map(m=>m.scenarios[String(costPrice)]);
  const result=combineRows(rows,costPrice);
  const empty={
    tradeCount:0,wins:0,losses:0,breakeven:0,totalNetR:0,rejectedCount:0,
    byOutcome:{TARGET:0,STOP:0,TIMEOUT:0,CENSORED:0},
    byDirection:{BUY:{count:0,wins:0,netR:0},SELL:{count:0,wins:0,netR:0}},
    maxConcurrentTrades:0,tradesInAnyOverlap:0
  };
  result.onePosition=combineRows(rows.map(r=>r.onePosition||empty),costPrice);
  result.onePositionSkippedTrades=rows.reduce((s,r)=>s+(r.onePositionSkippedTrades||0),0);
  return result;
}
module.exports={summarizeTrades,filterSinglePosition,aggregateMonthly};
