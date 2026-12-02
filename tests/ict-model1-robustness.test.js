"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {summarizeTrades}=require("../ict-model1-robustness");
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
