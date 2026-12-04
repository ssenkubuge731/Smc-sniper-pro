"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {buildICTHTFContextSnapshots,validateHTFInput}=require("../ict-htf-context-builder");

function fixture(){
 const rows=[
  [100,101,99,100],[100,105,98,101],[101,103,100,102],[102,110,96,104],
  [104,104,99,100],[100,106,94,103],[102,102,97,100],[100,103,92,101],
  [101,101,95,100],[100,105,90,104]
 ];
 return rows.map((r,i)=>({timestamp:Date.UTC(2025,0,1,i),closeTimestamp:Date.UTC(2025,0,1,i+1),
  open:r[0],high:r[1],low:r[2],close:r[3]}));
}

test("builds a BUY context only after confirmed HTF structure break and prior liquidity target",()=>{
 const result=buildICTHTFContextSnapshots({candles:fixture(),lookback:1,liquidityTolerance:0.1,timeframe:"H4"});
 assert.equal(result.ok,true);
 assert.ok(result.snapshotCount>0);
 const last=result.snapshots.at(-1);
 assert.equal(last.context.structureBias,"BUY");
 assert.equal(last.context.draw.targetPrice,110);
 assert.equal(last.context.draw.untapped,true);
 assert.ok(Date.parse(last.context.asOfTimestamp)<=fixture().at(-1).closeTimestamp);
});

test("future HTF candles cannot change snapshots already emitted for an earlier prefix",()=>{
 const all=fixture();
 const first=buildICTHTFContextSnapshots({candles:all.slice(0,10),lookback:1,liquidityTolerance:0.1});
 const extended=buildICTHTFContextSnapshots({candles:[...all,{...all.at(-1),timestamp:Date.UTC(2025,0,1,10),closeTimestamp:Date.UTC(2025,0,1,11),open:104,high:108,low:103,close:107}],lookback:1,liquidityTolerance:0.1});
 const prefix=extended.snapshots.filter(s=>Date.parse(s.asOfTimestamp)<=all.at(-1).closeTimestamp);
 assert.deepEqual(prefix,first.snapshots);
});

test("requires explicit close timestamps and chronological HTF bars",()=>{
 const bars=fixture();
 delete bars[0].closeTimestamp;
 assert.equal(validateHTFInput({candles:bars,lookback:1,liquidityTolerance:0}),"INVALID_HTF_CANDLE_OR_CLOSE_TIMESTAMP_0");
 const reversed=fixture().reverse();
 assert.equal(validateHTFInput({candles:reversed,lookback:1,liquidityTolerance:0}),"HTF_CANDLES_NOT_CHRONOLOGICAL");
});
