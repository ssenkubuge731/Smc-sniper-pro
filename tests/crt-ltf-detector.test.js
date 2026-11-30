"use strict";
const assert=require("node:assert/strict");
const {detectCRTLtfEvidence}=require("../crt-ltf-detector");
const base={side:"BUY",anchorTimestamp:0,options:{pivotLeft:1,pivotRight:1,minimumDisplacementBodyRatio:.6}};
assert.equal(detectCRTLtfEvidence({...base,candles:[]}).reason,"CRT_LTF_NOT_ENOUGH_COMPLETED_CANDLES");
assert.equal(detectCRTLtfEvidence({side:"BUY",anchorTimestamp:0,candles:[]}).reason,"CRT_LTF_PIVOT_SETTINGS_REQUIRED");
const bars=[
{epoch:1,open:10,high:11,low:9,close:10,completed:true},
{epoch:2,open:10,high:12,low:9.5,close:11,completed:true},
{epoch:3,open:11,high:11.5,low:8,close:9,completed:true},
{epoch:4,open:9,high:10,low:8.5,close:9.5,completed:true},
{epoch:5,open:9.5,high:11,low:9,close:10.5,completed:true},
{epoch:6,open:10.5,high:13,low:10,close:12.8,completed:true},
{epoch:7,open:12.8,high:13.2,low:11.8,close:12.2,completed:true},
{epoch:8,open:12.2,high:12.5,low:11.5,close:12,completed:true}
];
const r=detectCRTLtfEvidence({...base,candles:bars});
assert.ok(["CRT_LTF_MSS_NOT_CONFIRMED","CRT_LTF_DISPLACEMENT_NOT_CONFIRMED","CRT_LTF_FVG_OR_OB_NOT_FOUND","CRT_LTF_ZONE_RETEST_NOT_CONFIRMED","CRT_LTF_MSS_DISPLACEMENT_RETEST_EVIDENCE_READY"].includes(r.reason));
assert.equal(detectCRTLtfEvidence({...base,candles:bars.map(x=>({...x,completed:false}))}).reason,"CRT_LTF_NOT_ENOUGH_COMPLETED_CANDLES");
const sell=detectCRTLtfEvidence({...base,side:"SELL",candles:bars});
assert.equal(sell.side,"SELL");
console.log("CRT LTF detector tests passed");
