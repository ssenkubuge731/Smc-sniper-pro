"use strict";
const assert=require("node:assert/strict");
const {detectCRTLtfEvidence}=require("../crt-ltf-detector");
const options={pivotLeft:1,pivotRight:1,minimumDisplacementBodyRatio:.6};
const base={anchorTimestamp:0,options};
const buyBars=[
{epoch:1,open:10,high:11,low:9,close:10,completed:true},
{epoch:2,open:10,high:12,low:9.5,close:11,completed:true},
{epoch:3,open:11,high:11.5,low:8,close:9,completed:true},
{epoch:4,open:9,high:10,low:8.5,close:9.5,completed:true},
{epoch:5,open:9.5,high:11,low:9,close:10.5,completed:true},
{epoch:6,open:10.5,high:13,low:10,close:12.8,completed:true},
{epoch:7,open:12.8,high:14,low:12.7,close:13.9,completed:true},
{epoch:8,open:13.8,high:14.2,low:13.5,close:14,completed:true},
{epoch:9,open:13.8,high:13.9,low:13.2,close:13.4,completed:true}
];
const buy=detectCRTLtfEvidence({...base,side:"BUY",candles:buyBars});
assert.equal(buy.valid,true,buy.reason);
assert.equal(buy.side,"BUY");
assert.equal(buy.ltf.mss,"BULLISH");
assert.ok(buy.ltf.mssStopPivot,"MSS stop must expose its structural pivot provenance");
assert.equal(buy.ltf.mssBrokenPivot.type,"HIGH");
assert.equal(buy.ltf.mssStopPivot.type,"LOW");
assert.ok(Number.isInteger(buy.ltf.mssIndex));
assert.ok(buy.ltf.mssStopPivot.index>buy.ltf.mssBrokenPivot.index,"MSS stop pivot must form after the swing level being broken");
assert.ok(buy.ltf.mssStopPivot.confirmedAt<buyBars.findIndex(b=>b.epoch===buy.ltf.mssTimestamp),"MSS stop pivot must be confirmed before the MSS candle");
assert.equal(buy.ltf.displacement,true);
assert.equal(buy.ltf.entryZone.type,"FVG");
assert.equal(buy.ltf.entryZone.provenance.kind,"FVG");
assert.equal(buy.ltf.entryZone.provenance.displacementCandle.timestamp,buy.ltf.displacementTimestamp);
assert.equal(buy.ltf.entryZone.provenance.firstCandle.high,buy.ltf.entryZone.low);
assert.equal(buy.ltf.entryZone.provenance.thirdCandle.low,buy.ltf.entryZone.high);
assert.equal(buy.zone.index,7,"FVG must be completed by the candle immediately after the detected displacement candle");
assert.equal(buy.ltf.displacementTimestamp,buyBars[6].epoch,"FVG middle candle must be the confirmed displacement candle");
assert.equal(buy.ltf.entryZone.retested,true);
assert.ok(buy.ltf.mssTimestamp<buy.ltf.displacementTimestamp);
assert.ok(buy.ltf.displacementTimestamp<buy.ltf.retestTimestamp);
const edgeOnlyRetest=buyBars.map((bar,i)=>i===buyBars.length-1?{...bar,low:13.3}:bar);
assert.equal(detectCRTLtfEvidence({...base,side:"BUY",candles:edgeOnlyRetest}).reason,"CRT_LTF_ZONE_RETEST_NOT_CONFIRMED","Zone-edge overlap must not count when the configured midpoint entry was not touched");
const missingMiddleCandle=buyBars.flatMap((bar,i)=>i===6
  ? [bar,{epoch:6.5,open:12.8,high:13,low:12.6,close:12.9,completed:false}]
  : [bar]);
const gapResult=detectCRTLtfEvidence({...base,side:"BUY",candles:missingMiddleCandle});
assert.notEqual(gapResult.valid,true,
  "an incomplete candle between FVG formation candles must not be filtered out and stitched into a false gap");
const sellBars=buyBars.map(b=>({...b,open:30-b.open,high:30-b.low,low:30-b.high,close:30-b.close}));
const sell=detectCRTLtfEvidence({...base,side:"SELL",candles:sellBars});
assert.equal(sell.valid,true,sell.reason);
assert.equal(sell.side,"SELL");
assert.equal(sell.ltf.mss,"BEARISH");
assert.equal(sell.ltf.entryZone.retested,true);
assert.equal(detectCRTLtfEvidence({side:"BUY",anchorTimestamp:0,candles:buyBars}).reason,"CRT_LTF_PIVOT_SETTINGS_REQUIRED");
assert.equal(detectCRTLtfEvidence({...base,side:"BUY",options:{pivotLeft:1,pivotRight:1},candles:buyBars}).reason,"CRT_LTF_DISPLACEMENT_THRESHOLD_REQUIRED");
assert.equal(detectCRTLtfEvidence({...base,side:"BUY",candles:buyBars.map(x=>({...x,completed:false}))}).reason,"CRT_LTF_NOT_ENOUGH_COMPLETED_CANDLES");
assert.equal(detectCRTLtfEvidence({...base,side:"BUY",anchorTimestamp:9,candles:buyBars}).reason,"CRT_LTF_NOT_ENOUGH_COMPLETED_CANDLES");

// Regression: an apparent MSS may not break a pivot until that pivot's right-side
// confirmation candles have completed. This prevents forward-looking pivot use.
const unconfirmedPivotBars = [
  {epoch:1,open:10,high:11,low:9,close:10,completed:true},
  {epoch:2,open:10,high:12,low:9.5,close:11,completed:true},
  {epoch:3,open:11,high:11.5,low:8,close:9,completed:true},
  {epoch:4,open:9,high:10,low:8.5,close:9.5,completed:true},
  {epoch:5,open:9.5,high:11,low:9,close:10.5,completed:true},
  // A high at candle 5 is not confirmed until candle 6 closes. Candle 6
  // closes above it, so it must NOT be retroactively treated as MSS.
  {epoch:6,open:10.5,high:13,low:10,close:12.8,completed:true},
  {epoch:7,open:12.8,high:14,low:12.7,close:13.9,completed:true},
  {epoch:8,open:13.8,high:14.2,low:13.5,close:14,completed:true},
  {epoch:9,open:13.8,high:13.9,low:13.2,close:13.4,completed:true}
];
const unconfirmedPivotResult=detectCRTLtfEvidence({...base,side:"BUY",candles:unconfirmedPivotBars});
assert.equal(unconfirmedPivotResult.valid,true,unconfirmedPivotResult.reason);
assert.notEqual(unconfirmedPivotResult.ltf.brokenSwingHigh,11,
  "MSS cannot use the pivot high whose right-side confirmation completes on the break candle");

assert.equal(detectCRTLtfEvidence({...base,side:"BUY",candles:[buyBars[0],buyBars[2],buyBars[1],...buyBars.slice(3)]}).reason,
  "CRT_LTF_CANDLE_TIMESTAMP_ORDER_INVALID", "out-of-order LTF feed must not be silently sorted");
assert.equal(detectCRTLtfEvidence({...base,side:"BUY",candles:[...buyBars.slice(0,4),buyBars[3],...buyBars.slice(4)]}).reason,
  "CRT_LTF_CANDLE_TIMESTAMP_ORDER_INVALID", "duplicate LTF timestamps must fail closed");
console.log("CRT LTF detector tests passed");
