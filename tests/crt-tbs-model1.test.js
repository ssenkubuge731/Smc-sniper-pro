"use strict";
const assert=require("node:assert/strict");
const {evaluateCRTTbsModel1,candleBodyDominant}=require("../crt-tbs-model1");
const t=(minute)=>Date.parse("2026-12-08T08:00:00Z")+minute*60000;
const bar=(minute,open,high,low,close)=>({timestamp:t(minute),open,high,low,close,completed:true});
const base={
 reference:bar(0,91,110,90,108),
 sweep:{...bar(1,92,104,88,96),closeTimestamp:t(2)},
 tbs:bar(2,95,103,87,98),
 model1:bar(3,94,98,93,97),
 triggerCandle:bar(4,97,100,96,99),
 direction:"BUY",higherTimeframeDirection:"BUY",sweepCloseTimestamp:t(2),
 referenceCandleSelected:true,pullbackConfirmed:true,
 pointOfInterestConfirmed:true,mssConfirmed:true,keyLevelType:"FVG",
 options:{minimumRR:0.5},
 ltfCandles:[bar(2,95,103,87,98),bar(3,94,98,93,97),bar(4,97,100,96,99)]
};
assert.equal(candleBodyDominant(base.reference),true);
// The source guide requires a dominant body on the CRT reference candle.
const nonDominantReference=evaluateCRTTbsModel1({...base,reference:bar(0,100,110,90,101)});
assert.equal(nonDominantReference.reason,"CRT_REFERENCE_BODY_WICKS_INVALID");
const buy=evaluateCRTTbsModel1(base);
assert.equal(buy.signal,"BUY",buy.reason);
assert.equal(buy.entry,99);
assert.equal(buy.stopLoss,87);
const bufferedBuy=evaluateCRTTbsModel1({...base,options:{minimumRR:0.5,stopBufferAtrPeriod:1,stopBufferAtrMultiplier:0.1}});
assert.equal(bufferedBuy.signal,"BUY",bufferedBuy.reason);
assert.ok(bufferedBuy.stopLoss<base.tbs.low,"BUY stop must sit beyond the TBS low");
assert.equal(bufferedBuy.stopBuffer.type,"ATR");
assert.equal(bufferedBuy.stopBuffer.atrPeriod,1);
assert.ok(bufferedBuy.stopBuffer.price>0);
const missingAtr=evaluateCRTTbsModel1({...base,options:{minimumRR:0.5,stopBufferAtrPeriod:14,stopBufferAtrMultiplier:0.1}});
assert.equal(missingAtr.reason,"CRT_TBS_STOP_BUFFER_ATR_NOT_AVAILABLE");

assert.equal(buy.targets.tp1,100);
assert.equal(buy.targets.tp2,110);
assert.equal(buy.management.tp1ClosePercent,50);
assert.equal(buy.execution,"SIGNAL_ONLY_DEMO");
const orderedEvidence={
  ...base,requireOrderedLtfEvidence:true,
  mssTimestamp:t(2)+1,displacementTimestamp:t(2)+2,poiRetestTimestamp:t(3)+1
};
assert.equal(evaluateCRTTbsModel1(orderedEvidence).signal,"BUY");
assert.equal(evaluateCRTTbsModel1({...orderedEvidence,poiRetestTimestamp:t(4)}).reason,
  "CRT_TBS_LTF_EVIDENCE_ORDER_INVALID",
  "POI retest on the entry candle must not count as a prior completed confirmation");
assert.equal(evaluateCRTTbsModel1({...orderedEvidence,mssTimestamp:t(1)}).reason,
  "CRT_TBS_LTF_EVIDENCE_ORDER_INVALID",
  "MSS must form after the LTF TBS candle");

