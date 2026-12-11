"use strict";
const assert=require("node:assert/strict");
const {resolveCrtTbsTrade}=require("../crt-tbs-replay-outcomes");
const {evaluateCRTTbsModel1}=require("../crt-tbs-model1");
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

// Same candle touches TP1 and the newly activated breakeven stop: book
// the TP1 half, then conservatively close the runner at entry (BUY).
const sameCandleBuyBE=resolveCrtTbsTrade(signal,[bar(60000,106,99)],opts);
assert.equal(sameCandleBuyBE.status,"BREAKEVEN_AFTER_TP1");
assert.equal(sameCandleBuyBE.resultR,0.25);
assert.equal(sameCandleBuyBE.exitPrice,100);
assert.equal(sameCandleBuyBE.outcomeRule,"TP1_PARTIAL_THEN_SAME_CANDLE_BREAKEVEN_STOP_FIRST");

// Even if TP2 is also inside that candle, unknown OHLC ordering means
// breakeven wins for the runner rather than assuming the more favorable TP2.
const sameCandleBuyBEAndTP2=resolveCrtTbsTrade(signal,[bar(60000,111,99)],opts);
assert.equal(sameCandleBuyBEAndTP2.status,"BREAKEVEN_AFTER_TP1");
assert.equal(sameCandleBuyBEAndTP2.resultR,0.25);

// Mirror both ambiguous cases for SELL (entry touched by the candle high).
const sellSignal={...signal,signal:"SELL",entry:100,stopLoss:110,
 targets:{tp1:95,tp2:90}};
const sameCandleSellBE=resolveCrtTbsTrade(sellSignal,[bar(60000,101,94)],opts);
assert.equal(sameCandleSellBE.status,"BREAKEVEN_AFTER_TP1");
assert.equal(sameCandleSellBE.resultR,0.25);
assert.equal(sameCandleSellBE.exitPrice,100);
const sameCandleSellBEAndTP2=resolveCrtTbsTrade(sellSignal,[bar(60000,101,89)],opts);
assert.equal(sameCandleSellBEAndTP2.status,"BREAKEVEN_AFTER_TP1");
assert.equal(sameCandleSellBEAndTP2.resultR,0.25);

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


// End-to-end signal-to-ledger path: the real Model #1 evaluator approves the
// fully evidenced candidate, then the replay resolver records its outcome.
const baseTime=Date.parse("2026-12-08T08:00:00Z");
const minute=(n)=>baseTime+n*60000;
const candle=(n,open,high,low,close)=>({timestamp:minute(n),open,high,low,close,completed:true});
const evaluated=evaluateCRTTbsModel1({
  reference:candle(0,91,110,90,108),
  sweep:{...candle(1,92,104,88,96),closeTimestamp:minute(2)},
  tbs:candle(2,95,103,87,98),
  model1:candle(3,94,98,93,97),
  triggerCandle:candle(4,97,100,96,99),
  direction:"BUY",higherTimeframeDirection:"BUY",
  mode:"INTRADAY",htfTimeframe:"H4",ltfTimeframe:"M15",
  sweepCloseTimestamp:minute(2),referenceCandleSelected:true,
  pullbackConfirmed:true,pointOfInterestConfirmed:true,mssConfirmed:true,
  keyLevelType:"FVG",ltfCandles:[
    candle(2,95,103,87,98),candle(3,94,98,93,97),candle(4,97,100,96,99)
  ],options:{minimumRR:0.5,stopBufferAtrMultiplier:0}
});
assert.equal(evaluated.signal,"BUY",evaluated.reason);
const integrated=resolveCrtTbsTrade(evaluated,[candle(5,101,111,101,105)],{
  mode:"INTRADAY",triggerTimestamp:minute(4),endTimestamp:minute(20),timeframeMs:60000
});
assert.equal(integrated.status,"TP1_AND_TP2");
assert.equal(integrated.resultR,0.5);

console.log("CRT TBS replay outcome tests passed");
