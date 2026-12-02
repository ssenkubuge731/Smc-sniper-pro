"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {compareFlaggedSensitivity}=require("../ict-flagged-sensitivity");
const minute=Date.parse("2025-01-02T00:00:00Z");
const candles=Array.from({length:8},(_,i)=>({timestamp:minute+i*60000,open:10,high:11,low:9,close:10}));
const sequences=[
 {sweepIndex:0,mssIndex:1,displacementIndex:2,fvgIndex:3,entryIndex:4,reason:"SEQUENCE_COMPLETE"},
 {sweepIndex:5,mssIndex:6,displacementIndex:7,entryIndex:null,reason:"DISPLACEMENT_NOT_FOUND_WITHIN_WINDOW"}
];
const replay={ok:true,trades:[
 {sweepIndex:0,entryIndex:4,barsHeld:2,direction:"BUY",outcome:"TARGET",netR:2,ambiguous:false},
 {sweepIndex:5,entryIndex:6,barsHeld:2,direction:"SELL",outcome:"STOP",netR:-1,ambiguous:false}
]};
const manifestAt=(index)=>({mirrorOnlyNoDirectTickMinutes:[new Date(minute+index*60000).toISOString().replace("Z","+00:00")],sourceDisagreementMinutes:[]});
test("flagged path is excluded only from sensitivity; baseline remains intact",()=>{
 const out=compareFlaggedSensitivity(candles,sequences,replay,manifestAt(4));
 assert.equal(out.ok,true);
 assert.equal(out.tradeImpact.affectedRecords,1);
 assert.equal(out.tradeImpact.retainedRecords,1);
 assert.equal(out.baseline.scoredTrades,2);
 assert.equal(out.flaggedExcluded.scoredTrades,1);
 assert.equal(out.flaggedExcluded.wins,0);
 assert.equal(replay.trades.length,2);
});
test("flags on incomplete sequence are counted in sequence impact",()=>{
 const out=compareFlaggedSensitivity(candles,sequences,replay,manifestAt(6));
 assert.equal(out.sequenceImpact.affectedSequences,1);
 assert.equal(out.sequenceImpact.completedAffectedSequences,0);
});
test("source disagreement and mirror-only flags are unioned without double count",()=>{
 const m={mirrorOnlyNoDirectTickMinutes:["2025-01-02T00:05:00+00:00"],sourceDisagreementMinutes:["2025-01-02T00:05:00Z"]};
 const out=compareFlaggedSensitivity(candles,sequences,replay,m);
 assert.equal(out.flagCounts.uniqueFlaggedMinutes,1);
});
test("invalid flag timestamps are rejected",()=>{
 const out=compareFlaggedSensitivity(candles,sequences,replay,{mirrorOnlyNoDirectTickMinutes:["bad"],sourceDisagreementMinutes:[]});
 assert.deepEqual(out,{ok:false,reason:"INVALID_FLAG_TIMESTAMP"});
});
