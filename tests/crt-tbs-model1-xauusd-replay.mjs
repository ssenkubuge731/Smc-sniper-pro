import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { evaluateCRTTbsModel1 } = require("../crt-tbs-model1.js");
const { detectCRTLtfEvidence } = require("../crt-ltf-detector.js");
const ARCHIVE_URL = "https://raw.githubusercontent.com/sepaulresearch/market-datasets/main/data/xauusd/xauusd_raw_spread_multitf.zip";
const FROM = Date.parse(process.env.CRT_BACKTEST_FROM || "2025-01-01T00:00:00Z");
const TO = Date.parse(process.env.CRT_BACKTEST_TO || "2026-01-01T00:00:00Z");
assert.ok(Number.isFinite(FROM) && Number.isFinite(TO) && TO > FROM);
const SPREAD_PRICE_PER_POINT=Number(process.env.CRT_SPREAD_PRICE_PER_POINT);
const HAS_VERIFIED_SPREAD_CONVERSION=Number.isFinite(SPREAD_PRICE_PER_POINT)&&SPREAD_PRICE_PER_POINT>0;
const STOP_BUFFER_ATR_MULTIPLIER=Number(process.env.CRT_TBS_STOP_BUFFER_ATR_MULTIPLIER);
assert.ok(Number.isFinite(STOP_BUFFER_ATR_MULTIPLIER)&&STOP_BUFFER_ATR_MULTIPLIER>=0,
  "CRT_TBS_STOP_BUFFER_ATR_MULTIPLIER must be a non-negative number");
const LTF_DETECTOR_OPTIONS=Object.freeze({
  pivotLeft:Number(process.env.CRT_PIVOT_LEFT),
  pivotRight:Number(process.env.CRT_PIVOT_RIGHT),
  minimumDisplacementBodyRatio:Number(process.env.CRT_MIN_DISPLACEMENT_BODY_RATIO)
});
let observedPriceDecimals=0;
const TF={M1:60000,M5:300000,M15:900000,H1:3600000,H4:14400000,D1:86400000};
function closeTime(c,tf){return c.timestamp+TF[tf];}
function lowerBound(bars,timestamp){
  let lo=0,hi=bars.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(bars[mid].timestamp<timestamp)lo=mid+1;else hi=mid;}
  return lo;
}

