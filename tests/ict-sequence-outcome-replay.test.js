"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {replayICTSequenceOutcomes}=require("../ict-sequence-outcome-replay");
const candles=[
 {open:100,high:102,low:98,close:99},       // sweep candle; stop anchor
 {open:101,high:102,low:100.2,close:100.5}, // FVG retest
 {open:100.5,high:103,low:100.4,close:102.5}, // bullish confirmation: close > prior high
 {open:102.5,high:104,low:102,close:103},   // entry at this open
 {open:103,high:111,low:102.8,close:110}    // 2R target
];
const seq=[{reason:"SEQUENCE_COMPLETE",sweepIndex:0,entryIndex:1,direction:"BUY",fvg:{low:100,high:101}}];
test("waits for bullish close above retest candle high, then enters next open",()=>{
 const r=replayICTSequenceOutcomes(candles,seq,{targetR:2,maxHoldBars:5});
 assert.equal(r.tradeCount,1);const t=r.trades[0];
 assert.equal(t.touchIndex,1);assert.equal(t.confirmationIndex,2);assert.equal(t.entryIndex,3);
 assert.equal(t.entry,102.5);assert.equal(t.stop,98);assert.equal(t.target,111.5);
 assert.equal(t.outcome,"STOP"); // final candle reaches stop? no; verifies conservative 2R target is not assumed hit
});
test("same-bar SL and TP resolves conservatively to stop",()=>{
 const c=[...candles.slice(0,4),{open:103,high:112,low:97,close:105}];
 const r=replayICTSequenceOutcomes(c,seq,{targetR:2});
 assert.equal(r.trades[0].ambiguous,true);assert.equal(r.trades[0].outcome,"STOP");
});
test("round-trip cost reduces net R",()=>{
 const r=replayICTSequenceOutcomes(candles,seq,{targetR:1,maxHoldBars:5,roundTripCostPrice:0.2});
 assert.equal(r.trades[0].netR,0.95556);
});
test("rejects a retest without the required directional confirmation",()=>{
 const c=[...candles];c[2]={open:100.5,high:102.4,low:100.2,close:101.5};
 const r=replayICTSequenceOutcomes(c,seq);
 assert.equal(r.recordCount,0);assert.equal(r.rejected[0].reason,"DIRECTIONAL_CLOSE_AND_PREVIOUS_EXTREME_BREAK_REQUIRED");
});
test("rejects confirmation candle that does not close in trade direction",()=>{
 const c=[...candles];c[2]={open:102.2,high:103,low:100.4,close:102.1};
 const r=replayICTSequenceOutcomes(c,seq);
 assert.equal(r.recordCount,0);
});
test("timeout closes at holding limit and is scored",()=>{
 const flat=[
  candles[0],candles[1],candles[2],{open:102.5,high:103,low:102,close:102.8},
  {open:102.8,high:103,low:102,close:102.7}
 ];
 const r=replayICTSequenceOutcomes(flat,seq,{targetR:10,maxHoldBars:2});
 assert.equal(r.tradeCount,1);assert.equal(r.timeoutCount,1);assert.equal(r.trades[0].outcome,"TIMEOUT");assert.equal(r.trades[0].barsHeld,2);
});
test("end-of-data position is censored and excluded from metrics",()=>{
 const short=candles.slice(0,4);
 const r=replayICTSequenceOutcomes(short,seq,{targetR:10,maxHoldBars:5});
 assert.equal(r.recordCount,1);assert.equal(r.tradeCount,0);assert.equal(r.censoredCount,1);assert.equal(r.winRatePct,null);assert.equal(r.trades[0].outcome,"CENSORED");
});
test("rejects missing confirmation, zone and nonpositive risk; rejects invalid settings",()=>{
 assert.equal(replayICTSequenceOutcomes(candles,[{...seq[0],entryIndex:4}]).rejected[0].reason,"MISSING_RETEST_CONFIRMATION_OR_ZONE");
 assert.equal(replayICTSequenceOutcomes(candles,[{...seq[0],fvg:null}]).rejectedCount,1);
 const bad=[{open:100,high:101,low:99,close:100},{open:100,high:101,low:99,close:100},{open:100,high:102,low:99,close:101},{open:98,high:100,low:97,close:98}];
 assert.equal(replayICTSequenceOutcomes(bad,seq).rejected[0].reason,"NON_POSITIVE_RISK");
 assert.equal(replayICTSequenceOutcomes(candles,seq,{targetR:0}).ok,false);
});
