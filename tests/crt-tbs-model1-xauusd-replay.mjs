import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { evaluateCRTTbsModel1 } = require("../crt-tbs-model1.js");
const { resolveCrtTbsTrade } = require("../crt-tbs-replay-outcomes.js");
const ARCHIVE_URL = "https://raw.githubusercontent.com/sepaulresearch/market-datasets/main/data/xauusd/xauusd_raw_spread_multitf.zip";
const FROM = Date.parse(process.env.CRT_BACKTEST_FROM || "2025-01-01T00:00:00Z");
const TO = Date.parse(process.env.CRT_BACKTEST_TO || "2026-01-01T00:00:00Z");
assert.ok(Number.isFinite(FROM) && Number.isFinite(TO) && TO > FROM);
const SPREAD_PRICE_PER_POINT=Number(process.env.CRT_SPREAD_PRICE_PER_POINT);
const HAS_VERIFIED_SPREAD_CONVERSION=Number.isFinite(SPREAD_PRICE_PER_POINT)&&SPREAD_PRICE_PER_POINT>0;
const ANNOTATION_PATH=process.env.CRT_TBS_CONTEXT_ANNOTATIONS || new URL("../data/crt-tbs-context-annotations.example.json", import.meta.url);
const VALID_TFS=new Set(["M1","M5","M15","H1","H4","D1"]);
const VALID_POIS=new Set(["OB","FVG","OHP","OLP"]);
function loadContextAnnotations(){
  let parsed;
  try { parsed=JSON.parse(require("node:fs").readFileSync(ANNOTATION_PATH,"utf8")); }
  catch(error){ if(error.code==="ENOENT") return new Map(); throw error; }
  assert.equal(parsed.schemaVersion,1,"Unsupported CRT context annotation schemaVersion");
  assert.ok(Array.isArray(parsed.annotations),"annotations must be an array");
  const index=new Map();
  for(const [i,a] of parsed.annotations.entries()){
    assert.ok(a&&typeof a==="object","Invalid annotation "+i);
    const key=Number.isFinite(a.sweepTimestamp)&&["BUY","SELL"].includes(a.direction)
      ? String(a.sweepTimestamp)+"|"+a.direction : null;
    if(!key) continue; // Incomplete template rows are inert and remain WAIT.
    assert.ok(!index.has(key),"Duplicate context annotation key "+key);
    const evidence=a.evidence||{};
    const complete=a.review?.status==="VERIFIED" &&
      Number.isFinite(a.referenceTimestamp) && Number.isFinite(a.sweepTimestamp) &&
      ["BUY","SELL"].includes(a.direction) && VALID_TFS.has(a.htfTimeframe) &&
      VALID_TFS.has(a.ltfTimeframe) && a.referenceCandleSelected===true &&
      a.higherTimeframeDirectionAligned===true && a.pullbackConfirmed===true &&
      a.pointOfInterestConfirmed===true && VALID_POIS.has(a.pointOfInterestType) &&
      a.contextMssConfirmed===true &&
      ["referenceSelection","directionAndStructure","pullback","pointOfInterest","contextMss"]
        .every(k=>typeof evidence[k]==="string"&&evidence[k].trim().length>0) &&
      typeof a.review.reviewer==="string"&&a.review.reviewer.trim().length>0 &&
      typeof a.review.reviewedAt==="string"&&Number.isFinite(Date.parse(a.review.reviewedAt));
    index.set(key,{annotation:a,complete});
  }
  return index;
}
const CONTEXT_ANNOTATIONS=loadContextAnnotations();
const STOP_BUFFER_ATR_MULTIPLIER=Number(process.env.CRT_TBS_STOP_BUFFER_ATR_MULTIPLIER);
assert.ok(Number.isFinite(STOP_BUFFER_ATR_MULTIPLIER)&&STOP_BUFFER_ATR_MULTIPLIER>=0,
  "CRT_TBS_STOP_BUFFER_ATR_MULTIPLIER must be a non-negative number");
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
    // UTC D1 candles require all 24 contiguous hourly bars.
    if(a.length!==hours) continue;
    if(!a.every((b,i)=>b.timestamp===timestamp+i*3600000)) continue;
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
    spreadCostMode:HAS_VERIFIED_SPREAD_CONVERSION?"gross-only replay; spread costs are not deducted from these results":"gross-only replay; spread costs are not deducted from these results",
    spreadAwareTrades:spreadAwareResolved.length,
    spreadAwareWinRatePct:spreadAwareResolved.length?Number((spreadAwareWins/spreadAwareResolved.length*100).toFixed(2)):null,
    spreadAwareExpectancyR:spreadAwareResolved.length?Number((spreadAwareR/spreadAwareResolved.length).toFixed(4)):null,
    spreadAwareProfitFactor:spreadAwareResolved.length?(spreadAwareGrossLoss?Number((spreadAwareGrossWin/spreadAwareGrossLoss).toFixed(4)):spreadAwareGrossWin?null:0):null,
    spreadAwareR:spreadAwareResolved.length?Number(spreadAwareR.toFixed(3)):null};
}
function runPair({mode,htf,ltf,htfBars,ltfBars}){
  const trades=[],candidates=[],waits={};let refs=0,htfSweeps=0,tbsCount=0,modelCount=0,triggerCount=0,qualifiedContextCount=0;
  const start=htfBars.findIndex(c=>closeTime(c,htf)>=FROM);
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
    const key=String(sweep.timestamp)+"|"+side;
    if(candidates.some(c=>c.key===key))continue;
    const evidenceRecord=CONTEXT_ANNOTATIONS.get(key);
    const annotation=evidenceRecord?.annotation;
    const contextVerified=Boolean(evidenceRecord?.complete &&
      annotation.referenceTimestamp===ref.timestamp &&
      annotation.htfTimeframe===htf && annotation.ltfTimeframe===ltf);
    const candidate={key,side,referenceTimestamp:ref.timestamp,sweepTimestamp:sweep.timestamp,
      tbsTimestamp:tbs.timestamp,model1Timestamp:model.timestamp,triggerTimestamp:trigger.timestamp,
      entryCandidate:trigger.close,contextEvidenceStatus:contextVerified?"VERIFIED":
        annotation?.review?.status==="REJECTED"?"REJECTED":"WAIT",
      stage:contextVerified?"MODEL1_CONTEXT_QUALIFIED":"MODEL1_BREAK_CLOSE_CANDIDATE"};
    candidates.push(candidate);
    if(!contextVerified) {
      const reason=annotation?.review?.status==="REJECTED"?"CRT_REPLAY_CONTEXT_ANNOTATION_REJECTED":
        evidenceRecord?"CRT_REPLAY_CONTEXT_ANNOTATION_INCOMPLETE_OR_MISMATCHED":
        "CRT_REPLAY_CONTEXT_EVIDENCE_UNAVAILABLE";
      waits[reason]=(waits[reason]||0)+1;
      continue;
    }

    // Context must be human-verified before the source-aligned evaluator can
    // approve a signal. OHLC structure alone never promotes a candidate.
    const ltfEvidence=after.filter(c=>c.timestamp<=trigger.timestamp);
    const evaluated=evaluateCRTTbsModel1({
      reference:ref,sweep,tbs,model1,triggerCandle:trigger,direction:side,
      mode,htfTimeframe:htf,ltfTimeframe:ltf,
      higherTimeframeDirection:annotation.higherTimeframeDirectionAligned?side:null,
      referenceCandleSelected:annotation.referenceCandleSelected,
      pullbackConfirmed:annotation.pullbackConfirmed,
      pointOfInterestConfirmed:annotation.pointOfInterestConfirmed,
      mssConfirmed:annotation.contextMssConfirmed,
      keyLevelType:annotation.pointOfInterestType,
      sweepCloseTimestamp:closeTime(sweep,htf),
      ltfCandles:ltfEvidence,
      atrCandles:ltfBars.filter(c=>c.timestamp<=tbs.timestamp),
      options:{minimumRR:2,stopBufferAtrMultiplier:STOP_BUFFER_ATR_MULTIPLIER,stopBufferAtrPeriod:14}
    });
    if(!["BUY","SELL"].includes(evaluated.signal)) {
      waits[evaluated.reason||"CRT_TBS_EVALUATOR_WAIT"]=(waits[evaluated.reason||"CRT_TBS_EVALUATOR_WAIT"]||0)+1;
      candidate.evaluatorStatus="WAIT";
      candidate.evaluatorReason=evaluated.reason||"CRT_TBS_EVALUATOR_WAIT";
      continue;
    }
    qualifiedContextCount++;
    const outcome=resolveCrtTbsTrade(evaluated,ltfBars,{
      mode,triggerTimestamp:trigger.timestamp,endTimestamp:TO,
      timeframeMs:TF[ltf]
    });
    trades.push({
      key,mode,timeframePair:htf+"->"+ltf,direction:side,
      referenceTimestamp:ref.timestamp,sweepTimestamp:sweep.timestamp,
      tbsTimestamp:tbs.timestamp,model1Timestamp:model.timestamp,
      triggerTimestamp:trigger.timestamp,entry:evaluated.entry,
      stopLoss:evaluated.stopLoss,tp1:evaluated.targets.tp1,tp2:evaluated.targets.tp2,
      rr:evaluated.rr,riskPriceUnits:Math.abs(evaluated.entry-evaluated.stopLoss),
      stopBuffer:evaluated.stopBuffer,contextEvidenceStatus:"VERIFIED",
      resultR:outcome.resultR,partialRealizedR:outcome.partialRealizedR||0,
      outcomeStatus:outcome.status,exitTimestamp:outcome.exitTimestamp??null,
      exitPrice:outcome.exitPrice??null,tp1Hit:outcome.tp1Hit===true,
      outcomeRule:outcome.outcomeRule||"CHRONOLOGICAL_CANDLE_REPLAY"
    });
    candidate.evaluatorStatus=evaluated.signal;
    candidate.evaluatorReason=evaluated.reason;
    candidate.tradeStatus=outcome.status;
  }
  return {mode,timeframePair:htf+"->"+ltf,referencesChecked:refs,
    htfSweepCandidates:htfSweeps,tbsCandidates:tbsCount,model1Candidates:modelCount,
    breakoutCloseCandidates:triggerCount,finalQualifiedSignals:qualifiedContextCount,tradeLedgerSignals:trades.length,
    summary:summarize(trades),waitReasons:waits,sampleCandidates:candidates.slice(0,20),candidates,trades};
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
  const m1=load("m1"),m5=load("m5"),m15=load("m15"),h1=load("h1"),h4=aggregate(h1,4);
  // Do not synthesize D1 from UTC buckets: the archive has no native D1
  // series or verified broker market-day boundary/session timezone.
  const d1=[];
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
    spreadPricePerPointConfigured:HAS_VERIFIED_SPREAD_CONVERSION?SPREAD_PRICE_PER_POINT:null,
    costModel:"gross-only outcomes; spread, commission, slippage and swap are not deducted. A configured spread conversion is recorded for audit but is not yet applied to fills."};
  for(const [name,bars] of [["M1",m1],["M5",m5],["M15",m15],["H1",h1],["H4",h4]])
    console.log(JSON.stringify({dataset:name,candles:bars.length,from:bars[0]?new Date(bars[0].timestamp).toISOString():null,to:bars.at(-1)?new Date(bars.at(-1).timestamp).toISOString():null}));
  const pairs=[
    {mode:"INTRADAY",htf:"H4",ltf:"M15",htfBars:h4,ltfBars:m15},
    {mode:"INTRADAY",htf:"H4",ltf:"H1",htfBars:h4,ltfBars:h1},
    // Match the current CRT engine validator: H1→M5 is SCALPING; M15→M1 is SCALPING.
    {mode:"SCALPING",htf:"H1",ltf:"M5",htfBars:h1,ltfBars:m5},
    {mode:"SCALPING",htf:"M15",ltf:"M1",htfBars:m15,ltfBars:m1}
  ];
  const results=pairs.map(runPair);
  for(const result of results){
    assert.equal(result.finalQualifiedSignals,result.trades.length,
      "Every qualified CRT signal must have exactly one trade-ledger row");
    assert.equal(result.tradeLedgerSignals,result.summary.signals,
      "Trade-ledger count must match the performance summary");
  }
  const report={report:"CRT PDF TBS Model #1 XAUUSD historical replay",period:{from:new Date(FROM).toISOString(),to:new Date(TO).toISOString(),barCloseBoundaryEnforced:true},dataQuality,
    dataset:"sepaulresearch XAUUSD raw-spread multi-timeframe archive",source:ARCHIVE_URL,
    aggregation:{H4:"four contiguous UTC hourly bars",D1:"not replayed: no native D1 source or verified market-day/session boundary"},
    unsupportedTimeframePairs:[{pair:"D1->H1",reason:"native D1 candles or verified session-boundary aggregation are required"},
      {pair:"D1->H4",reason:"native D1 candles or verified session-boundary aggregation are required"}],
    caveats:["External OTC history, not user's broker feed.","Bid OHLC is the source chart. This replay reports gross outcomes only; no spread, commission, slippage or swap adjustment is applied, even if a spread conversion environment value is supplied. Net performance is withheld until execution-cost handling is implemented and verified.",
      "Every confirmation and exit candle must close within the requested test period; post-period bars cannot resolve trades.",
      "Model #1 is evaluated independently as TBS -> dominant Model #1 candle -> later completed close-break; the generic post-TBS LTF MSS/displacement/FVG/OB-retest entry method is not imposed.",
      "HTF reference-selection, direction, pullback, POI and context-MSS gates are read only from the verified annotation sidecar. Missing, rejected, incomplete or mismatched records remain WAIT. Verified candidates are passed through evaluateCRTTbsModel1 and only accepted signals enter the outcome ledger.",
      "D1 pairs are excluded rather than fabricated from UTC H1 bars because the archive does not specify the broker's daily session boundary; supply native D1 candles or a verified session timezone to test them.",
      "A same-candle stop and target is conservatively a stop-first loss. TP1 books half-position R and moves the runner stop to entry; TP2 books the remaining half.","Open runners remain unresolved; TP1 partials on those trades are reported separately and excluded from resolved-trade win rate and expectancy. Trades still open at the period boundary are not force-closed.","HTF Candle 2 is now strictly the immediately following completed HTF candle; later candles cannot substitute as Candle 2.","No live trading or broker execution."],
    replayQualification:{model1Trigger:"TBS -> first later directional dominant-body Model #1 candle -> first later completed close beyond Model #1 high/low",
      contextGates:["reference selected","HTF direction aligned","pullback confirmed","POI confirmed","context MSS confirmed"],
      contextEvidenceAvailable:CONTEXT_ANNOTATIONS.size>0,verifiedAnnotationRecords:[...CONTEXT_ANNOTATIONS.values()].filter(x=>x.complete).length,qualifiedContextCandidates:results.reduce((sum,r)=>sum+r.finalQualifiedSignals,0),annotationFile:String(ANNOTATION_PATH),policy:"Only VERIFIED annotations with explicit evidence, matching reference/sweep timestamps and matching timeframe pair qualify. Missing, rejected, incomplete or mismatched records remain WAIT."},
    contextAnnotationReviewQueue:results.flatMap(result=>result.candidates.map(candidate=>({
      referenceTimestamp:candidate.referenceTimestamp,
      sweepTimestamp:candidate.sweepTimestamp,
      direction:candidate.side,
      htfTimeframe:result.timeframePair.split("->")[0],
      ltfTimeframe:result.timeframePair.split("->")[1],
      referenceCandleSelected:null,
      higherTimeframeDirectionAligned:null,
      pullbackConfirmed:null,
      pointOfInterestConfirmed:null,
      pointOfInterestType:null,
      contextMssConfirmed:null,
      evidence:{referenceSelection:null,directionAndStructure:null,pullback:null,pointOfInterest:null,contextMss:null},
      review:{status:"UNREVIEWED",reviewer:null,reviewedAt:null,notes:null},
      structuralCandidate:{tbsTimestamp:candidate.tbsTimestamp,model1Timestamp:candidate.model1Timestamp,
        triggerTimestamp:candidate.triggerTimestamp,entryCandidate:candidate.entryCandidate},
      instruction:"Review chart evidence against the source guide. Do not fill or promote fields from OHLC sequence alone."
    }))),
    stopBufferAudit:{method:"SMA ATR of true range from the last 14 completed LTF candles through the TBS candle",period:14,
      multiplier:STOP_BUFFER_ATR_MULTIPLIER,baseline:STOP_BUFFER_ATR_MULTIPLIER===0,
      note:"Positive values place the stop beyond the TBS extreme; candidate values are sensitivity tests, not an approved production setting."},
    assumptions:{tbs:"First lower-timeframe candle after HTF sweep close that trades through CRT boundary and closes back inside.",model1:"First later directional candle whose body exceeds each wick.",entry:"First later completed candle close beyond Model #1 high/low.",stop:"TBS extreme.",tp1:"Close 50% at CRT equilibrium.",tp2:"Close remaining 50% at opposite CRT boundary after moving runner stop to breakeven.",outcomeModel:"50% TP1 realization; remaining 50% runner moves to breakeven and exits at TP2 or breakeven; stop-first on same-candle stop/target ambiguity; 24h scalping and 5-day intraday expiry only when expiry is inside the replay window.",minimumRR:"2.0R minimum to TP2.",maxHold:"24h for SCALPING, 5 days for INTRADAY."},
    results:results.map(r=>({...r,tradeLedger:r.trades}))};
  await writeFile(join(process.cwd(),"crt-tbs-model1-report.json"),JSON.stringify(report,null,2)+String.fromCharCode(10));
  console.log("CRT_TBS_MODEL1_REPORT "+JSON.stringify(report));
}finally{await rm(temp,{recursive:true,force:true});}
