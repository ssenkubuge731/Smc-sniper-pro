"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {replayICTModel1}=require("../ict-model1-replay");
const candles=[
 {open:100,high:102,low:98,close:99},       // sweep
 {open:100,high:101,low:99,close:100},      // MSS
 {open:100,high:104,low:100,close:103.8},   // displacement
 {open:103,high:105,low:102,close:104},     // FVG formation proxy
 {open:103,high:104,low:101,close:102},     // FVG retest
 {open:102,high:103,low:101.5,close:102.5}, // no confirmation yet
 {open:102.5,high:104,low:102,close:103.8}, // bullish close > prior high
 {open:104,high:117,low:103.5,close:116.5}  // entry / target
];
const sequence={reason:"SEQUENCE_COMPLETE",direction:"BUY",sweepIndex:0,mssIndex:1,
 displacementIndex:2,fvgIndex:3,entryIndex:4,fvg:{low:101,high:102.5,direction:"BUY"}};
test("Model 1 waits for zone retest and later directional confirmation then enters next open",()=>{
 const r=replayICTModel1(candles,[sequence],{targetR:2,maxHoldBars:5});
 assert.equal(r.ok,true);assert.equal(r.recordCount,1);
 const t=r.trades[0];assert.equal(t.confirmationIndex,6);assert.equal(t.entryIndex,7);
 assert.equal(t.entry,104);assert.equal(t.outcome,"TARGET");
});
test("Model 1 rejects touch without confirmation",()=>{
 const c=candles.slice(0,7);c[6]={open:102,high:103,low:101,close:102.5};
 const r=replayICTModel1(c,[sequence]);assert.equal(r.recordCount,0);
 assert.equal(r.rejected[0].reason,"DIRECTIONAL_CLOSE_CONFIRMATION_NOT_FOUND");
});
test("Model 1 cancels setup if FVG invalidates before confirmation",()=>{
 const c=[...candles];c[5]={open:102,high:103,low:99,close:100};
 const r=replayICTModel1(c,[sequence]);assert.equal(r.recordCount,0);
 assert.equal(r.rejected[0].reason,"SETUP_INVALIDATED_BEFORE_CONFIRMATION");
});
test("Model 1 rejects out-of-order or malformed model sequence",()=>{
 const r=replayICTModel1(candles,[{...sequence,mssIndex:4}]);
 assert.equal(r.recordCount,0);assert.equal(r.rejected[0].reason,"MODEL1_SEQUENCE_INVALID");
});
test("Model 1 deducts round-trip costs and resolves same-bar ambiguity as stop",()=>{
 const c=[...candles.slice(0,7),{open:104,high:114,low:97,close:105}];
 const r=replayICTModel1(c,[sequence],{targetR:2,roundTripCostPrice:0.2});
 assert.equal(r.trades[0].ambiguous,true);assert.equal(r.trades[0].outcome,"STOP");
 assert.ok(r.trades[0].netR<r.trades[0].grossR);
});