function parseCsv(csv) {
  const lines=csv.trim().split(/\r?\n/), h=lines.shift().split(",").map(x=>x.trim().toLowerCase());
  const ix=Object.fromEntries(h.map((x,i)=>[x,i]));
  for(const k of ["time","open","high","low","close"]) assert.ok(ix[k]!==undefined,"CSV missing "+k);
  const out=lines.map((line,i)=>{
    const c=line.split(","), raw=c[ix.time].trim();
    const timestamp=Date.parse(raw.includes("T")?raw:raw.replace(" ","T")+"Z");
    const rawPrices=[c[ix.open],c[ix.high],c[ix.low],c[ix.close]];
    for(const value of rawPrices){const m=String(value).trim().match(/\.(\d+)/);if(m)observedPriceDecimals=Math.max(observedPriceDecimals,m[1].length);}
    const open=Number(c[ix.open]),high=Number(c[ix.high]),low=Number(c[ix.low]),close=Number(c[ix.close]);
    const rawSpread=ix.spread===undefined?"":String(c[ix.spread]??"").trim();
    const spreadPoints=rawSpread===""?null:Number(rawSpread);
    assert.ok(Number.isFinite(timestamp)&&[open,high,low,close].every(Number.isFinite),"Bad candle "+(i+2));
    assert.ok(spreadPoints===null||(Number.isFinite(spreadPoints)&&spreadPoints>=0),"Bad spread "+(i+2));
    assert.ok(high>=Math.max(open,close,low)&&low<=Math.min(open,close,high),"Bad OHLC "+(i+2));
    return {timestamp,open,high,low,close,spreadPoints:Number.isFinite(spreadPoints)?spreadPoints:null,completed:true};
  }).filter(c=>c.timestamp>=FROM-30*86400000&&c.timestamp<TO+5*86400000).sort((a,b)=>a.timestamp-b.timestamp);
  for(let i=1;i<out.length;i++) assert.ok(out[i].timestamp>out[i-1].timestamp,"Duplicate timestamps");
  return out;
}
function aggregate(bars, hours) {
  const ms=hours*3600000, groups=new Map();
  for(const b of bars){const t=Math.floor(b.timestamp/ms)*ms;if(!groups.has(t))groups.set(t,[]);groups.get(t).push(b);}
  const out=[];
  for(const [timestamp,a] of groups){
    if(hours===24 ? a.length<20 : a.length!==hours) continue;
    if(hours!==24&&!a.every((b,i)=>b.timestamp===timestamp+i*3600000)) continue;
    const spreads=a.map(x=>x.spreadPoints).filter(Number.isFinite);
    out.push({timestamp,open:a[0].open,high:Math.max(...a.map(x=>x.high)),low:Math.min(...a.map(x=>x.low)),close:a.at(-1).close,spreadPoints:spreads.length?Math.max(...spreads):null,completed:true});
  }
  return out;
}
function dominant(c){const body=Math.abs(c.close-c.open);return body>c.high-Math.max(c.open,c.close)&&body>Math.min(c.open,c.close)-c.low;}
function summarize(trades){
  const resolved=trades.filter(t=>t.resultR!==null);
  const wins=resolved.filter(t=>t.resultR>0).length, losses=resolved.filter(t=>t.resultR<=0).length;
  const rs=resolved.map(t=>t.resultR), net=rs.reduce((a,b)=>a+b,0);
  let peak=0,curve=0,dd=0;for(const r of rs){curve+=r;peak=Math.max(peak,curve);dd=Math.max(dd,peak-curve);}
  const grossWin=rs.filter(x=>x>0).reduce((a,b)=>a+b,0),grossLoss=Math.abs(rs.filter(x=>x<0).reduce((a,b)=>a+b,0));
  const openTrades=trades.filter(t=>t.resultR===null);
  const openPartialR=openTrades.reduce((a,t)=>a+(t.partialRealizedR||0),0);
  const netOpenPartialR=openTrades.reduce((a,t)=>a+(Number.isFinite(t.netPartialRealizedR)?t.netPartialRealizedR:0),0);
  const spreadAwareResolved=resolved.filter(t=>Number.isFinite(t.netResultR));
  const spreadAwareR=spreadAwareResolved.reduce((a,t)=>a+t.netResultR,0);
  const spreadAwareWins=spreadAwareResolved.filter(t=>t.netResultR>0).length;
  const spreadAwareGrossWin=spreadAwareResolved.filter(t=>t.netResultR>0).reduce((a,t)=>a+t.netResultR,0);
  const spreadAwareGrossLoss=Math.abs(spreadAwareResolved.filter(t=>t.netResultR<0).reduce((a,t)=>a+t.netResultR,0));
  const sortedRisk=trades.map(t=>t.riskPriceUnits).filter(Number.isFinite).sort((a,b)=>a-b);
  const sortedRR=trades.map(t=>t.rr).filter(Number.isFinite).sort((a,b)=>a-b);
  const median=a=>a.length?(a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2):null;
  const highRRTrades=trades.filter(t=>Number.isFinite(t.rr)&&t.rr>10);
  const highRRResolved=highRRTrades.filter(t=>t.resultR!==null);
  const highRRRisk=highRRTrades.map(t=>t.riskPriceUnits).filter(Number.isFinite).sort((a,b)=>a-b);
  const riskAudit={minPriceUnits:sortedRisk.length?Number(sortedRisk[0].toFixed(5)):null,
    medianPriceUnits:median(sortedRisk)===null?null:Number(median(sortedRisk).toFixed(5)),
    maxPriceUnits:sortedRisk.length?Number(sortedRisk.at(-1).toFixed(5)):null,
    medianRR:median(sortedRR)===null?null:Number(median(sortedRR).toFixed(3)),
    maxRR:sortedRR.length?Number(sortedRR.at(-1).toFixed(3)):null,
    above10R:highRRTrades.length,
    above10ROutcomes:{resolved:highRRResolved.length,wins:highRRResolved.filter(t=>t.resultR>0).length,
      losses:highRRResolved.filter(t=>t.resultR<=0).length,open:highRRTrades.length-highRRResolved.length},
    above10RRiskPriceUnits:{min:highRRRisk.length?Number(highRRRisk[0].toFixed(5)):null,
      median:median(highRRRisk)===null?null:Number(median(highRRRisk).toFixed(5)),
      max:highRRRisk.length?Number(highRRRisk.at(-1).toFixed(5)):null},
    subPointRiskCount:trades.filter(t=>Number.isFinite(t.riskPriceUnits)&&Number.isFinite(t.inferredPricePoint)&&t.riskPriceUnits<t.inferredPricePoint).length};
  return {signals:trades.length,resolved:wins+losses,open:openTrades.length,wins,losses,riskAudit,
    winRatePct:resolved.length?Number((wins/resolved.length*100).toFixed(2)):null,
    expectancyR:resolved.length?Number((net/resolved.length).toFixed(4)):null,
    profitFactor:resolved.length?(grossLoss?Number((grossWin/grossLoss).toFixed(4)):grossWin?null:0):null,
    grossR:Number(net.toFixed(3)),openTradePartialRealizedR:Number(openPartialR.toFixed(3)),
    totalBookedRIncludingOpenPartials:Number((net+openPartialR).toFixed(3)),
    spreadAwareOpenPartialR:Number(netOpenPartialR.toFixed(3)),
    maxDrawdownR:Number(dd.toFixed(3)),
    spreadCostMode:HAS_VERIFIED_SPREAD_CONVERSION?"explicit spread-price conversion; broker verification still required":"disabled until dataset spread unit is verified",
    spreadAwareTrades:spreadAwareResolved.length,
    spreadAwareWinRatePct:spreadAwareResolved.length?Number((spreadAwareWins/spreadAwareResolved.length*100).toFixed(2)):null,
    spreadAwareExpectancyR:spreadAwareResolved.length?Number((spreadAwareR/spreadAwareResolved.length).toFixed(4)):null,
    spreadAwareProfitFactor:spreadAwareResolved.length?(spreadAwareGrossLoss?Number((spreadAwareGrossWin/spreadAwareGrossLoss).toFixed(4)):spreadAwareGrossWin?null:0):null,
    spreadAwareR:spreadAwareResolved.length?Number(spreadAwareR.toFixed(3)):null};
}
function runPair({mode,htf,ltf,htfBars,ltfBars}){
  const trades=[],waits={};let refs=0,htfSweeps=0,tbsCount=0,modelCount=0,triggerCount=0;
  const used=new Set(), start=htfBars.findIndex(c=>closeTime(c,htf)>=FROM);
  const end=htfBars.findIndex(c=>closeTime(c,htf)>TO);
  const last=end<0?htfBars.length:end;
  for(let i=Math.max(0,start);i<Math.min(last,htfBars.length-1);i++){
    const ref=htfBars[i];refs++;
    // Strict CRT sequence: Candle 2 is the immediately following completed HTF candle.
    // Do not search later bars for a substitute sweep.
    const sweep=htfBars[i+1];
    if(!sweep||closeTime(ref,htf)<FROM||closeTime(sweep,htf)>TO)continue;
    const buy=sweep.low<ref.low&&sweep.close>ref.low&&sweep.close<ref.high;
    const sell=sweep.high>ref.high&&sweep.close<ref.high&&sweep.close>ref.low;
    // A single Candle 2 cannot qualify as both directions.
    if(buy===sell) { waits[buy?"BOTH_SIDES_SWEPT":"CANDLE2_NOT_VALID_SWEEP"]=(waits[buy?"BOTH_SIDES_SWEPT":"CANDLE2_NOT_VALID_SWEEP"]||0)+1; continue; }
    const side=buy?"BUY":"SELL";htfSweeps++;
    const afterStart=lowerBound(ltfBars,closeTime(sweep,htf));
    const afterWindowEnd=closeTime(sweep,htf)+(mode==="SCALPING"?2:6)*3600000;
    const afterEnd=lowerBound(ltfBars,afterWindowEnd);
    const after=ltfBars.slice(afterStart,afterEnd).filter(c=>closeTime(c,ltf)<=TO);
    const tbs=after.find(c=>side==="BUY"?c.low<ref.low&&c.close>ref.low&&c.close<ref.high:c.high>ref.high&&c.close<ref.high&&c.close>ref.low);
    if(!tbs){waits.TBS_NOT_FOUND=(waits.TBS_NOT_FOUND||0)+1;continue;}tbsCount++;
    const model=after.find(c=>c.timestamp>tbs.timestamp&&dominant(c)&&(side==="BUY"?c.close>c.open:c.close<c.open));
    if(!model){waits.MODEL1_NOT_FOUND=(waits.MODEL1_NOT_FOUND||0)+1;continue;}modelCount++;
    const trigger=after.find(c=>c.timestamp>model.timestamp&&(side==="BUY"?c.close>model.high:c.close<model.low));
    if(!trigger){waits.MODEL1_BREAK_CLOSE_NOT_FOUND=(waits.MODEL1_BREAK_CLOSE_NOT_FOUND||0)+1;continue;}triggerCount++;
    const key=String(sweep.timestamp)+"|"+side;if(used.has(key))continue;used.add(key);
    const evidenceCandles=after.filter(c=>closeTime(c,ltf)<=closeTime(trigger,ltf));
    // ATR stop padding needs a complete pre-TBS volatility window. Include
    // 15 earlier LTF bars so the final 14 true ranges each have a prior close.
    const ltfHistory=[...ltfBars.slice(Math.max(0,afterStart-15),afterStart),...after];
    const ltfEvidence=detectCRTLtfEvidence({candles:evidenceCandles,side,
      anchorTimestamp:closeTime(tbs,ltf),options:LTF_DETECTOR_OPTIONS});
    if(!ltfEvidence.valid){waits[ltfEvidence.reason]=(waits[ltfEvidence.reason]||0)+1;continue;}
    if(!(ltfEvidence.ltf.retestTimestamp<trigger.timestamp)){
      waits.CRT_LTF_RETEST_NOT_BEFORE_ENTRY=(waits.CRT_LTF_RETEST_NOT_BEFORE_ENTRY||0)+1;continue;
    }
    const result=evaluateCRTTbsModel1({reference:ref,sweep,tbs,model1:model,triggerCandle:trigger,
      direction:side,higherTimeframeDirection:side,referenceCandleSelected:true,
      pullbackConfirmed:ltfEvidence.ltf.retestTimestamp!==undefined,
      pointOfInterestConfirmed:ltfEvidence.ltf.entryZone?.retested===true,
      mssConfirmed:ltfEvidence.ltf.mss!==undefined&&ltfEvidence.ltf.displacement===true,
      requireOrderedLtfEvidence:true,mssTimestamp:ltfEvidence.ltf.mssTimestamp,
      displacementTimestamp:ltfEvidence.ltf.displacementTimestamp,poiRetestTimestamp:ltfEvidence.ltf.retestTimestamp,
      keyLevelType:ltfEvidence.ltf.entryZone.type,
      mode,htfTimeframe:htf,ltfTimeframe:ltf,ltfCandles:after,atrCandles:ltfHistory,
      options:{minimumRR:2.0,stopBufferAtrPeriod:14,
        stopBufferAtrMultiplier:STOP_BUFFER_ATR_MULTIPLIER}});
    if(!["BUY","SELL"].includes(result.signal)){waits[result.reason]=(waits[result.reason]||0)+1;continue;}
    const chartEntry=result.entry,stop=result.stopLoss,tp1=result.targets.tp1,tp2=result.targets.tp2,target=tp2;
    const triggerSpreadPrice=HAS_VERIFIED_SPREAD_CONVERSION&&Number.isFinite(trigger.spreadPoints)?trigger.spreadPoints*SPREAD_PRICE_PER_POINT:null;
    const entry=side==="BUY"&&triggerSpreadPrice!==null?chartEntry+triggerSpreadPrice:chartEntry;
    const risk=Math.abs(entry-stop);
    if(!(risk>0)||Math.abs(target-entry)/risk<2||(side==="BUY"?tp1<=entry:tp1>=entry)){
      waits.CRT_EXECUTABLE_RISK_OR_RR_INVALID=(waits.CRT_EXECUTABLE_RISK_OR_RR_INVALID||0)+1;continue;
    }
    if(HAS_VERIFIED_SPREAD_CONVERSION&&side==="BUY"&&!Number.isFinite(trigger.spreadPoints)){
      waits.CRT_ENTRY_SPREAD_MISSING=(waits.CRT_ENTRY_SPREAD_MISSING||0)+1;continue;
    }
    let outcome="OPEN",resultR=null,exit=null,exitTime=null,tp1Hit=false;
    const tp1R=0.5*Math.abs(tp1-entry)/risk, tp2R=0.5*Math.abs(tp2-entry)/risk;
    const futureStart=lowerBound(ltfBars,closeTime(trigger,ltf));
    const holdWindowEnd=closeTime(trigger,ltf)+(mode==="SCALPING"?24:120)*3600000;
    const periodLastOpen=TO-TF[ltf];
    const futureEnd=lowerBound(ltfBars,Math.min(holdWindowEnd,periodLastOpen+1));
    const future=ltfBars.slice(futureStart,futureEnd).filter(c=>closeTime(c,ltf)<=TO);
    if(HAS_VERIFIED_SPREAD_CONVERSION&&side==="SELL"&&future.some(c=>!Number.isFinite(c.spreadPoints))){
      waits.CRT_EXIT_SPREAD_MISSING=(waits.CRT_EXIT_SPREAD_MISSING||0)+1;continue;
    }
    for(const c of future){
      const askOffset=HAS_VERIFIED_SPREAD_CONVERSION&&Number.isFinite(c.spreadPoints)?c.spreadPoints*SPREAD_PRICE_PER_POINT:null;
      const high=side==="SELL"&&askOffset!==null?c.high+askOffset:c.high;
      const low=side==="SELL"&&askOffset!==null?c.low+askOffset:c.low;
      const initialStopHit=side==="BUY"?low<=stop:high>=stop;
      const tp1Touched=side==="BUY"?high>=tp1:low<=tp1;
      const breakevenHit=side==="BUY"?low<=entry:high>=entry;
      const tp2Touched=side==="BUY"?high>=tp2:low<=tp2;
      if(!tp1Hit){
        // Conservative intrabar ordering: if the original stop and TP1 are both
        // inside one candle, count the original stop first.
        if(initialStopHit){outcome="LOSS";resultR=-1;exit=stop;exitTime=c.timestamp;break;}
        if(tp1Touched){
          tp1Hit=true;
          // If price also crosses entry in this same candle, runner is treated
          // as breakeven-stopped; do not assume TP2 was reached first.
          if(breakevenHit){outcome="TP1_BE";resultR=tp1R;exit=entry;exitTime=c.timestamp;break;}
        }
      } else {
        // After TP1, 50% is banked and the remaining stop is at breakeven.
        // When BE and TP2 occur in the same candle, conservatively count BE first.
        if(breakevenHit){outcome="TP1_BE";resultR=tp1R;exit=entry;exitTime=c.timestamp;break;}
        if(tp2Touched){outcome="TP1_TP2";resultR=tp1R+tp2R;exit=tp2;exitTime=c.timestamp;break;}
      }
    }
    const inferredPricePoint=observedPriceDecimals>0?10**(-observedPriceDecimals):null;
    const spreadWindow=[trigger,...future.filter(c=>exitTime===null||c.timestamp<=exitTime)].map(c=>c.spreadPoints).filter(Number.isFinite);
    const maxSpreadPoints=spreadWindow.length?Math.max(...spreadWindow):null;
    const spreadCostPrice=HAS_VERIFIED_SPREAD_CONVERSION&&maxSpreadPoints!==null?maxSpreadPoints*SPREAD_PRICE_PER_POINT:null;
    const spreadCostR=HAS_VERIFIED_SPREAD_CONVERSION?0:null;
    // An open runner is NOT a completed trade. Record the TP1 partial separately,
    // leave resultR null, and exclude it from resolved-trade win-rate/expectancy.
    const partialRealizedR=tp1Hit?Number(tp1R.toFixed(3)):0;
    const netResultR=resultR!==null&&spreadCostR!==null?Number((resultR-spreadCostR).toFixed(4)):null;
    const netPartialRealizedR=spreadCostR!==null?Number((partialRealizedR-spreadCostR).toFixed(4)):null;
    if(outcome==="OPEN"&&tp1Hit){outcome="TP1_RUNNER_OPEN";resultR=null;}
    if(!used.has(key))continue;
    const plannedRR=Math.abs(target-entry)/risk;
    const auditNeeded=plannedRR>10||risk<0.25;
    const candleSnapshot=c=>({timestamp:c.timestamp,open:c.open,high:c.high,low:c.low,close:c.close,spreadPoints:c.spreadPoints});
    const auditStart=Math.max(0,lowerBound(ltfBars,tbs.timestamp)-15);
    const auditEnd=exitTime===null
      ? Math.min(ltfBars.length,lowerBound(ltfBars,closeTime(trigger,ltf)+10*TF[ltf]))
      : lowerBound(ltfBars,exitTime+1);
    const audit=auditNeeded?{
      referenceCandle:candleSnapshot(ref),sweepCandle:candleSnapshot(sweep),
      tbsCandle:candleSnapshot(tbs),model1Candle:candleSnapshot(model),
      triggerCandle:candleSnapshot(trigger),stopBuffer:result.stopBuffer||null,
      ltfCandles:ltfBars.slice(auditStart,auditEnd).map(candleSnapshot)
    }:undefined;
    trades.push({side,referenceTimestamp:ref.timestamp,sweepTimestamp:sweep.timestamp,tbsTimestamp:tbs.timestamp,
      model1Timestamp:model.timestamp,triggerTimestamp:trigger.timestamp,
      mssTimestamp:ltfEvidence.ltf.mssTimestamp,displacementTimestamp:ltfEvidence.ltf.displacementTimestamp,
      poiRetestTimestamp:ltfEvidence.ltf.retestTimestamp,poiType:ltfEvidence.ltf.entryZone.type,entry,stopLoss:stop,target,
      chartEntry,executionEntry:entry,executionModel:HAS_VERIFIED_SPREAD_CONVERSION?"BID_ASK_SPREAD_AWARE_APPROXIMATION":"BID_CHART_ONLY_PROVISIONAL",
      riskPriceUnits:Number(risk.toFixed(6)),rr:Number(plannedRR.toFixed(3)),
      inferredPricePoint,maxSpreadPoints,spreadCostPrice,spreadCostR,
      outcome,resultR:resultR===null?null:Number(resultR.toFixed(3)),netResultR,partialRealizedR,netPartialRealizedR,exit,exitTime,audit});
  }
  return {mode,timeframePair:htf+"->"+ltf,referencesChecked:refs,htfSweeps,tbsConfirmed:tbsCount,
    model1Confirmed:modelCount,breakCloseConfirmed:triggerCount,summary:summarize(trades),waitReasons:waits,
    sampleTrades:trades.slice(0,10),
    riskOutlierSamples:trades.filter(t=>(Number.isFinite(t.rr)&&t.rr>10)||(Number.isFinite(t.inferredPricePoint)&&t.riskPriceUnits<5*t.inferredPricePoint)).slice(0,30),
    trades};
}
const temp=await mkdtemp(join(tmpdir(),"crt-tbs-model1-"));
try{
  const archive=join(temp,"xauusd.zip");
  console.log("Downloading XAUUSD historical raw-spread archive.");
  const response=await fetch(ARCHIVE_URL);assert.ok(response.ok,"Archive HTTP "+response.status);
  const bytes=Buffer.from(await response.arrayBuffer());assert.ok(bytes.length>1000000,"Archive unexpectedly small");
  await writeFile(archive,bytes);
  const entries=execFileSync("unzip",["-Z1",archive],{encoding:"utf8"}).trim().split(/\r?\n/);
  function load(tf){const name=entries.find(x=>x.toLowerCase().endsWith("xauusd_"+tf+".csv"));assert.ok(name,"Missing "+tf);
    return parseCsv(execFileSync("unzip",["-p",archive,name],{encoding:"utf8",maxBuffer:256*1024*1024}));}
  const m1=load("m1"),m5=load("m5"),m15=load("m15"),h1=load("h1"),h4=aggregate(h1,4),d1=aggregate(h1,24);
  const rawBars=[...m1,...m5,...m15,...h1];
  const percentile=(a,p)=>a.length?a[Math.min(a.length-1,Math.floor((a.length-1)*p))]:null;
  const spreadStats=bars=>{
    const values=bars.map(c=>c.spreadPoints).filter(Number.isFinite).sort((a,b)=>a-b);
    return {bars:bars.length,spreadBars:values.length,missingSpreadBars:bars.length-values.length,
      zeroSpreadPct:values.length?Number((values.filter(x=>x===0).length/values.length*100).toFixed(2)):null,
      medianPoints:percentile(values,0.5),p95Points:percentile(values,0.95),
      maxPoints:values.length?values.at(-1):null};
  };
  const spreadStatsByYear=bars=>{
    const groups=new Map();
    for(const bar of bars){
      const year=new Date(bar.timestamp).getUTCFullYear();
      if(!groups.has(year))groups.set(year,[]);
      groups.get(year).push(bar);
    }
    return Object.fromEntries([...groups.entries()].sort((a,b)=>a[0]-b[0]).map(([year,items])=>[year,spreadStats(items)]));
  };
  const spreadValues=rawBars.map(c=>c.spreadPoints).filter(Number.isFinite).sort((a,b)=>a-b);
  const dataQuality={priceDecimalsObserved:observedPriceDecimals,
    observedPriceDecimalQuantum:observedPriceDecimals>0?10**(-observedPriceDecimals):null,
    pointInference:"OHLC decimal precision is not proof of the spread-point price scale; conversion remains unset until independently verified",
    spreadBars:spreadValues.length,totalRawBars:rawBars.length,
    spreadCoveragePct:rawBars.length?Number((spreadValues.length/rawBars.length*100).toFixed(2)):0,
    spreadMissingBars:rawBars.length-spreadValues.length,
    spreadDistributionNote:"The source documents frequent zero spreads on its raw-spread commission-based tier. A pooled percentile across different timeframes is not a valid encoding check; per-timeframe distributions are reported below.",
    spreadByTimeframe:{M1:spreadStats(m1),M5:spreadStats(m5),M15:spreadStats(m15),H1:spreadStats(h1)},
    spreadByTimeframeAndYear:{M1:spreadStatsByYear(m1),M5:spreadStatsByYear(m5),
      M15:spreadStatsByYear(m15),H1:spreadStatsByYear(h1)},
    pooledSpreadMedianPoints:percentile(spreadValues,0.5),pooledSpreadP95Points:percentile(spreadValues,0.95),
    pooledSpreadMaxPoints:spreadValues.length?spreadValues.at(-1):null,
    spreadPricePerPoint:HAS_VERIFIED_SPREAD_CONVERSION?SPREAD_PRICE_PER_POINT:null,
    costModel:HAS_VERIFIED_SPREAD_CONVERSION?"bid/ask spread approximation enabled; commission, slippage and swap remain unmodeled":"spread-point price conversion unknown; provisional bid-chart outcomes only, no net performance reported"};
  for(const [name,bars] of [["M1",m1],["M5",m5],["M15",m15],["H1",h1],["H4",h4],["D1",d1]])
    console.log(JSON.stringify({dataset:name,candles:bars.length,from:bars[0]?new Date(bars[0].timestamp).toISOString():null,to:bars.at(-1)?new Date(bars.at(-1).timestamp).toISOString():null}));
  const pairs=[
    {mode:"INTRADAY",htf:"D1",ltf:"H1",htfBars:d1,ltfBars:h1},
    {mode:"INTRADAY",htf:"D1",ltf:"H4",htfBars:d1,ltfBars:h4},
    {mode:"INTRADAY",htf:"H4",ltf:"M15",htfBars:h4,ltfBars:m15},
    {mode:"INTRADAY",htf:"H4",ltf:"H1",htfBars:h4,ltfBars:h1},
    // Match the current CRT engine validator: H1→M5 is SCALPING; M15→M1 is SCALPING.
    {mode:"SCALPING",htf:"H1",ltf:"M5",htfBars:h1,ltfBars:m5},
    {mode:"SCALPING",htf:"M15",ltf:"M1",htfBars:m15,ltfBars:m1}
  ];
  const results=pairs.map(runPair);
  const report={report:"CRT PDF TBS Model #1 XAUUSD historical replay",period:{from:new Date(FROM).toISOString(),to:new Date(TO).toISOString(),barCloseBoundaryEnforced:true},dataQuality,
    dataset:"sepaulresearch XAUUSD raw-spread multi-timeframe archive",source:ARCHIVE_URL,
    caveats:["External OTC history, not user's broker feed.","Bid OHLC is the source chart. BUY entries are adjusted to ask and SELL exits to ask only with an explicit verified spread conversion. Without it, outcomes are provisional bid-chart results and net performance is withheld. Commission, slippage and swap remain unmodeled.",
      "Every confirmation and exit candle must close within the requested test period; post-period bars cannot resolve trades.",
      "Historical MSS, displacement, and FVG/OB retest evidence must occur after the LTF TBS candle and in MSS -> displacement -> retest order; the completed POI retest must be strictly before the entry candle. The detector remains heuristic and requires source/video validation.","A same-candle stop and target is conservatively a stop-first loss.","Open runners remain unresolved; TP1 partials on those trades are reported separately and excluded from resolved-trade win rate and expectancy.","HTF Candle 2 is now strictly the immediately following completed HTF candle; later candles cannot substitute as Candle 2.","The LTF detector uses explicit pivot and displacement heuristics; its parameter values must be validated against the source videos before performance results can be treated as strategy validation.","No live trading or broker execution."],
    ltfDetector:{options:LTF_DETECTOR_OPTIONS,configured:Object.values(LTF_DETECTOR_OPTIONS).every(Number.isFinite),
      requirement:"Explicit pivotLeft, pivotRight and minimumDisplacementBodyRatio are required; missing settings produce WAIT, never an assumed pass."},
    stopBufferAudit:{method:"SMA ATR of true range from the last 14 completed LTF candles through the TBS candle",period:14,
      multiplier:STOP_BUFFER_ATR_MULTIPLIER,baseline:STOP_BUFFER_ATR_MULTIPLIER===0,
      note:"Positive values place the stop beyond the TBS extreme; candidate values are sensitivity tests, not an approved production setting."},
    assumptions:{tbs:"First lower-timeframe candle after HTF sweep close that trades through CRT boundary and closes back inside.",model1:"First later directional candle whose body exceeds each wick.",entry:"First later completed candle close beyond Model #1 high/low.",stop:"TBS extreme.",tp1:"Close 50% at CRT equilibrium.",tp2:"Close remaining 50% at opposite CRT boundary after moving runner stop to breakeven.",outcomeModel:"TP1 partial then breakeven runner; conservative stop-first for same-candle ambiguity.",minimumRR:"2.0R minimum to TP2.",maxHold:"24h for SCALPING, 5 days for INTRADAY."},
    results:results.map(r=>({...r,tradeLedger:r.trades}))};
  await writeFile(join(process.cwd(),"crt-tbs-model1-report.json"),JSON.stringify(report,null,2)+String.fromCharCode(10));
  console.log("CRT_TBS_MODEL1_REPORT "+JSON.stringify(report));
}finally{await rm(temp,{recursive:true,force:true});}
