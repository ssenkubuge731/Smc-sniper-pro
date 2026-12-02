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
  return {
    costPrice,tradeCount:trades.length,wins,losses,breakeven,
    winRatePct:trades.length?+(wins/trades.length*100).toFixed(2):null,
    totalNetR:+netR.toFixed(5),
    expectancyNetR:trades.length?+(netR/trades.length).toFixed(5):null,
    byOutcome,byDirection,maxConcurrentTrades:maxConcurrent,
    tradesInAnyOverlap:overlappingTrades
  };
}
function aggregateMonthly(months,costPrice){
  const trades=months.flatMap(m=>m.scenarios[String(costPrice)].trades);
  return summarizeTrades(trades,costPrice);
}
module.exports={summarizeTrades,aggregateMonthly};
