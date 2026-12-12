"use strict";
/**
 * Full mechanical CRT confirmation and paired-stop replay for GC 2025.
 * Routes: H1->M5 and M15->M1. Research-only; no execution.
 * Candle 1 defines CRH/CRL/EQ. Candle 2 must sweep one side and close strictly
 * back inside. After its close: confirmed fractal MSS + displacement + FVG/OB
 * retest + directional close. Two stop models are evaluated independently:
 * structural swing stop and Candle-2 sweep-extreme stop.
 *
 * All thresholds below are explicit research assumptions, not claims that
 * they are canonical CRT rules. Human discretionary context is not fabricated.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED.
 */
const fs=require("node:fs");
const path=require("node:path");
const {parseCsv,easternWallClockToEpoch}=require("../crt-gc-tbs-model1-replay.cjs");
const {parseLower,aggregateH1,contiguousSegments}=require("./crt-gc-scalping-route-diagnostics.cjs");
const {classifyGcScheduledGap}=require("./crt-gc-session-calendar.cjs");
const ROOT=path.resolve(__dirname,"../..");
const FILES={M15:process.env.CRT_GC_M15_CSV||ROOT+"/data/GC_2025_M15.csv",M1:process.env.CRT_GC_M1_CSV||ROOT+"/data/GC_2025_M1.csv",M5:process.env.CRT_GC_M5_CSV||ROOT+"/data/GC_2025_M5.csv"};
const REPORT=process.env.CRT_GC_FULL_REPLAY_REPORT||ROOT+"/crt-gc-full-confirmation-replay.json";
const MIN=60000, HOUR=3600000, DAY=86400000;
const CFG={setupWindowMs:6*HOUR, pivotLeft:2,pivotRight:2, displacementBodyVsAverage:1.5, displacementBodyFraction:0.65, displacementMaxOpposingWickFraction:0.2, averageBodyLookback:10, obLookback:5, minimumRR:2, maxTradeHours:24};
function lowerBound(candles,timestamp){let lo=0,hi=candles.length;while(lo<hi){const mid=(lo+hi)>>>1;if(candles[mid].timestamp<timestamp)lo=mid+1;else hi=mid;}return lo;}
function valid(c){return c&&[c.open,c.high,c.low,c.close,c.timestamp].every(Number.isFinite)&&c.high>=Math.max(c.open,c.close,c.low)&&c.low<=Math.min(c.open,c.close,c.high);}
function dirCandle(c,side){return side==="BUY"?c.close>c.open:c.close<c.open;}
function body(c){return Math.abs(c.close-c.open);}
function pivotAt(bars,i,type){const c=bars[i];for(let j=i-CFG.pivotLeft;j<=i+CFG.pivotRight;j++){if(j===i)continue;if(type==="HIGH"&&(bars[j].high>c.high||(bars[j].high===c.high&&j<i)))return false;if(type==="LOW"&&(bars[j].low<c.low||(bars[j].low===c.low&&j<i)))return false;}return i+CFG.pivotRight<bars.length;}
function latestPivot(bars,endIndex,type){for(let i=endIndex-CFG.pivotRight;i>=CFG.pivotLeft;i--)if(pivotAt(bars,i,type))return {index:i,candle:bars[i]};return null;}
function isDisplacement(bars,i,side){const c=bars[i],prior=bars.slice(Math.max(0,i-CFG.averageBodyLookback),i);if(prior.length<5||!dirCandle(c,side))return false;const avg=prior.reduce((s,x)=>s+body(x),0)/prior.length;const range=c.high-c.low;if(!(range>0))return false;const bodyFraction=body(c)/range;const opposing=side==="BUY"?c.high-c.close:c.close-c.low;return body(c)>=avg*CFG.displacementBodyVsAverage&&bodyFraction>=CFG.displacementBodyFraction&&opposing/range<=CFG.displacementMaxOpposingWickFraction;}
function fvgAt(bars,i,side){if(i<2)return null;const a=bars[i-2],c=bars[i];if(side==="BUY"&&c.low>a.high)return {type:"FVG",low:a.high,high:c.low};if(side==="SELL"&&c.high<a.low)return {type:"FVG",low:c.high,high:a.low};return null;}
function obBefore(bars,i,side){for(let j=i-1;j>=Math.max(0,i-CFG.obLookback);j--){const c=bars[j];if(side==="BUY"?c.close<c.open:c.close>c.open)return {type:"OB",low:c.low,high:c.high,sourceIndex:j};}return null;}
function overlaps(c,z){return c.low<=z.high&&c.high>=z.low;}
function classifySweep(c1,c2){const buy=c2.low<c1.low&&c2.close>c1.low&&c2.close<c1.high;const sell=c2.high>c1.high&&c2.close<c1.high&&c2.close>c1.low;if(buy===sell)return null;return buy?"BUY":"SELL";}
function findConfirmation(c1,c2,ltf,ltfMs){
 const side=classifySweep(c1,c2);if(!side)return {status:"NO_SWEEP_RECLAIM"};
 const after=ltf.filter(c=>c.timestamp>=c2.timestamp+ (c2.timeframe==="H1"?HOUR:15*MIN));
 if(!after.length)return {status:"NO_POST_SWEEP_LTF"};
 if(after.some((c,i)=>i>0&&c.timestamp-after[i-1].timestamp!==ltfMs))return {status:"GAP_IN_SETUP_SEQUENCE"};
 const start=after[0].timestamp,end= c2.timestamp+(c2.timeframe==="H1"?HOUR:15*MIN)+CFG.setupWindowMs;
 const bars=after.filter(c=>c.timestamp<end);
 if(bars.length<CFG.pivotLeft+CFG.pivotRight+6)return {status:"INSUFFICIENT_POST_SWEEP_BARS"};
 let mss=null,disp=null,zone=null,zoneIndex=-1,lastPivot=null;
 for(let i=CFG.pivotLeft+CFG.pivotRight+3;i<bars.length;i++){
  // Confirm the pivot using completed bars strictly before the MSS candle.
  const confirmedIndex=i-CFG.pivotRight-1;
  if(confirmedIndex>=CFG.pivotLeft&&pivotAt(bars,confirmedIndex,side==="BUY"?"HIGH":"LOW"))lastPivot={index:confirmedIndex,candle:bars[confirmedIndex]};
  const pivot=lastPivot;
  if(!pivot)continue;
  const broke=side==="BUY"?bars[i].close>pivot.candle.high:bars[i].close<pivot.candle.low;
  if(!broke)continue;
  if(!isDisplacement(bars,i,side))continue;
  const fvg=fvgAt(bars,i,side),ob=obBefore(bars,i,side);
  if(!fvg&&!ob)continue;
  mss={timestamp:bars[i].timestamp,level:side==="BUY"?pivot.candle.high:pivot.candle.low,pivotTimestamp:pivot.candle.timestamp};
  disp=bars[i];zone=fvg||ob;zoneIndex=i;break;
 }
 if(!mss)return {status:"MSS_OR_DISPLACEMENT_NOT_FOUND"};
 // Prefer a true three-candle FVG when present; otherwise use last opposing OB.
 let retest=null;
 for(let i=zoneIndex+1;i<bars.length;i++){const c=bars[i];if(overlaps(c,zone)&&dirCandle(c,side)&& (side==="BUY"?c.close>zone.high:c.close<zone.low)){retest=c;break;}}
 if(!retest)return {status:"FVG_OB_RETEST_NOT_CONFIRMED",mss,displacementTimestamp:disp.timestamp,zone};
 const entry=retest.close;
 const swingBars=bars.slice(0,zoneIndex+1);
 const structuralStop=side==="BUY"?Math.min(...swingBars.map(c=>c.low)):Math.max(...swingBars.map(c=>c.high));
 const sweepStop=side==="BUY"?c2.low:c2.high;
 const crh=c1.high,crl=c1.low,eq=(crh+crl)/2,tp2=side==="BUY"?crh:crl;
 const make=(kind,stop)=>{
  const risk=Math.abs(entry-stop),rr=risk>0?Math.abs(tp2-entry)/risk:null;
  const validStop=risk>0&&(side==="BUY"?stop<entry:stop>entry);
  const tpAhead=side==="BUY"?eq>entry&&tp2>entry:eq<entry&&tp2<entry;
  return {stopModel:kind,direction:side,entry,stopLoss:stop,tp1:eq,tp2, risk,rr,preflight:validStop&&tpAhead&&rr>=CFG.minimumRR?"PASS":"REJECT",reason:!validStop?"INVALID_STOP_GEOMETRY":!tpAhead?"TARGET_NOT_AHEAD":rr<CFG.minimumRR?"MINIMUM_RR_NOT_MET":null,entryTimestamp:retest.timestamp,mssTimestamp:mss.timestamp,displacementTimestamp:disp.timestamp,retestTimestamp:retest.timestamp,poiType:zone.type,poi:{low:zone.low,high:zone.high},mssLevel:mss.level};};
 return {status:"CONFIRMED_MECHANICAL_SETUP",direction:side,mss,displacementTimestamp:disp.timestamp,retestTimestamp:retest.timestamp,poiType:zone.type,poi:{low:zone.low,high:zone.high},stops:[make("STRUCTURAL_SWING",structuralStop),make("C2_SWEEP_EXTREME",sweepStop)]};
}
function resolveTrade(trade,bars,intervalMs,hasLaterDataAfterSegment=false){
 if(trade.preflight!=="PASS")return {status:"RISK_REJECTED",resultR:null};
 const start=trade.entryTimestamp+intervalMs,deadline=trade.entryTimestamp+CFG.maxTradeHours*HOUR;
 let partial=false,realized=0,prev=trade.entryTimestamp;
 const risk=trade.risk,side=trade.direction;
 const result=(status,r,c,price,rule)=>({status,resultR:Number(r.toFixed(6)),exitTimestamp:c.timestamp,exitPrice:price,...(rule?{rule}:{})});
 const check=(c,afterClosure=false)=>{
  const stop=side==="BUY"?c.low<=trade.stopLoss:c.high>=trade.stopLoss;
  const stopGap=side==="BUY"?c.open<=trade.stopLoss:c.open>=trade.stopLoss;
  const t1=side==="BUY"?c.high>=trade.tp1:c.low<=trade.tp1;
  const t1Gap=side==="BUY"?c.open>=trade.tp1:c.open<=trade.tp1;
  const t2=side==="BUY"?c.high>=trade.tp2:c.low<=trade.tp2;
  const t2Gap=side==="BUY"?c.open>=trade.tp2:c.open<=trade.tp2;
  const be=side==="BUY"?c.low<=trade.entry:c.high>=trade.entry;
  // At reopening, adverse stop gaps fill at the first available open, never at
  // the stale stop price. Favorable target gaps receive no price improvement.
  if(!partial&&(stopGap||stop))return {done:true,out:result("STOP_LOSS",side==="BUY"?(afterClosure&&stopGap?(c.open-trade.entry)/risk:-1):(afterClosure&&stopGap?(trade.entry-c.open)/risk:-1),c,afterClosure&&stopGap?c.open:trade.stopLoss,afterClosure&&stopGap?"REOPEN_GAP_STOP_FILL":"STOP_FIRST")};
  if(!partial&&(t1Gap||t1)){partial=true;realized=0.5*Math.abs(trade.tp1-trade.entry)/risk;}
  if(partial&&be)return {done:true,out:{status:"BREAKEVEN_AFTER_TP1",resultR:Number(realized.toFixed(6)),exitTimestamp:c.timestamp,exitPrice:trade.entry,rule:"CONSERVATIVE_BE_FIRST"}};
  if(partial&&(t2Gap||t2))return {done:true,out:result("TP2",realized+0.5*Math.abs(trade.tp2-trade.entry)/risk,c,trade.tp2,afterClosure&&t2Gap?"REOPEN_GAP_TARGET":"")};
  return {done:false};
 };
 const ordered=bars.filter(x=>x.timestamp>=start&&x.timestamp<deadline).sort((a,b)=>a.timestamp-b.timestamp);
 for(const c of ordered){
  const delta=c.timestamp-prev;
  let resumed=false;
  if(delta!==intervalMs){
   const closure=classifyGcScheduledGap(prev,c.timestamp,intervalMs);
   if(!closure)return {status:"DATA_GAP_UNRESOLVED",resultR:null,partialRealizedR:realized,gapFrom:prev,gapTo:c.timestamp};
   resumed=true;
  }
  const hit=check(c,resumed);if(hit.done)return hit.out;
  prev=c.timestamp;
 }
 const last=ordered.at(-1);
 if(last&&last.timestamp+intervalMs>=deadline){const rem=side==="BUY"?(last.close-trade.entry)/risk:(trade.entry-last.close)/risk;return {status:"TIME_EXPIRY",resultR:Number((realized+(partial?0.5:1)*rem).toFixed(6)),exitTimestamp:last.timestamp,exitPrice:last.close};}
 return {status:hasLaterDataAfterSegment?"DATA_GAP_UNRESOLVED":"OPEN_AT_PERIOD_END",resultR:null,partialRealizedR:realized};
}
function newYorkSession(timestamp){
 const parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",weekday:"short",hour:"2-digit",hourCycle:"h23"}).formatToParts(new Date(timestamp));
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 const hour=Number(p.hour);
 // User-defined CRT windows: Asia 20:00-00:00 ET; London 02:00-05:00 ET.
 const session=hour>=20?"ASIA":hour>=2&&hour<5?"LONDON":"OTHER";
 return {session,weekday:p.weekday,hourET:hour};
}
function buildAttribution(setups){
 const groups=new Map();
 for(const item of setups){
  const t=newYorkSession(item.entryTimestamp);
  for(const [dimension,key] of [["session",t.session],["direction",item.direction],["weekday",t.weekday],["session_direction",t.session+"_"+item.direction]]){
   const id=dimension+":"+key;
   if(!groups.has(id))groups.set(id,{dimension,key,items:[]});
   groups.get(id).items.push(item);
  }
 }
 return [...groups.values()].map(g=>({dimension:g.dimension,key:g.key,...summarize(g.items)})).sort((a,b)=>a.dimension.localeCompare(b.dimension)||a.key.localeCompare(b.key));
}
function summarize(items){const resolved=items.filter(x=>Number.isFinite(x.outcome?.resultR)),wins=resolved.filter(x=>x.outcome.resultR>0),losses=resolved.filter(x=>x.outcome.resultR<0),grossWin=wins.reduce((s,x)=>s+x.outcome.resultR,0),grossLoss=Math.abs(losses.reduce((s,x)=>s+x.outcome.resultR,0)),outcomeStatuses={};for(const x of items)outcomeStatuses[x.outcome.status]=(outcomeStatuses[x.outcome.status]||0)+1;const riskQualified=items.filter(x=>x.preflight==="PASS").length;return {setups:items.length,riskQualified,riskRejected:items.length-riskQualified,resolved:resolved.length,unresolved:items.length-resolved.length,outcomeStatuses,wins:wins.length,losses:losses.length,winRatePct:resolved.length?Number((wins.length/resolved.length*100).toFixed(2)):null,expectancyR:resolved.length?Number((resolved.reduce((s,x)=>s+x.outcome.resultR,0)/resolved.length).toFixed(4)):null,profitFactor:resolved.length?(grossLoss?Number((grossWin/grossLoss).toFixed(4)):grossWin?null:0):null,grossOnly:true,costsDeducted:false,metricsUseResolvedTradesOnly:true};}
function replayRoute(htf,ltf,htfMs,ltfMs,name){
 const segments=contiguousSegments(ltf,ltfMs),setups=[],counts={sweepReclaims:0,mssDisplacement:0,poiRetests:0,confirmedSetups:0,sequenceGaps:0};
 for(let i=0;i<htf.length-1;i++){const c1=htf[i],c2=htf[i+1];if(c2.timestamp-c1.timestamp!==htfMs)continue;const side=classifySweep(c1,c2);if(!side)continue;counts.sweepReclaims++;
  const close=c2.timestamp+htfMs;const seg=segments.find(s=>s.some(c=>c.timestamp>=close));if(!seg||!seg.some(c=>c.timestamp===close))continue;
  const later=seg.filter(c=>c.timestamp>=close&&c.timestamp<close+CFG.setupWindowMs);
  if(!later.length)continue;
  const conf=findConfirmation(c1,c2,later,ltfMs);
  if(conf.status==="GAP_IN_SETUP_SEQUENCE"){counts.sequenceGaps++;continue;}
  if(conf.mss)counts.mssDisplacement++;
  if(conf.retestTimestamp)counts.poiRetests++;
  if(conf.status!=="CONFIRMED_MECHANICAL_SETUP")continue;
  counts.confirmedSetups++;
  for(const stop of conf.stops){const futureStart=lowerBound(ltf,stop.entryTimestamp+ltfMs),futureEnd=lowerBound(ltf,stop.entryTimestamp+CFG.maxTradeHours*HOUR),futureBars=ltf.slice(futureStart,futureEnd);const outcome=resolveTrade(stop,futureBars,ltfMs,false);setups.push({route:name,c1Timestamp:c1.timestamp,c2Timestamp:c2.timestamp,...stop,outcome});}
 }
 return {route:name,counts,stopModelSummaries:{structuralSwing:summarize(setups.filter(x=>x.stopModel==="STRUCTURAL_SWING")),c2SweepExtreme:summarize(setups.filter(x=>x.stopModel==="C2_SWEEP_EXTREME"))},sessionAttribution:{structuralSwing:buildAttribution(setups.filter(x=>x.stopModel==="STRUCTURAL_SWING")),c2SweepExtreme:buildAttribution(setups.filter(x=>x.stopModel==="C2_SWEEP_EXTREME"))},setups};
}
function main(){
 const m15=parseCsv(fs.readFileSync(FILES.M15,"utf8")),m1=parseLower(FILES.M1,"M1"),m5=parseLower(FILES.M5,"M5"),h1=aggregateH1(m15);
 const routes=[replayRoute(h1.candles,m5.candles,HOUR,5*MIN,"H1->M5"),replayRoute(m15,m1.candles,15*MIN,MIN,"M15->M1")];
 const report={status:"MECHANICAL_CONFIRMATION_REPLAY_RESEARCH_ONLY",market:"COMEX GC continuous front-month, provider-described roll-adjusted",period:process.env.CRT_GC_PERIOD_LABEL||"unspecified period",sourceRows:{M15:m15.length,H1:h1.candles.length,M5:m5.candles.length,M1:m1.candles.length},settings:CFG,routes,limitations:["Mechanical HTF context is limited to Candle-1 range plus immediately following Candle-2 sweep/reclaim; no discretionary weekly/daily bias is fabricated.","MSS uses a confirmed 2-left/2-right fractal swing; displacement thresholds and POI selection are explicit research assumptions, not universally canonical CRT definitions.","A three-candle FVG is preferred; otherwise the last opposing candle within five bars is used as OB. Retest candle must overlap and close back in trade direction.","One setup per HTF Candle-1/Candle-2 pair; first qualifying MSS/displacement/POI retest only. Six-hour setup window.","Two stop models are evaluated independently: lowest/highest post-sweep-to-displacement swing and C2 sweep extreme. Both require at least 2R to opposite C1 boundary.","Outcome replay crosses daily maintenance and weekend gaps plus only the listed 2025 GC holiday dates. For 2026 holdout data, holiday and shortened-session closures are not encoded and remain unresolved; no bars are interpolated. It resumes on the first available bar, tests reopening OHLC, fills adverse stop gaps at the reopening open, gives no favorable target price improvement, and keeps unknown gaps unresolved. Stop-first intrabar ambiguity and 50% at equilibrium then 50% at opposite C1 boundary remain; no interpolation.","Win rate, expectancy and profit factor are calculated only from resolved trades; large unresolved samples create selection bias and these are not validated strategy-performance estimates.","Gross-only: spread, commissions, slippage and roll effects are not deducted. Holiday dates use a conservative date-level calendar, not a complete official holiday-hours schedule; verify each reopening time against the exchange calendar before treating outcomes as execution-realistic. Provider series is described as roll-adjusted and is not independently certified as raw-contract execution prices.","No broker orders, no live trading, no merge or deployment. DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED."]};
 fs.writeFileSync(REPORT,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({report:REPORT,sourceRows:report.sourceRows,routes:routes.map(r=>({route:r.route,counts:r.counts,stopModelSummaries:r.stopModelSummaries}))},null,2));
}
if(require.main===module){try{main();}catch(e){console.error("CRT FULL CONFIRMATION REPLAY FAILED:",e.stack||e);process.exitCode=1;}}
module.exports={CFG,classifySweep,pivotAt,latestPivot,isDisplacement,fvgAt,obBefore,findConfirmation,resolveTrade,summarize,newYorkSession,buildAttribution,replayRoute,lowerBound};
