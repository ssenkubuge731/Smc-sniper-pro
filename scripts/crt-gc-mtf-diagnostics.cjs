"use strict";
/**
 * COMEX GC CRT multi-timeframe structural diagnostics.
 * H4->H1, D1->H4 and D1->H1; all derived from complete M15 source windows.
 * No context verification, trade execution, or performance claims.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED.
 */
const fs=require("node:fs"),path=require("node:path");
const {parseCsv,deriveH4,easternWallClockToEpoch}=require("./crt-gc-tbs-model1-replay.cjs");
const ROOT=path.resolve(__dirname,"..");
const INPUT=process.env.CRT_GC_M15_CSV||path.join(ROOT,"data/GC_2025_M15.csv");
const REPORT=process.env.CRT_GC_MTF_REPORT||path.join(ROOT,"crt-gc-2025-mtf-diagnostics.json");
const HOUR=3600000,DAY=24*HOUR,FOUR_HOURS=4*HOUR,BAR15=900000;
function previousDate(s){const [y,m,d]=s.split("-").map(Number);return new Date(Date.UTC(y,m-1,d-1)).toISOString().slice(0,10);}
function etStamp(date,hour,minute=0){const p=n=>String(n).padStart(2,"0");return date+" "+p(hour)+":"+p(minute);}
function aggregateH1(m15){
 const groups=new Map(),skipped={partial:0};
 for(const c of m15){const start=Math.floor(c.timestamp/HOUR)*HOUR,key=String(start);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(c);}
 const out=[];
 for(const [key,g] of [...groups].sort((a,b)=>Number(a[0])-Number(b[0]))){const start=Number(key);
  if(g.length!==4||g.some((c,i)=>c.timestamp!==start+i*BAR15)){skipped.partial++;continue;}
  out.push({timestamp:start,datetime_et:g[0].datetime_et,open:g[0].open,high:Math.max(...g.map(x=>x.high)),low:Math.min(...g.map(x=>x.low)),close:g[3].close,volume:g.reduce((s,x)=>s+x.volume,0),completed:true,timeframe:"H1"});}
 return {candles:out,skipped};
}
function aggregateD1(m15){
 const sessions=new Map(),skipped={partial:0,empty:0,shortened:0};
 for(const c of m15){const [date,clock]=c.datetime_et.split(" "),[hour]=clock.split(":").map(Number);let session;
  if(hour>=18)session=date;else if(hour<17)session=previousDate(date);else throw new Error("Unexpected M15 bar in 17:00-18:00 ET maintenance break: "+c.datetime_et);
  if(!sessions.has(session))sessions.set(session,[]);sessions.get(session).push(c);}
 const out=[];
 for(const [date,g] of [...sessions].sort((a,b)=>a[0].localeCompare(b[0]))){
  const expected=Array.from({length:92},(_,i)=>{const mins=18*60+i*15,dayOffset=Math.floor(mins/1440),minuteOfDay=mins%1440;const [y,m,d]=date.split("-").map(Number);const day=new Date(Date.UTC(y,m-1,d+dayOffset));const p=n=>String(n).padStart(2,"0");return day.toISOString().slice(0,10)+" "+p(Math.floor(minuteOfDay/60))+":"+p(minuteOfDay%60);});
  if(g.length!==92){if(g.length&&g.length<92&&g.some(c=>c.datetime_et.startsWith(date+" ")&&Number(c.datetime_et.slice(11,13))>=18))skipped.shortened++;else if(!g.length)skipped.empty++;else skipped.partial++;continue;}
  if(!g.every((c,i)=>c.datetime_et===expected[i])){skipped.partial++;continue;}
  out.push({timestamp:easternWallClockToEpoch(expected[0]),datetime_et:expected[0],open:g[0].open,high:Math.max(...g.map(x=>x.high)),low:Math.min(...g.map(x=>x.low)),close:g[91].close,volume:g.reduce((s,x)=>s+x.volume,0),completed:true,timeframe:"D1",sourceBars:92});
 }
 return {candles:out,skipped,method:"18:00 ET session open through 16:45 ET final M15 bar; requires all 92 contiguous M15 bars; incomplete/holiday-shortened sessions excluded."};
}
function lowerBound(a,t){let l=0,h=a.length;while(l<h){const m=(l+h)>>>1;if(a[m].timestamp<t)l=m+1;else h=m;}return l;}
function dominant(c){const body=Math.abs(c.close-c.open);return body>c.high-Math.max(c.open,c.close)&&body>Math.min(c.open,c.close)-c.low;}
function scanRoute(htf,ltf,{htfMs,ltfMs,htfName,ltfName}){
 const candidates=[],waitReasons={};let sweeps=0,tbs=0,models=0,breaks=0;
 const wait=k=>waitReasons[k]=(waitReasons[k]||0)+1;
 for(let i=0;i<htf.length-1;i++){const ref=htf[i],sweep=htf[i+1];if(sweep.timestamp-ref.timestamp!==htfMs){wait(htfName+"_SEQUENCE_GAP");continue;}
  const buy=sweep.low<ref.low&&sweep.close>ref.low&&sweep.close<ref.high,sell=sweep.high>ref.high&&sweep.close<ref.high&&sweep.close>ref.low;if(buy===sell)continue;
  const direction=buy?"BUY":"SELL";sweeps++;const closeTime=sweep.timestamp+htfMs,after=ltf.slice(lowerBound(ltf,closeTime),lowerBound(ltf,closeTime+DAY));
  const isTbs=c=>direction==="BUY"?c.low<ref.low&&c.close>ref.low&&c.close<ref.high:c.high>ref.high&&c.close<ref.high&&c.close>ref.low;
  const tbsBar=after.find(isTbs);if(!tbsBar){wait(ltfName+"_TBS_NOT_FOUND");continue;}tbs++;
  const model=after.find(c=>c.timestamp>tbsBar.timestamp&&dominant(c)&&(direction==="BUY"?c.close>c.open:c.close<c.open));if(!model){wait(ltfName+"_MODEL1_NOT_FOUND");continue;}models++;
  const trigger=after.find(c=>c.timestamp>model.timestamp&&(direction==="BUY"?c.close>model.high:c.close<model.low));if(!trigger){wait(ltfName+"_BREAK_CLOSE_NOT_FOUND");continue;}breaks++;
  candidates.push({direction,referenceTimestamp:ref.timestamp,sweepTimestamp:sweep.timestamp,sweepCloseTimestamp:closeTime,tbsTimestamp:tbsBar.timestamp,model1Timestamp:model.timestamp,triggerTimestamp:trigger.timestamp,entryCandidate:trigger.close,status:"WAIT_CONTEXT_VERIFICATION",contextGates:["reference selection","HTF direction alignment","pullback","POI","context MSS"],note:"Structural sequence only; not an approved trade."});
 }
 return {route:htfName+"->"+ltfName,counts:{htfSweepCandidates:sweeps,tbsCandidates:tbs,model1Candidates:models,breakoutCloseCandidates:breaks,contextVerified:0,confirmedTrades:0},waitReasons,candidates};
}
function main(){
 const m15=parseCsv(fs.readFileSync(INPUT,"utf8")),{h4,skipped:h4Skipped}=deriveH4(m15),{candles:h1,skipped:h1Skipped}=aggregateH1(m15),d1=aggregateD1(m15);
 const routes=[scanRoute(h4,h1,{htfMs:FOUR_HOURS,ltfMs:HOUR,htfName:"H4",ltfName:"H1"}),scanRoute(d1.candles,h4,{htfMs:DAY,ltfMs:FOUR_HOURS,htfName:"D1",ltfName:"H4"}),scanRoute(d1.candles,h1,{htfMs:DAY,ltfMs:HOUR,htfName:"D1",ltfName:"H1"})];
 const report={report:"COMEX GC 2025 CRT multi-timeframe structural diagnostics",market:"COMEX GC futures only",source:INPUT,construction:{m15Rows:m15.length,h4Rows:h4.length,h1Rows:h1.length,d1Rows:d1.candles.length,h4Skipped,h1Skipped,d1Skipped:d1.skipped,d1Method:d1.method,h1Method:"Four contiguous M15 candles per clock-hour; incomplete/misaligned hours excluded."},routes,performance:{winRatePct:null,expectancyR:null,profitFactor:null},limitations:["All H1/H4/D1 candles are derived from M15; no independent vendor timeframe feeds.","D1 requires a complete 18:00-16:45 ET session with 92 contiguous M15 bars; incomplete and shortened sessions excluded.","Daily consecutive-session gaps, including weekends/holidays, are rejected; no sequence bridging.","Structural candidate counts only; no human context annotations accepted and no trades resolved.","M5/M1 are not inferred from M15; genuine GC M5 and M1 history is required.","Costs and execution are not modeled.","DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED."]};
 fs.writeFileSync(REPORT,JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify({report:REPORT,construction:report.construction,routes:routes.map(({route,counts,waitReasons})=>({route,counts,waitReasons}))},null,2));
}
if(require.main===module){try{main();}catch(e){console.error("MTF DIAGNOSTICS FAILED:",e.stack||e);process.exitCode=1;}}
module.exports={aggregateH1,aggregateD1,scanRoute};
