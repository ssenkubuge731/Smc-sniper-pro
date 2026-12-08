/**
 * CRT + Turtle Body Soup (TBS) Model #1 entry gate.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 *
 * Source basis: CRT-WITH-AB-Full-Guide.pdf and CRT-WITH-AB-TBS-Examples.pdf.
 * The CRT candle establishes CRH/CRL and equilibrium. The HTF key level and
 * direction are context. A lower-timeframe TBS sweep is followed by Model #1;
 * entry triggers only when a later completed candle closes beyond Model #1.
 */
"use strict";

const { validateCRTTimeframePair } = require("./crt-engine.js");

function validCandle(c) {
  return Boolean(c && [c.open,c.high,c.low,c.close].every(Number.isFinite) &&
    c.high >= Math.max(c.open,c.close) && c.low <= Math.min(c.open,c.close) &&
    c.high >= c.low && c.completed !== false);
}
function timestamp(c) {
  const v=c && (c.timestamp ?? c.epoch ?? c.time);
  if (v instanceof Date) return v.getTime();
  if (typeof v==="number" && Number.isFinite(v)) return Math.abs(v)<1e12?v*1000:v;
  if (typeof v==="string") { const n=Date.parse(v); return Number.isFinite(n)?n:null; }
  return null;
}
function wait(reason, extra={}) { return {signal:"WAIT",reason,...extra}; }
function candleBodyDominant(c) {
  const body=Math.abs(c.close-c.open);
  const upper=c.high-Math.max(c.open,c.close);
  const lower=Math.min(c.open,c.close)-c.low;
  // Literal interpretation of the guide's "thick body / low wicks":
  // body must be larger than each wick. No arbitrary ATR/body percentage.
  return body>upper && body>lower;
}
function calculateAtr(candles, endTimestamp, period) {
  if (!Number.isInteger(period) || period < 1) return null;
  const bars=(Array.isArray(candles)?candles:[])
    .filter(c=>validCandle(c)&&timestamp(c)!==null&&timestamp(c)<=endTimestamp)
    .slice().sort((a,b)=>timestamp(a)-timestamp(b));
  if (bars.length < period) return null;
  const ranges=[];
  for(let i=0;i<bars.length;i++){
    const c=bars[i], previousClose=i>0?bars[i-1].close:null;
    const tr=previousClose===null?c.high-c.low:Math.max(
      c.high-c.low,Math.abs(c.high-previousClose),Math.abs(c.low-previousClose));
    ranges.push(tr);
  }
  const recent=ranges.slice(-period);
  return recent.length===period?recent.reduce((sum,value)=>sum+value,0)/period:null;
}
function evaluateCRTTbsModel1(input={}) {
  const {reference,sweep,tbs,model1,triggerCandle,options={}}=input;
  if (![reference,sweep,tbs,model1,triggerCandle].every(validCandle))
    return wait("CRT_TBS_COMPLETED_CANDLES_REQUIRED");
  const side = input.direction;
  if (!["BUY","SELL"].includes(side)) return wait("CRT_TBS_DIRECTION_REQUIRED");
  const hasTimeframeSelection = input.mode !== undefined ||
    input.htfTimeframe !== undefined || input.ltfTimeframe !== undefined;
  if (hasTimeframeSelection) {
    const pair = validateCRTTimeframePair(input.mode,input.htfTimeframe,input.ltfTimeframe);
    if (!pair.valid) return wait(pair.reason,{direction:side});
  }
  if (input.higherTimeframeDirection!==side) return wait("CRT_TBS_HTF_DIRECTION_MISMATCH",{direction:side});
  if (input.referenceCandleSelected!==true) return wait("CRT_TBS_REFERENCE_NOT_SELECTED",{direction:side});
  if (input.pullbackConfirmed!==true) return wait("CRT_TBS_PULLBACK_NOT_CONFIRMED",{direction:side});
  if (input.pointOfInterestConfirmed!==true) return wait("CRT_TBS_KEYLEVEL_POI_NOT_CONFIRMED",{direction:side});
  if (input.mssConfirmed!==true) return wait("CRT_TBS_VIDEO_MSS_NOT_CONFIRMED",{direction:side});
  const keyLevel=String(input.keyLevelType||"").toUpperCase();
  if (!["OB","FVG","OHP","OLP"].includes(keyLevel))
    return wait("CRT_TBS_VALID_KEYLEVEL_REQUIRED",{direction:side});
  if ((keyLevel==="OHP" && side!=="SELL") || (keyLevel==="OLP" && side!=="BUY"))
    return wait("CRT_TBS_KEYLEVEL_DIRECTION_MISMATCH",{direction:side});

  const rt=timestamp(reference), st=timestamp(sweep), tt=timestamp(tbs);
  const timeframeDurations={M1:60000,M5:300000,M15:900000,H1:3600000,H4:14400000,D1:86400000};
  const htf=String(input.htfTimeframe||sweep.timeframe||"").toUpperCase();
  const explicitSweepClose=input.sweepCloseTimestamp!==undefined?timestamp({timestamp:input.sweepCloseTimestamp}):(sweep.closeTimestamp===undefined?null:timestamp({timestamp:sweep.closeTimestamp}));
  const sweepCloseTime=explicitSweepClose!==null?explicitSweepClose:
    (timeframeDurations[htf]&&st!==null?st+timeframeDurations[htf]:null);
  if(sweepCloseTime===null)
    return wait("CRT_TBS_SWEEP_CLOSE_TIME_REQUIRED",{direction:side});
  const mt=timestamp(model1), ct=timestamp(triggerCandle);
  if (!Array.isArray(input.ltfCandles) || input.ltfCandles.length===0)
    return wait("CRT_TBS_LTF_SEQUENCE_REQUIRED",{direction:side});
  if (input.requireOrderedLtfEvidence===true) {
    const mss=timestamp({timestamp:input.mssTimestamp});
    const displacement=timestamp({timestamp:input.displacementTimestamp});
    const retest=timestamp({timestamp:input.poiRetestTimestamp});
    const triggerOpen=timestamp(triggerCandle);
    if ([mss,displacement,retest].some(v=>v===null) ||
        !(mss>tt && displacement>mss && retest>displacement && retest<triggerOpen))
      return wait("CRT_TBS_LTF_EVIDENCE_ORDER_INVALID",{direction:side});
  }
  const orderedLtf=input.ltfCandles.filter(c=>validCandle(c)&&timestamp(c)!==null)
    .slice().sort((a,b)=>timestamp(a)-timestamp(b));
  if ([rt,st,tt,mt,ct].some(v=>v===null) || !(rt<st && st<=tt && tt<mt && mt<ct))
    return wait("CRT_TBS_CHRONOLOGY_INVALID",{direction:side});
  if (tt<sweepCloseTime)
    return wait("CRT_TBS_BEFORE_SWEEP_CLOSE",{direction:side,sweepCloseTimestamp:sweepCloseTime});

  const crh=reference.high, crl=reference.low, eq=(crh+crl)/2;
  // The source guide requires a dominant body on the completed CRT reference candle.
  if (!(crh>crl)) return wait("CRT_REFERENCE_RANGE_INVALID",{direction:side});
  if (!candleBodyDominant(reference))
    return wait("CRT_REFERENCE_BODY_WICKS_INVALID",{direction:side});
  const swept = side==="BUY"
    ? sweep.low<crl && sweep.close>crl && sweep.close<crh
    : sweep.high>crh && sweep.close<crh && sweep.close>crl;
  if (!swept) return wait("CRT_TBS_SWEEP_RECLAIM_INVALID",{direction:side});

  // The first completed LTF candle that sweeps the relevant local boundary
  // and closes back through it is the TBS candle. Its extreme anchors risk.
  const isTbs=c=>side==="BUY"
    ? c.low<crl && c.close>crl && c.close<crh
    : c.high>crh && c.close<crh && c.close>crl;
  const firstTbs=orderedLtf.find(c=>timestamp(c)>=sweepCloseTime && isTbs(c));
  if (tt<sweepCloseTime || !firstTbs || timestamp(firstTbs)!==tt || !isTbs(tbs))
    return wait("CRT_TBS_NOT_FIRST_QUALIFYING_MANIPULATION",{direction:side});
  const firstModel1=orderedLtf.find(c=>timestamp(c)>tt && candleBodyDominant(c) &&
    (side==="BUY"?c.close>c.open:c.close<c.open));
  if (!firstModel1 || timestamp(firstModel1)!==mt)
    return wait("CRT_MODEL1_NOT_FIRST_QUALIFYING_CANDLE",{direction:side});
  if (!candleBodyDominant(model1))
    return wait("CRT_MODEL1_BODY_WICKS_INVALID",{direction:side});
  const modelDirection=side==="BUY"?model1.close>model1.open:model1.close<model1.open;
  if (!modelDirection) return wait("CRT_MODEL1_DIRECTION_INVALID",{direction:side});

  const breaksModel1=c=>side==="BUY"?c.close>model1.high:c.close<model1.low;
  const firstBreak=orderedLtf.find(c=>timestamp(c)>mt && breaksModel1(c));
  const triggerValid=breaksModel1(triggerCandle);
  if (!triggerValid || !firstBreak || timestamp(firstBreak)!==ct)
    return wait("CRT_MODEL1_FIRST_BREAK_CLOSE_NOT_CONFIRMED",{direction:side});

  const entry=triggerCandle.close;
  const stopBufferAtrMultiplier=options.stopBufferAtrMultiplier===undefined?0:options.stopBufferAtrMultiplier;
  const stopBufferAtrPeriod=options.stopBufferAtrPeriod===undefined?14:options.stopBufferAtrPeriod;
  if (!Number.isFinite(stopBufferAtrMultiplier)||stopBufferAtrMultiplier<0)
    return wait("CRT_TBS_STOP_BUFFER_MULTIPLIER_INVALID",{direction:side});
  if (stopBufferAtrMultiplier>0 && (!Number.isInteger(stopBufferAtrPeriod)||stopBufferAtrPeriod<1))
    return wait("CRT_TBS_STOP_BUFFER_ATR_PERIOD_INVALID",{direction:side});
  const stopBufferAtr=stopBufferAtrMultiplier>0
    ? calculateAtr(input.atrCandles||input.ltfCandles,tt,stopBufferAtrPeriod) : 0;
  if (stopBufferAtrMultiplier>0 && !(Number.isFinite(stopBufferAtr)&&stopBufferAtr>0))
    return wait("CRT_TBS_STOP_BUFFER_ATR_NOT_AVAILABLE",{direction:side});
  const stopBufferPrice=stopBufferAtr*stopBufferAtrMultiplier;
  const stopLoss=side==="BUY"?tbs.low-stopBufferPrice:tbs.high+stopBufferPrice;
  const risk=Math.abs(entry-stopLoss);
  if (!(risk>0) || (side==="BUY"?stopLoss>=entry:stopLoss<=entry))
    return wait("CRT_TBS_INVALID_STOP_GEOMETRY",{direction:side});
  // A setup cannot be entered if its stop was already touched before the
  // entry candle closes. The trigger candle itself is excluded: entry occurs
  // at that candle's close, so its earlier high/low is pre-entry price action.
  const preEntryStopBreach=orderedLtf.find(c=>{
    const candleTime=timestamp(c);
    return candleTime>tt && candleTime<ct &&
      (side==="BUY"?c.low<=stopLoss:c.high>=stopLoss);
  });
  if(preEntryStopBreach)
    return wait("CRT_TBS_STOP_BREACHED_BEFORE_ENTRY",{
      direction:side,stopLoss,breachTimestamp:timestamp(preEntryStopBreach)
    });
  const tp1=eq, tp2=side==="BUY"?crh:crl;
  if (!(side==="BUY"?tp1>entry && tp2>entry:tp1<entry && tp2<entry))
    return wait("CRT_TBS_TARGETS_NOT_AHEAD",{direction:side});
  const rr=Math.abs(tp2-entry)/risk;
  const minimumRR=Number.isFinite(options.minimumRR)?options.minimumRR:2;
  if (rr<minimumRR) return wait("CRT_TBS_MINIMUM_RR_NOT_MET",{direction:side,rr});

  return {
    signal:side, reason:"CRT_TBS_MODEL1_BREAK_CLOSE_CONFIRMED",
    setup:"CRT_TBS_MODEL_1", direction:side,
    entry, stopLoss, stopBuffer:{type:stopBufferAtrMultiplier>0?"ATR":"NONE",atrPeriod:stopBufferAtrMultiplier>0?stopBufferAtrPeriod:null,atr:stopBufferAtrMultiplier>0?stopBufferAtr:null,multiplier:stopBufferAtrMultiplier,price:stopBufferPrice}, targets:{tp1,tp2,tp3:null}, rr,
    reference:{high:crh,low:crl,equilibrium:eq},
    keyLevelType:keyLevel, tbsTimestamp:tt, model1Timestamp:mt,
    triggerTimestamp:ct,
    management:{tp1ClosePercent:50,moveRunnerStopToBreakeven:true,tp2ClosePercent:50},
    execution:"SIGNAL_ONLY_DEMO"
  };
}
const API={candleBodyDominant,evaluateCRTTbsModel1};
if(typeof module!=="undefined"&&module.exports) module.exports=API;
if(typeof globalThis!=="undefined") globalThis.CRTTbsModel1=API;
