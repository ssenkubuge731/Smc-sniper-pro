"use strict";
/** COMEX GC 2025 CRT TBS Model #1 replay. DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED. */
const fs=require("node:fs"),path=require("node:path");
const {evaluateCRTTbsModel1}=require("../crt-tbs-model1.js");
const {resolveCrtTbsTrade}=require("../crt-tbs-replay-outcomes.js");
const ROOT=path.resolve(__dirname,"..");
const INPUT=process.env.CRT_GC_M15_CSV||path.join(ROOT,"data/GC_2025_M15.csv");
const ANNOTATIONS=process.env.CRT_GC_CONTEXT_ANNOTATIONS||path.join(ROOT,"data/crt-gc-context-annotations.json");
const REPORT=process.env.CRT_GC_REPLAY_REPORT||path.join(ROOT,"crt-gc-2025-model1-replay.json");
const TF_MS={M15:900000,H4:14400000};
const STOP_BUFFER_ATR_MULTIPLIER=Number(process.env.CRT_GC_STOP_BUFFER_ATR_MULTIPLIER??"0");
const MINIMUM_RR=Number(process.env.CRT_GC_MINIMUM_RR??"2");
function finite(v,label){if(!Number.isFinite(v))throw new Error("Invalid "+label);}
function isAmbiguousEasternFallback(value){
 const m=/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):/.exec(value||"");
 if(!m)return false;
 const y=Number(m[1]),mo=Number(m[2]),day=Number(m[3]),hour=Number(m[4]);
 if(mo!==11||hour!==1)return false;
 const firstSunday=1+((7-new Date(Date.UTC(y,10,1)).getUTCDay())%7);
 return day===firstSunday;
}
function easternWallClockToEpoch(value){
 const [date,clock]=value.split(" "),[y,m,d]=date.split("-").map(Number),[h,min]=clock.split(":").map(Number);
 const target=Date.UTC(y,m-1,d,h,min),fmt=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
 let guess=target;
 for(let i=0;i<3;i++){const p=Object.fromEntries(fmt.formatToParts(new Date(guess)).filter(x=>x.type!=="literal").map(x=>[x.type,Number(x.value)]));guess+=target-Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute);}
 const p=Object.fromEntries(fmt.formatToParts(new Date(guess)).filter(x=>x.type!=="literal").map(x=>[x.type,Number(x.value)]));
 if(p.year!==y||p.month!==m||p.day!==d||p.hour!==h||p.minute!==min)throw new Error("Cannot resolve Eastern timestamp "+value);
 return guess;
}
function parseCsv(source){
 const lines=source.replace(/^\uFEFF/,"").trim().split(/\r?\n/);if(lines.length<2)throw new Error("GC M15 CSV is empty");
 const headers=lines.shift().split(",").map(x=>x.trim()),ix=Object.fromEntries(headers.map((h,i)=>[h,i]));
 for(const k of ["datetime_et","open","high","low","close","volume"])if(ix[k]===undefined)throw new Error("Missing GC M15 column: "+k);
 const rows=lines.map((line,n)=>{const c=line.split(",");if(c.length!==headers.length)throw new Error("Malformed CSV row "+(n+2));
 const datetime_et=c[ix.datetime_et].trim();if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(datetime_et))throw new Error("Expected YYYY-MM-DD ET timestamp: "+datetime_et);
 const r={datetime_et};for(const k of ["open","high","low","close","volume"]){r[k]=Number(c[ix[k]]);finite(r[k],k+" at "+datetime_et);}
 if(r.high<Math.max(r.open,r.close,r.low)||r.low>Math.min(r.open,r.close,r.high)||r.volume<0)throw new Error("Invalid GC OHLCV at "+datetime_et);
 r.timestamp=easternWallClockToEpoch(datetime_et);r.completed=true;r.timeframe="M15";return r;});
 for(let i=1;i<rows.length;i++)if(rows[i].timestamp<=rows[i-1].timestamp)throw new Error("Duplicate/non-chronological GC M15 timestamp");
 return rows;
}
function shiftDate(date,days){const [y,m,d]=date.split("-").map(Number);return new Date(Date.UTC(y,m-1,d+days)).toISOString().slice(0,10);}
function plusMinutes(date,minutes){const [y,m,d]=date.split("-").map(Number),dt=new Date(Date.UTC(y,m-1,d,18,minutes)),p=n=>String(n).padStart(2,"0");return dt.getUTCFullYear()+"-"+p(dt.getUTCMonth()+1)+"-"+p(dt.getUTCDate())+" "+p(dt.getUTCHours())+":"+p(dt.getUTCMinutes());}
function deriveH4(m15){
 const sessions=new Map(),skipped={partial:0,empty:0,shortenedThreeHour:0};
 for(const row of m15){const [date,clock]=row.datetime_et.split(" "),[hour,minute]=clock.split(":").map(Number);let sd,offset;
 if(hour>=18){sd=date;offset=(hour-18)*60+minute;}else if(hour<17){sd=shiftDate(date,-1);offset=(hour+6)*60+minute;}else throw new Error("Unexpected bar in 17:00-18:00 ET break: "+row.datetime_et);
 const slot=Math.floor(offset/240);if(!sessions.has(sd))sessions.set(sd,new Map());const slots=sessions.get(sd);if(!slots.has(slot))slots.set(slot,[]);slots.get(slot).push(row);}
 const h4=[];
 for(const [sd,slots] of [...sessions].sort((a,b)=>a[0].localeCompare(b[0]))){const max=Math.max(...slots.keys());for(let slot=0;slot<=max;slot++){const g=slots.get(slot)||[];if(!g.length){skipped.empty++;continue;}
 if(g.length!==16){if(slot===5&&g.length===12)skipped.shortenedThreeHour++;else skipped.partial++;continue;}
 const expected=Array.from({length:16},(_,i)=>plusMinutes(sd,slot*240+i*15));if(!g.every((b,i)=>b.datetime_et===expected[i]))throw new Error("Non-contiguous M15 window "+expected[0]);
 h4.push({datetime_et:expected[0],timestamp:easternWallClockToEpoch(expected[0]),open:g[0].open,high:Math.max(...g.map(x=>x.high)),low:Math.min(...g.map(x=>x.low)),close:g[15].close,volume:g.reduce((s,x)=>s+x.volume,0),completed:true,timeframe:"H4"});}}
 return {h4,skipped};
}
function lowerBound(a,t){let l=0,h=a.length;while(l<h){const m=(l+h)>>>1;if(a[m].timestamp<t)l=m+1;else h=m;}return l;}
function dominant(c){const b=Math.abs(c.close-c.open);return b>c.high-Math.max(c.open,c.close)&&b>Math.min(c.open,c.close)-c.low;}
function loadAnnotations(file){
 let data;try{data=JSON.parse(fs.readFileSync(file,"utf8"));}catch(e){if(e.code==="ENOENT")return new Map();throw e;}
 if(data.schemaVersion!==1||!Array.isArray(data.annotations))throw new Error("Annotation file must use schemaVersion 1 and annotations[]");
 const map=new Map();for(const a of data.annotations){if(!a||!Number.isFinite(a.sweepTimestamp)||!["BUY","SELL"].includes(a.direction))continue;const key=a.sweepTimestamp+"|"+a.direction;if(map.has(key))throw new Error("Duplicate annotation "+key);
 const ev=a.evidence||{},complete=a.review?.status==="VERIFIED"&&Number.isFinite(a.referenceTimestamp)&&a.htfTimeframe==="H4"&&a.ltfTimeframe==="M15"&&a.referenceCandleSelected===true&&a.higherTimeframeDirectionAligned===true&&a.pullbackConfirmed===true&&a.pointOfInterestConfirmed===true&&["OB","FVG","OHP","OLP"].includes(a.pointOfInterestType)&&a.contextMssConfirmed===true&&["referenceSelection","directionAndStructure","pullback","pointOfInterest","contextMss"].every(k=>typeof ev[k]==="string"&&ev[k].trim())&&typeof a.review.reviewer==="string"&&a.review.reviewer.trim()&&Number.isFinite(Date.parse(a.review.reviewedAt));
 map.set(key,{annotation:a,complete});}return map;
}
function scanCandidates(h4,m15,annotations){
 const candidates=[],trades=[],waits={};const wait=k=>waits[k]=(waits[k]||0)+1;let sweeps=0,tbsN=0,models=0,triggers=0,riskQualified=0,riskRejected=0;
 for(let i=0;i<h4.length-1;i++){const ref=h4[i],sweep=h4[i+1];if(sweep.timestamp-ref.timestamp!==TF_MS.H4){wait("H4_SEQUENCE_GAP");continue;}const buy=sweep.low<ref.low&&sweep.close>ref.low&&sweep.close<ref.high,sell=sweep.high>ref.high&&sweep.close<ref.high&&sweep.close>ref.low;if(buy===sell)continue;
 const side=buy?"BUY":"SELL";sweeps++;const sweepClose=sweep.timestamp+TF_MS.H4,after=m15.slice(lowerBound(m15,sweepClose),lowerBound(m15,sweepClose+6*3600000));
 const isTbs=c=>side==="BUY"?c.low<ref.low&&c.close>ref.low&&c.close<ref.high:c.high>ref.high&&c.close<ref.high&&c.close>ref.low;
 const tbs=after.find(isTbs);if(!tbs){wait("TBS_NOT_FOUND");continue;}tbsN++;
 const model=after.find(c=>c.timestamp>tbs.timestamp&&dominant(c)&&(side==="BUY"?c.close>c.open:c.close<c.open));if(!model){wait("MODEL1_NOT_FOUND");continue;}models++;
 const trigger=after.find(c=>c.timestamp>model.timestamp&&(side==="BUY"?c.close>model.high:c.close<model.low));if(!trigger){wait("MODEL1_BREAK_CLOSE_NOT_FOUND");continue;}triggers++;
 const key=sweep.timestamp+"|"+side,record=annotations.get(key),a=record?.annotation,verified=Boolean(record?.complete&&a.referenceTimestamp===ref.timestamp);
 const entry=trigger.close,stopLoss=side==="BUY"?tbs.low-0:tbs.high+0,risk=Math.abs(entry-stopLoss),tp1=(ref.high+ref.low)/2,tp2=side==="BUY"?ref.high:ref.low;
 let preflightReason=null,preEntryStopBreach=null;
 if(!(risk>0)||(side==="BUY"?stopLoss>=entry:stopLoss<=entry))preflightReason="CRT_TBS_INVALID_STOP_GEOMETRY";
 if(!preflightReason){preEntryStopBreach=after.find(c=>c.timestamp>tbs.timestamp&&c.timestamp<trigger.timestamp&&(side==="BUY"?c.low<=stopLoss:c.high>=stopLoss));if(preEntryStopBreach)preflightReason="CRT_TBS_STOP_BREACHED_BEFORE_ENTRY";}
 if(!preflightReason&&!(side==="BUY"?tp1>entry&&tp2>entry:tp1<entry&&tp2<entry))preflightReason="CRT_TBS_TARGETS_NOT_AHEAD";
 const rr=risk>0?Math.abs(tp2-entry)/risk:null;
 if(!preflightReason&&rr<MINIMUM_RR)preflightReason="CRT_TBS_MINIMUM_RR_NOT_MET";
 const candidate={direction:side,referenceTimestamp:ref.timestamp,sweepTimestamp:sweep.timestamp,tbsTimestamp:tbs.timestamp,model1Timestamp:model.timestamp,triggerTimestamp:trigger.timestamp,entryCandidate:entry,stopCandidate:stopLoss,tp1Candidate:tp1,tp2Candidate:tp2,rrCandidate:rr,preflightStatus:preflightReason?"REJECTED":"PASS",preflightReason,contextEvidenceStatus:preflightReason?"NOT_REQUIRED_RISK_REJECTED":verified?"VERIFIED":a?.review?.status==="REJECTED"?"REJECTED":"WAIT"};candidates.push(candidate);
 if(preflightReason){riskRejected++;wait(preflightReason);continue;}riskQualified++;
 if(!verified){wait(a?.review?.status==="REJECTED"?"CONTEXT_ANNOTATION_REJECTED":record?"CONTEXT_ANNOTATION_INCOMPLETE_OR_MISMATCHED":"CONTEXT_EVIDENCE_UNAVAILABLE");continue;}
 const ltf=after.filter(c=>c.timestamp<=trigger.timestamp),evaluated=evaluateCRTTbsModel1({reference:ref,sweep,tbs,model1:model,triggerCandle:trigger,direction:side,mode:"INTRADAY",htfTimeframe:"H4",ltfTimeframe:"M15",higherTimeframeDirection:a.higherTimeframeDirectionAligned?side:null,referenceCandleSelected:a.referenceCandleSelected,pullbackConfirmed:a.pullbackConfirmed,pointOfInterestConfirmed:a.pointOfInterestConfirmed,mssConfirmed:a.contextMssConfirmed,keyLevelType:a.pointOfInterestType,sweepCloseTimestamp:sweepClose,ltfCandles:ltf,atrCandles:m15.filter(c=>c.timestamp<=tbs.timestamp),options:{minimumRR:MINIMUM_RR,stopBufferAtrMultiplier:STOP_BUFFER_ATR_MULTIPLIER,stopBufferAtrPeriod:14}});
 candidate.evaluatorStatus=evaluated.signal;candidate.evaluatorReason=evaluated.reason||null;if(!["BUY","SELL"].includes(evaluated.signal)){wait(evaluated.reason||"MODEL1_EVALUATOR_WAIT");continue;}
 const outcome=resolveCrtTbsTrade(evaluated,m15,{mode:"INTRADAY",triggerTimestamp:trigger.timestamp,endTimestamp:Date.UTC(2026,0,1),timeframeMs:TF_MS.M15});candidate.tradeStatus=outcome.status;
 trades.push({direction:side,referenceTimestamp:ref.timestamp,sweepTimestamp:sweep.timestamp,tbsTimestamp:tbs.timestamp,model1Timestamp:model.timestamp,triggerTimestamp:trigger.timestamp,entry:evaluated.entry,stopLoss:evaluated.stopLoss,tp1:evaluated.targets.tp1,tp2:evaluated.targets.tp2,rr:evaluated.rr,contextEvidenceStatus:"VERIFIED",outcomeStatus:outcome.status,resultR:outcome.resultR,partialRealizedR:outcome.partialRealizedR||0,exitTimestamp:outcome.exitTimestamp??null,exitPrice:outcome.exitPrice??null});}
 return {counts:{htfSweepCandidates:sweeps,tbsCandidates:tbsN,model1Candidates:models,breakoutCloseCandidates:triggers,humanVerifiedCandidates:candidates.filter(c=>c.contextEvidenceStatus==="VERIFIED").length,riskQualifiedCandidates:riskQualified,preflightRejectedCandidates:riskRejected,trades:trades.length},waitReasons:waits,candidates,trades};
}
function summarize(trades){const done=trades.filter(t=>Number.isFinite(t.resultR)),wins=done.filter(t=>t.resultR>0).length,losses=done.length-wins,gw=done.filter(t=>t.resultR>0).reduce((s,t)=>s+t.resultR,0),gl=Math.abs(done.filter(t=>t.resultR<0).reduce((s,t)=>s+t.resultR,0));return {resolvedTrades:done.length,openTrades:trades.length-done.length,wins,losses,winRatePct:done.length?Number((wins/done.length*100).toFixed(2)):null,expectancyR:done.length?Number((done.reduce((s,t)=>s+t.resultR,0)/done.length).toFixed(4)):null,profitFactor:done.length?(gl?Number((gw/gl).toFixed(4)):gw?null:0):null,grossOnly:true,costsDeducted:false};}
function main(){
 if(!Number.isFinite(MINIMUM_RR)||MINIMUM_RR<0||!Number.isFinite(STOP_BUFFER_ATR_MULTIPLIER)||STOP_BUFFER_ATR_MULTIPLIER<0)throw new Error("Replay risk settings must be non-negative numbers");
 const m15=parseCsv(fs.readFileSync(INPUT,"utf8")),{h4,skipped}=deriveH4(m15),annotations=loadAnnotations(ANNOTATIONS),scan=scanCandidates(h4,m15,annotations);
 const report={report:"COMEX GC 2025 CRT TBS Model #1 replay",market:"COMEX Gold futures GC (not XAUUSD spot)",source:INPUT,timestampConvention:"America/New_York wall-clock converted with IANA timezone rules including DST",period:{start:m15[0].datetime_et,end:m15.at(-1).datetime_et},data:{m15Rows:m15.length,derivedH4Rows:h4.length,skippedH4Windows:skipped,firstH4:h4[0]?.datetime_et||null,lastH4:h4.at(-1)?.datetime_et||null},replay:{model:"Candle 1 -> immediately following H4 sweep/reclaim -> first M15 TBS -> first directional dominant-body Model #1 -> first later completed close-break",timeframePair:"H4->M15",minimumRR:MINIMUM_RR,stopBufferAtrMultiplier:STOP_BUFFER_ATR_MULTIPLIER,contextGates:["reference selected","HTF direction aligned","pullback confirmed","POI confirmed","context MSS confirmed"],annotationFile:ANNOTATIONS,annotationsLoaded:annotations.size,verifiedAnnotations:[...annotations.values()].filter(x=>x.complete).length},counts:scan.counts,waitReasons:scan.waitReasons,summary:summarize(scan.trades),candidates:scan.candidates,trades:scan.trades,limitations:["GC futures only; no XAUUSD prices are mixed in.","M15 source is not independently aligned to TradingView or certified here as official CME tick data.","H4 is derived from supplied M15 using the existing 18:00 ET anchor; partial windows are excluded.","Missing, rejected, incomplete or mismatched human context annotations remain WAIT and are not trades.","Gross-only results; spread, commissions, slippage and swap are not deducted.","DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED."]};
 fs.writeFileSync(REPORT,JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify({report:REPORT,counts:report.counts,summary:report.summary,waitReasons:report.waitReasons},null,2));
}
if(require.main===module){try{main();}catch(e){console.error("GC CRT REPLAY FAILED:",e.stack||e);process.exitCode=1;}}
module.exports={easternWallClockToEpoch,isAmbiguousEasternFallback,parseCsv,deriveH4,loadAnnotations,scanCandidates,summarize};
