"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {summarizeTrades,filterSinglePosition,aggregateMonthly}=require("../ict-model1-robustness");
const sample=[
 {netR:2,outcome:"TARGET",direction:"BUY",entryIndex:10,barsHeld:3},
 {netR:-1,outcome:"STOP",direction:"SELL",entryIndex:12,barsHeld:2},
 {netR:0,outcome:"TIMEOUT",direction:"BUY",entryIndex:20,barsHeld:1},
 {netR:0.5,outcome:"TIMEOUT",direction:"SELL",entryIndex:30,barsHeld:4}
];
test("robustness summary separates wins, losses and breakeven",()=>{
 const r=summarizeTrades(sample,0.1);
 assert.equal(r.tradeCount,4);assert.equal(r.wins,2);assert.equal(r.losses,1);
 assert.equal(r.breakeven,1);assert.equal(r.winRatePct,50);
 assert.equal(r.totalNetR,1.5);assert.equal(r.expectancyNetR,0.375);
});
test("robustness summary exposes outcome and direction breakdowns",()=>{
 const r=summarizeTrades(sample,0);
 assert.equal(r.byOutcome.TARGET,1);assert.equal(r.byOutcome.STOP,1);
 assert.equal(r.byOutcome.TIMEOUT,2);assert.equal(r.byDirection.BUY.count,2);
 assert.equal(r.byDirection.SELL.count,2);
});
test("robustness summary detects concurrent trade exposure",()=>{
 const r=summarizeTrades(sample,0);
 assert.equal(r.maxConcurrentTrades,2);assert.equal(r.tradesInAnyOverlap,2);
});
test("empty samples return null rate and expectancy without crashing",()=>{
 const r=summarizeTrades([],0.2);
 assert.equal(r.tradeCount,0);assert.equal(r.winRatePct,null);
 assert.equal(r.expectancyNetR,null);assert.equal(r.totalNetR,0);
});

test("aggregate monthly results use trade-weighted totals, not averaged percentages",()=>{
 const months=[
  {scenarios:{"0":{tradeCount:2,wins:1,losses:1,breakeven:0,totalNetR:1,rejectedCount:3,
   byOutcome:{TARGET:1,STOP:1,TIMEOUT:0,CENSORED:0},
   byDirection:{BUY:{count:2,wins:1,netR:1},SELL:{count:0,wins:0,netR:0}},
   maxConcurrentTrades:2,tradesInAnyOverlap:1}}},
  {scenarios:{"0":{tradeCount:8,wins:4,losses:4,breakeven:0,totalNetR:2,rejectedCount:5,
   byOutcome:{TARGET:2,STOP:4,TIMEOUT:2,CENSORED:0},
   byDirection:{BUY:{count:3,wins:1,netR:0.5},SELL:{count:5,wins:3,netR:1.5}},
   maxConcurrentTrades:3,tradesInAnyOverlap:2}}}
 ];
 const r=aggregateMonthly(months,0);
 assert.equal(r.tradeCount,10);assert.equal(r.wins,5);assert.equal(r.winRatePct,50);
 assert.equal(r.totalNetR,3);assert.equal(r.expectancyNetR,0.3);
 assert.equal(r.rejectedCount,8);assert.equal(r.maxConcurrentTrades,3);
 assert.equal(r.tradesInAnyOverlap,3);
});

test("single-position filter skips entries while an earlier trade remains open",()=>{
 const r=filterSinglePosition(sample);
 assert.equal(r.accepted.length,3);assert.equal(r.skipped,1);
 assert.deepEqual(r.accepted.map(t=>t.entryIndex),[10,20,30]);
});
