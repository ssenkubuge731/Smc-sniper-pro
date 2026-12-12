"use strict";
/**
 * Additional COMEX GC CRT timeframe-route diagnostics.
 * H4->H1 uses complete H1 candles aggregated from the validated M15 source.
 * Structural candidates only: no human context verification, no trades, no
 * performance claims. DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED.
 */
const fs=require("node:fs");
const path=require("node:path");
const {parseCsv,deriveH4}=require("./crt-gc-tbs-model1-replay.cjs");
const ROOT=path.resolve(__dirname,"..");
const INPUT=process.env.CRT_GC_M15_CSV||path.join(ROOT,"data/GC_2025_M15.csv");
const REPORT=process.env.CRT_GC_MTF_REPORT||path.join(ROOT,"crt-gc-2025-mtf-diagnostics.json");
const HOUR=3600000, FOUR_HOURS=4*HOUR;
function aggregateH1(m15){
 const groups=new Map(),skipped={partial:0,empty:0};
 for(const c of m15){const start=Math.floor(c.timestamp/HOUR)*HOUR,key=String(start);
  if(!groups.has(key))groups.set(key,[]);groups.get(key).push(c);}
 const out=[];
 for(const [key,g] of [...groups].sort((a,b)=>Number(a[0])-Number(b[0]))){
  if(g.length!==4){skipped.partial++;continue;}
  const start=Number(key);
  if(g.some((c,i)=>c.timestamp!==start+i*900000)){skipped.partial++;continue;}
  out.push({timestamp:start,datetime_et:g[0].datetime_et,open:g[0].open,high:Math.max(...g.map(x=>x.high)),low:Math.min(...g.map(x=>x.low)),close:g[3].close,volume:g.reduce((s,x)=>s+x.volume,0),completed:true,timeframe:"H1"});
 }
 return {candles:out,skipped};
}
function dominant(c){const body=Math.abs(c.close-c.open);return body>c.high-Math.max(c.open,c.close)&&body>Math.min(c.open,c.close)-c.low;}
function lowerBound(a,t){let l=0,h=a.length;while(l<h){const m=(l+h)>>>1;if(a[m].timestamp<t)l=m+1;else h=m;}return l;}
function scanH4H1(h4,h1){
 const candidates=[],waitReasons={};let htfSweeps=0,tbs=0,models=0,breaks=0;
 const wait=k=>waitReasons[k]=(waitReasons[k]||0)+1;
 for(let i=0;i<h4.length-1;i++){
  const ref=h4[i],sweep=h4[i+1];
  if(sweep.timestamp-ref.timestamp!==FOUR_HOURS){wait("H4_SEQUENCE_GAP");continue;}
  const buy=sweep.low<ref.low&&sweep.close>ref.low&&sweep.close<ref.high;
  const sell=sweep.high>ref.high&&sweep.close<ref.high&&sweep.close>ref.low;
  if(buy===sell)continue;
  const direction=buy?"BUY":"SELL";htfSweeps++;
  const closeTime=sweep.timestamp+FOUR_HOURS;
  const after=h1.slice(lowerBound(h1,closeTime),lowerBound(h1,closeTime+24*HOUR));
  const isTbs=c=>direction==="BUY"?c.low<ref.low&&c.close>ref.low&&c.close<ref.high:c.high>ref.high&&c.close<ref.high&&c.close>ref.low;
  const tbsBar=after.find(isTbs);if(!tbsBar){wait("H1_TBS_NOT_FOUND");continue;}tbs++;
  const model=after.find(c=>c.timestamp>tbsBar.timestamp&&dominant(c)&&(direction==="BUY"?c.close>c.open:c.close<c.open));
  if(!model){wait("H1_MODEL1_NOT_FOUND");continue;}models++;
  const trigger=after.find(c=>c.timestamp>model.timestamp&&(direction==="BUY"?c.close>model.high:c.close<model.low));
  if(!trigger){wait("H1_BREAK_CLOSE_NOT_FOUND");continue;}breaks++;
  candidates.push({direction,referenceTimestamp:ref.timestamp,sweepTimestamp:sweep.timestamp,sweepCloseTimestamp:closeTime,tbsTimestamp:tbsBar.timestamp,model1Timestamp:model.timestamp,triggerTimestamp:trigger.timestamp,entryCandidate:trigger.close,status:"WAIT_CONTEXT_VERIFICATION",contextGates:["reference selection","HTF direction alignment","pullback","POI","context MSS"],note:"Structural sequence only; not an approved trade."});
 }
 return {counts:{htfSweepCandidates:htfSweeps,tbsCandidates:tbs,model1Candidates:models,breakoutCloseCandidates:breaks,contextVerified:0,confirmedTrades:0},waitReasons,candidates};
}
function main(){
 const m15=parseCsv(fs.readFileSync(INPUT,"utf8"));
 const {h4,skipped:h4Skipped}=deriveH4(m15);
 const {candles:h1,skipped:h1Skipped}=aggregateH1(m15);
 const route=scanH4H1(h4,h1);
 const report={report:"COMEX GC 2025 CRT multi-timeframe diagnostics",market:"COMEX GC futures only",source:INPUT,route:"H4->H1",construction:{m15Rows:m15.length,h4Rows:h4.length,h1Rows:h1.length,h4Skipped,h1Skipped,h1Method:"Four contiguous M15 candles per clock-hour; incomplete/misaligned hours excluded."},counts:route.counts,waitReasons:route.waitReasons,candidates:route.candidates,performance:{winRatePct:null,expectancyR:null,profitFactor:null},limitations:["H4->H1 structural diagnostics only; no context annotations accepted and no trades resolved.","H1 is aggregated from M15 and is not an independent vendor H1 feed.","D1->H4 and D1->H1 are not included until the 18:00-17:00 ET session-day and holiday-gap rules receive dedicated validation.","M5/M1 are not inferred from M15; genuine GC M5 and M1 data are required.","Gross costs and execution are not modeled.","DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED."]};
 fs.writeFileSync(REPORT,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({report:REPORT,construction:report.construction,counts:report.counts,waitReasons:report.waitReasons},null,2));
}
if(require.main===module){try{main();}catch(e){console.error("MTF DIAGNOSTICS FAILED:",e.stack||e);process.exitCode=1;}}
module.exports={aggregateH1,scanH4H1};
