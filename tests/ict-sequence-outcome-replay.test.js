"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {replayICTSequenceOutcomes}=require("../ict-sequence-outcome-replay");
const candles=[
 {open:100,high:102,low:99,close:101},
 {open:101,high:103,low:100,close:102},
 {open:102,high:105,low:101,close:104},
 {open:100,high:101,low:98,close:99},
 {open:99,high:106,low:97,close:100}
];
const seq=[{reason:"SEQUENCE_COMPLETE",sweepIndex:0,entryIndex:0,direction:"BUY"}];
test("next-open entry, sweep-extreme stop and fixed-R target",()=>{
 const r=replayICTSequenceOutcomes(candles,seq,{targetR:2,maxHoldBars:5});
 assert.equal(r.trades.length,1);const t=r.trades[0];
 assert.equal(t.entry,101);assert.equal(t.stop,99);assert.equal(t.target,105);assert.equal(t.outcome,"TARGET");assert.equal(t.grossR,2);
});
test("same-bar SL and TP is conservatively recorded as stop",()=>{
 const r=replayICTSequenceOutcomes(candles,seq,{targetR:2,maxHoldBars:5});
 // Candle 2 hits TP only; force an ambiguous bar for the next test sequence.
 const amb=replayICTSequenceOutcomes([{...candles[0]},{...candles[1]},{open:102,high:106,low:98,close:103}],seq,{targetR:2});
 assert.equal(amb.trades[0].ambiguous,true);assert.equal(amb.trades[0].outcome,"STOP");
});
test("round-trip cost reduces net R",()=>{
 const r=replayICTSequenceOutcomes(candles,seq,{targetR:2,roundTripCostPrice:0.2});
 assert.equal(r.trades[0].netR,1.9);
});
test("reject nonpositive risk and invalid settings",()=>{
 const bad=[{open:100,high:101,low:99,close:100},{open:98,high:100,low:97,close:98}];
 assert.equal(replayICTSequenceOutcomes(bad,seq).rejected[0].reason,"NON_POSITIVE_RISK");
 assert.equal(replayICTSequenceOutcomes(candles,seq,{targetR:0}).ok,false);
});
test("ignore incomplete rows and reject missing next candle",()=>{
 assert.equal(replayICTSequenceOutcomes(candles,[{reason:"INCOMPLETE",entryIndex:1,sweepIndex:0,direction:"BUY"}]).tradeCount,0);
 assert.equal(replayICTSequenceOutcomes(candles,[{reason:"SEQUENCE_COMPLETE",entryIndex:4,sweepIndex:0,direction:"BUY"}]).rejectedCount,1);
});
