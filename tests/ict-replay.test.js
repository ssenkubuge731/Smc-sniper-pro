"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateReplay, runICTReplay } = require("../ict-replay");

const config = {
 swingLookback: 1, liquidityTolerance: 0.01,
 displacementBodyRatio: 0.6, minimumDisplacementRange: 0.1,
 fvgInvalidationRule: "CLOSE_BEYOND_FAR_EDGE",
 setupInvalidationRule: "CLOSE_BEYOND_SWEEP_EXTREME",
 maximumSetupAgeBars: 10
};
const candles = Array.from({length:7}, (_,i)=>({
 timestamp: 1000+i*60000, open:10, high:11, low:9, close:10
}));

test("replay rejects incomplete or invalid inputs",()=>{
 assert.equal(validateReplay({}), "REPLAY_INPUT_INCOMPLETE");
 assert.equal(validateReplay({instrument:"X",mode:"intraday",timeframe:"M5",config,candles:[...candles.slice(0,5),{...candles[5],timestamp:1}]}),"REPLAY_NOT_CHRONOLOGICAL");
 assert.equal(runICTReplay({instrument:"X",mode:"intraday",timeframe:"M5",config,candles:[...candles.slice(0,4)]}).signal,"WAIT");
});

test("prefix replay reports one observation per available candle without future lookahead",()=>{
 const result=runICTReplay({instrument:"X",mode:"intraday",timeframe:"M5",config,candles});
 assert.equal(result.signal,"WAIT");
 assert.equal(result.replay.candleCount,7);
 assert.equal(result.replay.evaluatedPrefixes,3);
 assert.equal(result.replay.snapshots.length,3);
 assert.equal(result.replay.snapshots[0].candleIndex,4);
 assert.equal(result.replay.snapshots[2].timestamp,candles[6].timestamp);
 assert.ok(result.replay.statusCounts.NO_SEQUENCE >= 0);
 assert.equal(result.replay.finalSnapshot.signal,"WAIT");
});

test("replay snapshots are deterministic for identical candle inputs",()=>{
 const input={instrument:"X",mode:"intraday",timeframe:"M5",config,candles};
 assert.deepEqual(runICTReplay(input).replay.snapshots,runICTReplay(input).replay.snapshots);
});
