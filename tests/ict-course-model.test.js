"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {validateICTCourseSetup,overlap}=require("../ict-course-model");
function valid(){
 const t=Date.parse("2025-01-06T08:00:00Z");
 const stamp=n=>new Date(t+n*60000).toISOString();
 return {
  direction:"BUY",entryTimeframe:"M5",
  context:{sourceTimeframe:"H1",bias:"BULLISH",rangeLow:90,rangeHigh:110,liquidityDraw:120},
  session:{inKillZone:true,window:"NY_AM"},
  sweep:{confirmed:true,direction:"BUY",reclaimed:true,extreme:94,timestamp:stamp(0)},
  mss:{confirmed:true,direction:"BUY",bodyCloseBreak:true,timestamp:stamp(2)},
  displacement:{confirmed:true,direction:"BUY",timestamp:stamp(2)},
  fvg:{confirmed:true,direction:"BUY",low:96,high:98,timestamp:stamp(3)},
  orderBlock:{confirmed:true,direction:"BUY",originDirection:"SELL",originTimestamp:stamp(1),low:95,high:97,timestamp:stamp(2),confirmedAt:stamp(2)},
  entry:{confirmed:true,retestConfirmed:true,price:96.5,timestamp:stamp(4)},
  stopPrice:93.9,targetPrice:120
 };
}
test("accepts complete course-aligned bullish sequence with OB/FVG overlap in discount",()=>{
 const r=validateICTCourseSetup(valid(),{mode:"intraday",minimumRiskReward:1});
 assert.equal(r.qualified,true);assert.deepEqual(r.arrayZone,{low:96,high:97});
 assert.equal(r.targetType,"PREIDENTIFIED_OPPOSING_LIQUIDITY");
});
test("waits when any required confirmation is absent",()=>{
 const x=valid();x.mss.confirmed=false;
 assert.equal(validateICTCourseSetup(x,{mode:"intraday"}).reason,"COURSE_CONFIRMATIONS_MISSING");
});
test("waits when kill-zone filter is absent or false",()=>{
 const x=valid();x.session.inKillZone=false;
 assert.equal(validateICTCourseSetup(x,{mode:"intraday"}).reason,"OUTSIDE_OR_UNCONFIRMED_KILL_ZONE");
});
test("rejects conflicting higher-timeframe context",()=>{
 const x=valid();x.context.bias="BEARISH";
 assert.equal(validateICTCourseSetup(x,{mode:"intraday"}).reason,"HTF_CONTEXT_CONFLICT");
});
test("requires body-close MSS, not a wick-only break",()=>{
 const x=valid();x.mss.bodyCloseBreak=false;
 assert.equal(validateICTCourseSetup(x,{mode:"intraday"}).reason,"MSS_NOT_BODY_CLOSE_CONFIRMED");
});
test("requires overlapping order block and FVG",()=>{
 const x=valid();x.orderBlock={...x.orderBlock,low:99,high:100};
 assert.equal(validateICTCourseSetup(x,{mode:"intraday"}).reason,"OB_FVG_NO_OVERLAP");
});
test("rejects arrays in wrong dealing-range half",()=>{
 const x=valid();x.fvg={...x.fvg,low:105,high:108};x.orderBlock={...x.orderBlock,low:106,high:109};x.entry.price=106.5;
 assert.equal(validateICTCourseSetup(x,{mode:"intraday"}).reason,"ARRAY_NOT_IN_DISCOUNT_OR_PREMIUM");
});
test("requires stop beyond sweep extreme and target at preidentified liquidity",()=>{
 const x=valid();x.stopPrice=95;
 assert.equal(validateICTCourseSetup(x,{mode:"intraday"}).reason,"STOP_NOT_BEYOND_SWEEP_EXTREME");
 const y=valid();y.targetPrice=118;
 assert.equal(validateICTCourseSetup(y,{mode:"intraday"}).reason,"TARGET_NOT_AT_PREIDENTIFIED_LIQUIDITY_DRAW");
});
test("rejects unsupported swing and D1/H4 entry timeframes",()=>{
 const x=valid();x.entryTimeframe="H4";
 assert.equal(validateICTCourseSetup(x,{mode:"intraday"}).reason,"ENTRY_TIMEFRAME_NOT_ALLOWED");
 assert.equal(validateICTCourseSetup(valid(),{mode:"swing"}).reason,"UNSUPPORTED_MODE");
});
test("requires MSS and displacement on the same candle, followed by FVG and retest",()=>{
 const x=valid();
 assert.equal(validateICTCourseSetup(x,{mode:"intraday"}).qualified,true);
 const y=valid();y.displacement.timestamp=new Date(Date.parse(y.mss.timestamp)+60000).toISOString();
 assert.equal(validateICTCourseSetup(y,{mode:"intraday"}).reason,"COURSE_SEQUENCE_OUT_OF_ORDER");
 const z=valid();z.entry.timestamp=z.fvg.timestamp;
 assert.equal(validateICTCourseSetup(z,{mode:"intraday"}).reason,"COURSE_SEQUENCE_OUT_OF_ORDER");
});
test("overlap returns only a real shared interval",()=>{
 assert.deepEqual(overlap({low:1,high:4},{low:3,high:5}),{low:3,high:4});
 assert.equal(overlap({low:1,high:2},{low:3,high:4}),null);
});

test("requires the order-block origin to be the opposing candle before displacement",()=>{const x=valid();x.orderBlock.originDirection="BUY";assert.equal(validateICTCourseSetup(x,{mode:"intraday"}).reason,"ORDER_BLOCK_INVALID_OR_NOT_PRE_DISPLACEMENT");});

test("order block is confirmed by displacement, not by a fabricated post-FVG event",()=>{
 const x=valid();x.orderBlock.confirmedAt=x.displacement.timestamp;
 assert.equal(validateICTCourseSetup(x,{mode:"intraday"}).qualified,true);
 const y=valid();y.orderBlock.confirmedAt=new Date(Date.parse(y.displacement.timestamp)-60000).toISOString();
 assert.equal(validateICTCourseSetup(y,{mode:"intraday"}).reason,"COURSE_SEQUENCE_OUT_OF_ORDER");
});