assert.equal(evaluateCRTTbsModel1({...base,higherTimeframeDirection:"SELL"}).reason,"CRT_TBS_HTF_DIRECTION_MISMATCH");
assert.equal(evaluateCRTTbsModel1({...base,pullbackConfirmed:false}).reason,"CRT_TBS_PULLBACK_NOT_CONFIRMED");
assert.equal(evaluateCRTTbsModel1({...base,pointOfInterestConfirmed:false}).reason,"CRT_TBS_KEYLEVEL_POI_NOT_CONFIRMED");
assert.equal(evaluateCRTTbsModel1({...base,mssConfirmed:false}).reason,"CRT_TBS_VIDEO_MSS_NOT_CONFIRMED");
assert.equal(evaluateCRTTbsModel1({...base,keyLevelType:"EMA"}).reason,"CRT_TBS_VALID_KEYLEVEL_REQUIRED");
assert.equal(evaluateCRTTbsModel1({...base,keyLevelType:"OHP"}).reason,"CRT_TBS_KEYLEVEL_DIRECTION_MISMATCH");
assert.equal(evaluateCRTTbsModel1({...base,ltfCandles:undefined}).reason,"CRT_TBS_LTF_SEQUENCE_REQUIRED");
assert.equal(evaluateCRTTbsModel1({...base,ltfCandles:[
 bar(15/10,95,103,87,98),bar(3,94,98,93,97),bar(4,97,100,96,99)
]}).reason,"CRT_TBS_NOT_FIRST_QUALIFYING_MANIPULATION");
assert.equal(evaluateCRTTbsModel1({...base,triggerCandle:bar(4,97,100,96,97)}).reason,"CRT_MODEL1_FIRST_BREAK_CLOSE_NOT_CONFIRMED");
assert.equal(evaluateCRTTbsModel1({...base,model1:bar(3,97,98,93,94)}).reason,"CRT_MODEL1_DIRECTION_INVALID");
assert.equal(evaluateCRTTbsModel1({...base,sweep:bar(1,92,104,88,88)}).reason,"CRT_TBS_SWEEP_RECLAIM_INVALID");
assert.equal(evaluateCRTTbsModel1({...base,model1:bar(2,98,106,97,105)}).reason,"CRT_TBS_CHRONOLOGY_INVALID");
assert.equal(evaluateCRTTbsModel1({...base,options:{minimumRR:10}}).reason,"CRT_TBS_MINIMUM_RR_NOT_MET");

const sell={
 ...base,
 reference:bar(0,109,110,90,92),
 sweep:{...bar(1,108,112,96,104),closeTimestamp:t(2)},
 tbs:bar(2,105,113,97,102),
 model1:bar(3,106,107,103,104),
 triggerCandle:bar(4,104,105,101,102),
 direction:"SELL",higherTimeframeDirection:"SELL",
 keyLevelType:"OB",
 ltfCandles:[bar(2,105,113,97,102),bar(3,106,107,103,104),bar(4,104,105,101,102)]
};
const sellResult=evaluateCRTTbsModel1(sell);
assert.equal(sellResult.signal,"SELL",sellResult.reason);
assert.equal(sellResult.stopLoss,113);
const bufferedSell=evaluateCRTTbsModel1({...sell,options:{minimumRR:0.5,stopBufferAtrPeriod:1,stopBufferAtrMultiplier:0.1}});
assert.equal(bufferedSell.signal,"SELL",bufferedSell.reason);
assert.ok(bufferedSell.stopLoss>sell.tbs.high,"SELL stop must sit beyond the TBS high");
assert.equal(sellResult.targets.tp2,90);

// The LTF TBS candle must not start before the HTF sweep candle has closed.
assert.equal(evaluateCRTTbsModel1({...base,tbs:bar(1.5,95,103,87,98),
  model1:bar(3,94,98,93,97),triggerCandle:bar(4,97,100,96,99),
  ltfCandles:[bar(1.5,95,103,87,98),bar(3,94,98,93,97),bar(4,97,100,96,99)]
}).reason,"CRT_TBS_BEFORE_SWEEP_CLOSE");
assert.equal(evaluateCRTTbsModel1({...base,sweep:{...base.sweep,closeTimestamp:undefined},sweepCloseTimestamp:undefined}).reason,
  "CRT_TBS_SWEEP_CLOSE_TIME_REQUIRED");

assert.equal(evaluateCRTTbsModel1({...base,htfTimeframe:undefined}).reason,
  "CRT_TBS_SWEEP_CLOSE_TIME_REQUIRED");

// A BUY stop touched after TBS but before the trigger close invalidates entry.
const buyStopBreachedBeforeEntry=evaluateCRTTbsModel1({...base,ltfCandles:[
  base.tbs,bar(2.5,92,95,86.9,93),base.model1,base.triggerCandle
]});
assert.equal(buyStopBreachedBeforeEntry.reason,"CRT_TBS_STOP_BREACHED_BEFORE_ENTRY");

// A SELL stop touched after TBS but before the trigger close invalidates entry.
const sellStopBreachedBeforeEntry=evaluateCRTTbsModel1({...sell,ltfCandles:[
  sell.tbs,bar(2.5,108,114,100,107),sell.model1,sell.triggerCandle
]});
assert.equal(sellStopBreachedBeforeEntry.reason,"CRT_TBS_STOP_BREACHED_BEFORE_ENTRY");

console.log("CRT TBS Model #1 tests passed");
