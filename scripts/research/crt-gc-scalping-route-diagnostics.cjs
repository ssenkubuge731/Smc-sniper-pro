"use strict";
/**
 * Research-only GC scalping route diagnostics: H1->M5 and M15->M1.
 * Uses genuine provider M1/M5 files and M15-derived H1; does not infer M1/M5.
 * Structural TBS/Model#1 counts only. Context verification and LTF confirmation are NOT IMPLEMENTED here.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED.
 */
const fs=require("node:fs");
const {parseCsv,easternWallClockToEpoch}=require("../crt-gc-tbs-model1-replay.cjs");
const ROOT=require("node:path").resolve(__dirname,"../..");
const M15_FILE=process.env.CRT_GC_M15_CSV||ROOT+"/data/GC_2025_M15.csv";
const M1_FILE=process.env.CRT_GC_M1_CSV||ROOT+"/data/GC_2025_M1.csv";
const M5_FILE=process.env.CRT_GC_M5_CSV||ROOT+"/data/GC_2025_M5.csv";
const REPORT=process.env.CRT_GC_SCALPING_REPORT||ROOT+"/crt-gc-scalping-route-diagnostics.json";
const MINUTE=60000;
function parseLower(file,tf){
 const lines=fs.readFileSync(file,"utf8").replace(/^\uFEFF/,"").trim().split(/\r?\n/);
 const headers=lines.shift().split(",").map(x=>x.trim().toLowerCase());
 const ix=Object.fromEntries(headers.map((x,i)=>[x,i]));
 const tk=["datetime_et","datetime","timestamp","date"].find(k=>ix[k]!==undefined);
 if(!tk||!["open","high","low","close"].every(k=>ix[k]!==undefined))throw Error(tf+" CSV missing timestamp/OHLC columns");
 const out=[];let malformed=0,ambiguousDstRows=0;
 for(let n=0;n<lines.length;n++){
  if(!lines[n].trim())continue;
  const c=lines[n].split(","),stamp=(c[ix[tk]]||"").trim();
  const m=/^(\\d{4})-(\\d{2})-(\\d{2})[ T](\\d{2}):(\\d{2})/.exec(stamp);
  if(!m){malformed++;continue;}
  if(m[1]==="2025"&&m[2]==="11"&&m[3]==="02"&&m[4]==="01"){ambiguousDstRows++;continue;}
  const vals={};for(const k of ["open","high","low","close","volume"])if(ix[k]!==undefined)vals[k]=Number(c[ix[k]]);
  if(!["open","high","low","close"].every(k=>Number.isFinite(vals[k]))||(vals.volume!==undefined&&!Number.isFinite(vals.volume))){malformed++;continue;}
  if(vals.high<Math.max(vals.open,vals.close,vals.low)||vals.low>Math.min(vals.open,vals.close,vals.high)||(vals.volume!==undefined&&vals.volume<0)){malformed++;continue;}
  out.push({timestamp:easternWallClockToEpoch(stamp.slice(0,16)),datetime_et:stamp.slice(0,16),...vals,timeframe:tf});
 }
 out.sort((a,b)=>a.timestamp-b.timestamp);
 for(let i=1;i<out.length;i++)if(out[i].timestamp<=out[i-1].timestamp)throw Error(tf+" duplicate/non-monotonic timestamp at "+out[i].datetime_et);
 return {candles:out,malformed,ambiguousDstRows};
}
function aggregateH1(m15){
 const groups=new Map();for(const c of m15){const t=Math.floor(c.timestamp/3600000)*3600000;if(!groups.has(t))groups.set(t,[]);groups.get(t).push(c);}
 const out=[];let partial=0;
 for(const [t,g] of [...groups].sort((a,b)=>a[0]-b[0])){
  if(g.length!==4||g.some((c,i)=>c.timestamp!==t+i*15*MINUTE)){partial++;continue;}
  out.push({timestamp:t,datetime_et:g[0].datetime_et,open:g[0].open,high:Math.max(...g.map(x=>x.high)),low:Math.min(...g.map(x=>x.low)),close:g[3].close,volume:g.reduce((s,x)=>s+(x.volume||0),0),timeframe:"H1"});
 }
 return {candles:out,partialHours:partial};
}
function contiguousSegments(candles,interval){
 const out=[];let seg=[];
 for(const c of candles){if(seg.length&&c.timestamp-seg[seg.length-1].timestamp!==interval){if(seg.length)out.push(seg);seg=[];}seg.push(c);}
 if(seg.length)out.push(seg);return out;
}
function dominant(c){const body=Math.abs(c.close-c.open);return body>c.high-Math.max(c.open,c.close)&&body>Math.min(c.open,c.close)-c.low;}
function scan(htf,ltf,htfMs,ltfMs,htfName,ltfName){
 const segments=contiguousSegments(ltf,ltfMs),candidates=[];let sweeps=0,tbs=0,models=0,breaks=0,gapRejected=0;
 for(let i=0;i<htf.length-1;i++){
  const ref=htf[i],sw=htf[i+1];if(sw.timestamp-ref.timestamp!==htfMs)continue;
  const buy=sw.low<ref.low&&sw.close>ref.low&&sw.close<ref.high;
  const sell=sw.high>ref.high&&sw.close<ref.high&&sw.close>ref.low;
  if(buy===sell)continue;sweeps++;
  const close=sw.timestamp+htfMs,deadline=close+6*3600000;
  let found=false;
  for(const seg of segments){
   let start=seg.findIndex(c=>c.timestamp>=close);
   if(start<0||seg[start].timestamp>=deadline)continue;
   const a=seg.slice(start).filter(c=>c.timestamp<deadline);if(!a.length)continue;
   const dir=buy?"BUY":"SELL";
   const isTbs=c=>dir==="BUY"?c.low<ref.low&&c.close>ref.low&&c.close<ref.high:c.high>ref.high&&c.close<ref.high&&c.close>ref.low;
   const ti=a.findIndex(isTbs);if(ti<0)continue;tbs++;
   const mi=a.findIndex((c,j)=>j>ti&&dominant(c)&&(dir==="BUY"?c.close>c.open:c.close<c.open));if(mi<0)continue;models++;
   const bi=a.findIndex((c,j)=>j>mi&&(dir==="BUY"?c.close>a[mi].high:c.close<a[mi].low));if(bi<0)continue;breaks++;
   candidates.push({direction:dir,referenceTimestamp:ref.timestamp,sweepTimestamp:sw.timestamp,tbsTimestamp:a[ti].timestamp,model1Timestamp:a[mi].timestamp,breakCloseTimestamp:a[bi].timestamp,status:"STRUCTURAL_CANDIDATE_CONTEXT_NOT_EVALUATED"});
   found=true;break;
  }
  if(!found)gapRejected++;
 }
 return {route:htfName+"->"+ltfName,counts:{htfSweepCandidates:sweeps,ltfTbsCandidates:tbs,model1Candidates:models,breakCloseCandidates:breaks,contextVerified:null,confirmedTrades:null,contextVerification:"NOT_IMPLEMENTED",gapOrSequenceRejected:gapRejected},candidates};
}
function main(){
 const m15=parseCsv(fs.readFileSync(M15_FILE,"utf8"));const h1=aggregateH1(m15);
 const m1=parseLower(M1_FILE,"M1"),m5=parseLower(M5_FILE,"M5");
 const routes=[scan(h1.candles,m5.candles,3600000,5*MINUTE,"H1","M5"),scan(m15,m1.candles,15*MINUTE,MINUTE,"M15","M1")];
 const report={status:"STRUCTURAL_DIAGNOSTICS_ONLY_CONTEXT_NOT_EVALUATED",market:"COMEX GC continuous front-month, provider-described roll-adjusted",period:"2025-01-01 through 2025-12-31",sources:{M15:{rows:m15.length},H1:{rows:h1.candles.length,derivedFrom:"M15",partialHoursExcluded:h1.partialHours},M5:{rows:m5.candles.length,malformedRows:m5.malformed,ambiguousDstRowsExcluded:m5.ambiguousDstRows},M1:{rows:m1.candles.length,malformedRows:m1.malformed,ambiguousDstRowsExcluded:m1.ambiguousDstRows}},routes,performance:{winRatePct:null,expectancyR:null,profitFactor:null},limitations:["M1/M5 are genuine provider timeframe files; H1 is derived only from four contiguous M15 bars.","LTF gaps split the data into separate contiguous segments; no sequence is allowed to bridge a gap.","Ambiguous 2025-11-02 01:xx US Eastern wall-clock rows are excluded because source timestamps carry no offset.","This diagnostic computes structural sweep/TBS/Model #1/close-break candidates only. Context verification, LTF MSS, displacement+FVG/OB retest validation, and trade outcomes are NOT IMPLEMENTED in this script; null counts mean not evaluated, not zero passing trades.","The provider describes intraday history as continuous and roll-adjusted; prices are not independently certified as raw-contract execution prices.","DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED."]};
 fs.writeFileSync(REPORT,JSON.stringify(report,null,2)+"\\n");
 console.log(JSON.stringify({report:REPORT,sources:report.sources,routes:routes.map(({route,counts})=>({route,counts})),performance:report.performance},null,2));
 if(m1.malformed||m5.malformed)process.exitCode=2;
}
if(require.main===module){try{main();}catch(e){console.error("SCALPING ROUTE DIAGNOSTICS FAILED:",e.stack||e);process.exitCode=1;}}
module.exports={parseLower,aggregateH1,contiguousSegments,scan};
