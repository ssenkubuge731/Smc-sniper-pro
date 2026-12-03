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
assert.equal(buy.ltf.displacement,true);
assert.equal(buy.ltf.entryZone.type,"FVG");
assert.equal(buy.zone.index,7,"FVG must be completed by the candle immediately after the detected displacement candle");
assert.equal(buy.ltf.displacementTimestamp,buyBars[6].epoch,"FVG middle candle must be the confirmed displacement candle");
assert.equal(buy.ltf.entryZone.retested,true);

// A low pivot that only becomes confirmed after the MSS candle must not be
// retroactively selected as the structural stop swing.
const lateStopPivotBars=[
{epoch:1,open:10,high:11,low:9,close:10,completed:true},
{epoch:2,open:10,high:12,low:9.5,close:11,completed:true},
{epoch:3,open:11,high:11,low:9,close:10,completed:true},
{epoch:4,open:10,high:11,low:8.5,close:9.5,completed:true},
{epoch:5,open:9.5,high:10,low:6,close:7,completed:true},
{epoch:6,open:7,high:13,low:7,close:12.5,completed:true},
{epoch:7,open:12.5,high:13,low:7.5,close:10.5,completed:true},
{epoch:8,open:10.5,high:14,low:9,close:13.8,completed:true},
{epoch:9,open:13.8,high:15,low:13.5,close:14.8,completed:true},
{epoch:10,open:14,high:14.5,low:11.5,close:12,completed:true}
];
const latePivot=detectCRTLtfEvidence({
  side:"BUY",anchorTimestamp:0,candles:lateStopPivotBars,
  options:{pivotLeft:1,pivotRight:2,minimumDisplacementBodyRatio:.6}
});
assert.equal(latePivot.valid,true,latePivot.reason);
assert.equal(latePivot.ltf.mssTimestamp,6);
assert.equal(latePivot.ltf.mssSwingLow,undefined,
  "A pivot confirmed after the MSS candle must not be used for the stop");
assert.ok(buy.ltf.mssTimestamp<buy.ltf.displacementTimestamp);
assert.ok(buy.ltf.displacementTimestamp<buy.ltf.retestTimestamp);
const edgeOnlyRetest=buyBars.map((bar,i)=>i===buyBars.length-1?{...bar,low:13.3}:bar);
assert.equal(detectCRTLtfEvidence({...base,side:"BUY",candles:edgeOnlyRetest}).reason,"CRT_LTF_ZONE_RETEST_NOT_CONFIRMED","Zone-edge overlap must not count when the configured midpoint entry was not touched");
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
console.log("CRT LTF detector tests passed");
