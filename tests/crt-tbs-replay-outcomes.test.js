"use strict";
const assert=require("node:assert/strict");
const {resolveCrtTbsTrade}=require("../crt-tbs-replay-outcomes");
const signal={
 signal:"BUY",entry:100,stopLoss:90,rr:1,
 targets:{tp1:105,tp2:110}
};
const bar=(timestamp,high,low,close=100)=>({timestamp,open:100,high,low,close});
const opts={mode:"SCALPING",triggerTimestamp:0,endTimestamp:10*60000,timeframeMs:60000};

// TP1 and TP2 reached in sequence: half position at each target.
const fullTarget=resolveCrtTbsTrade(signal,[bar(60000,111,101)],opts);
assert.equal(fullTarget.status,"TP1_AND_TP2");
assert.equal(fullTarget.resultR,0.75);
assert.equal(fullTarget.partialRealizedR,0.25);

// A stop and target in the same candle is conservatively stop-first.
const ambiguous=resolveCrtTbsTrade(signal,[bar(60000,106,89)],opts);
assert.equal(ambiguous.status,"STOP_LOSS");
assert.equal(ambiguous.resultR,-1);

// Once TP1 is booked, runner stop moves to breakeven.
const breakeven=resolveCrtTbsTrade(signal,[bar(60000,106,101),bar(120000,104,99)],opts);
assert.equal(breakeven.status,"BREAKEVEN_AFTER_TP1");
assert.equal(breakeven.resultR,0.25);

// A trade unresolved at the replay boundary remains open, not fabricated as a loss.
const open=resolveCrtTbsTrade(signal,[bar(60000,104,99)],{
 ...opts,endTimestamp:180000
});
assert.equal(open.status,"OPEN_AT_PERIOD_END");
assert.equal(open.resultR,null);

// SELL path mirrors BUY path.
const sell=resolveCrtTbsTrade({...signal,signal:"SELL",entry:100,stopLoss:110,
 targets:{tp1:95,tp2:90}},[bar(60000,99,89)],opts);
assert.equal(sell.status,"TP1_AND_TP2");
assert.equal(sell.resultR,0.75);

console.log("CRT TBS replay outcome tests passed");
