"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateReplay, runICTReplay, DEFAULT_WINDOW_CANDLES, DEFAULT_EVALUATION_INTERVAL } = require("../ict-replay");

const config = {
 swingLookback: 1, liquidityTolerance: 0.01,
 displacementBodyRatio: 0.6, minimumDisplacementRange: 0.1,
 fvgInvalidationRule: "CLOSE_BEYOND_FAR_EDGE",
 setupInvalidationRule: "CLOSE_BEYOND_SWEEP_EXTREME",
 maximumSetupAgeBars: 10
};
const candles = Array.from({length:17}, (_,i)=>({
 timestamp: 1000+i*60000, open:10, high:11, low:9, close:10
}));

test("replay rejects incomplete, invalid chronological inputs and options",()=>{
 assert.equal(validateReplay({}), "REPLAY_INPUT_INCOMPLETE");
 assert.equal(validateReplay({instrument:"X",mode:"intraday",timeframe:"M5",config,candles:[...candles.slice(0,5),{...candles[5],timestamp:1]} }),"REPLAY_NOT_CHRONOLOGICAL");
 assert.equal(runICTReplay({instrument:"X",mode:"intraday",timeframe:"M5",config,candles:candles.slice(0,4)}).signal,"WAIT");
 assert.equal(runICTReplay({instrument:"X",mode:"intraday",timeframe:"M5",config,candles,windowCandles:4}).reason,"INVALID_REPLAY_OPTIONS");
 assert.equal(runICTReplay({instrument:"X",mode:"intraday",timeframe:"M5",config,candles,evaluationInterval:0}).reason,"INVALID_REPLAY_OPTIONS");
});

test("bounded replay samples evaluations and always includes the final candle",()=>{
 const result=runICTReplay({instrument:"X",mode:"intraday",timeframe:"M5",config,candles,windowCandles:8,evaluationInterval:5});
 assert.equal(result.signal,"WAIT");
 assert.equal(result.replay.candleCount,17);
 assert.equal(result.replay.evaluatedPrefixes,4); // 5,10,15 and final 17
 assert.deepEqual(result.replay.snapshots.map(s=>s.candleIndex),[4,9,14,16]);
 assert.equal(result.replay.finalSnapshot.timestamp,candles[16].timestamp);
 assert.equal(result.replay.finalSnapshot.signal,"WAIT");
 assert.equal(result.replay.windowCandles,8);
 assert.equal(result.replay.boundedWindow,true);
 assert.equal(result.replay.finalSnapshot.windowStartIndex,9);
 assert.equal(result.replay.finalSnapshot.windowCandleCount,8);
});

test("replay does not pass future candles to each sampled analysis",()=>{
 const short=runICTReplay({instrument:"X",mode:"intraday",timeframe:"M5",config,candles:candles.slice(0,10),evaluationInterval:5});
 const long=runICTReplay({instrument:"X",mode:"intraday",timeframe:"M5",config,candles,evaluationInterval:5});
 assert.deepEqual(short.replay.snapshots.map(s=>s.candleIndex),[4,9]);
 assert.deepEqual(short.replay.snapshots, long.replay.snapshots.slice(0,2));
});

test("window-local event indices are translated to original candle indices",()=>{
 // This verifies translation directly through a small seam-friendly helper-style fixture:
 // all indices returned by the replay must be absolute and never exceed the evaluation candle.
 const result=runICTReplay({instrument:"X",mode:"intraday",timeframe:"M5",config,candles,windowCandles:6,evaluationInterval:3});
 for(const snap of result.replay.snapshots){
   assert.ok(snap.windowStartIndex>=0);
   assert.ok(snap.windowStartIndex+snap.windowCandleCount===snap.candleIndex+1);
   for(const idx of Object.values(snap.eventIndices||{})){
     if(idx!==null) assert.ok(idx>=snap.windowStartIndex && idx<=snap.candleIndex);
   }
 }
});

test("replay snapshots are deterministic for identical candle inputs",()=>{
 const input={instrument:"X",mode:"intraday",timeframe:"M5",config,candles,windowCandles:7,evaluationInterval:4};
 assert.deepEqual(runICTReplay(input).replay.snapshots,runICTReplay(input).replay.snapshots);
});

test("defaults are documented and applied",()=>{
 const result=runICTReplay({instrument:"X",mode:"intraday",timeframe:"M5",config,candles});
 assert.equal(result.replay.windowCandles,DEFAULT_WINDOW_CANDLES);
 assert.equal(result.replay.evaluationInterval,DEFAULT_EVALUATION_INTERVAL);
 assert.equal(result.replay.boundedWindow,false);
});
