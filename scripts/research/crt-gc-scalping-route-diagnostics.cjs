"use strict";
/**
 * Research-only CRT context and lower-timeframe confirmation diagnostics.
 * Context = C1 range + immediate C2 one-sided sweep and close strictly inside.
 * LTF confirmation uses the same MSS/displacement/POI-retest engine as outcome replay.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED.
 */
const fs=require("node:fs");
const path=require("node:path");
const {parseCsv,isAmbiguousEasternFallback}=require("../crt-gc-tbs-model1-replay.cjs");
const ROOT=path.resolve(__dirname,"../..");
const M15_FILE=process.env.CRT_GC_M15_CSV||ROOT+"/data/GC_2025_M15.csv";
const M1_FILE=process.env.CRT_GC_M1_CSV||ROOT+"/data/GC_2025_M1.csv";
const M5_FILE=process.env.CRT_GC_M5_CSV||ROOT+"/data/GC_2025_M5.csv";
const REPORT=process.env.CRT_GC_SCALPING_REPORT||ROOT+"/crt-gc-scalping-route-diagnostics.json";
const MIN=60000,HOUR=3600000;
function parseLower(file,tf){
 const lines=fs.readFileSync(file,"utf8").replace(/^\uFEFF/,"").trim().split(/\r?\n/);
 const headers=lines.shift().split(",").map(x=>x.trim().toLowerCase());
 const ix=Object.fromEntries(headers.map((x,i)=>[x,i]));
 const tk=["datetime_et","datetime","timestamp","date"].find(k=>ix[k]!==undefined);
 if(!tk||!["open","high","low","close"].every(k=>ix[k]!==undefined))throw Error(tf+" CSV missing timestamp/OHLC columns");
 const {easternWallClockToEpoch}=require("../crt-gc-tbs-model1-replay.cjs");
 const out=[];let malformed=0,ambiguousDstRows=0;
 for(const line of lines){
  if(!line.trim())continue;
  const c=line.split(","),stamp=(c[ix[tk]]||"").trim();
  const m=/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(stamp);
  if(!m){malformed++;continue;}
  if(isAmbiguousEasternFallback(stamp)){ambiguousDstRows++;continue;}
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
 const groups=new Map();for(const c of m15){const t=Math.floor(c.timestamp/HOUR)*HOUR;if(!groups.has(t))groups.set(t,[]);groups.get(t).push(c);}
 const out=[];let partial=0;
 for(const [t,g] of [...groups].sort((a,b)=>a[0]-b[0])){
  if(g.length!==4||g.some((c,i)=>c.timestamp!==t+i*15*MIN)){partial++;continue;}
  out.push({timestamp:t,datetime_et:g[0].datetime_et,open:g[0].open,high:Math.max(...g.map(x=>x.high)),low:Math.min(...g.map(x=>x.low)),close:g[3].close,volume:g.reduce((s,x)=>s+(x.volume||0),0),timeframe:"H1"});
 }
 return {candles:out,partialHours:partial};
}
function contiguousSegments(candles,interval){
 const out=[];let seg=[];
 for(const c of candles){if(seg.length&&c.timestamp-seg[seg.length-1].timestamp!==interval){out.push(seg);seg=[];}seg.push(c);}
 if(seg.length)out.push(seg);return out;
}
function scan(htf,ltf,htfMs,ltfMs,name){
 const {classifySweep,findConfirmation}=require("./crt-gc-full-confirmation-replay.cjs");
 const segments=contiguousSegments(ltf,ltfMs);
 const counts={c1C2Pairs:0,contextVerified:0,ltfBarsAvailable:0,mssDisplacementConfirmed:0,poiRetestConfirmed:0,confirmedMechanicalSetups:0,sequenceGaps:0,otherRejected:0};
 const candidates=[];
 for(let i=0;i<htf.length-1;i++){
  const c1=htf[i],c2=htf[i+1];if(c2.timestamp-c1.timestamp!==htfMs)continue;
  const side=classifySweep(c1,c2);if(!side)continue;
  counts.c1C2Pairs++;counts.contextVerified++;
  const ltfStart=c2.timestamp+htfMs;
  const seg=segments.find(s=>s.some(c=>c.timestamp===ltfStart));
  if(!seg){counts.otherRejected++;candidates.push({c1Timestamp:c1.timestamp,c2Timestamp:c2.timestamp,direction:side,status:"NO_EXACT_LTF_START_BAR"});continue;}
  const later=seg.filter(c=>c.timestamp>=ltfStart&&c.timestamp<ltfStart+6*HOUR);
  if(!later.length){counts.otherRejected++;continue;}
  counts.ltfBarsAvailable++;
  const conf=findConfirmation(c1,c2,later,ltfMs);
  if(conf.mss)counts.mssDisplacementConfirmed++;
  if(conf.retestTimestamp)counts.poiRetestConfirmed++;
  if(conf.status==="CONFIRMED_MECHANICAL_SETUP")counts.confirmedMechanicalSetups++;
  else if(conf.status==="GAP_IN_SETUP_SEQUENCE")counts.sequenceGaps++;
  else counts.otherRejected++;
  candidates.push({c1Timestamp:c1.timestamp,c2Timestamp:c2.timestamp,direction:side,status:conf.status,mss:conf.mss||null,displacementTimestamp:conf.displacementTimestamp||null,retestTimestamp:conf.retestTimestamp||null,poiType:conf.poiType||null});
 }
 return {route:name,counts,candidates};
}
function main(){
 const m15=parseCsv(fs.readFileSync(M15_FILE,"utf8"));
 const h1=aggregateH1(m15),m1=parseLower(M1_FILE,"M1"),m5=parseLower(M5_FILE,"M5");
 const routes=[scan(h1.candles,m5.candles,HOUR,5*MIN,"H1->M5"),scan(m15,m1.candles,15*MIN,MIN,"M15->M1")];
 const report={status:"CRT_CONTEXT_AND_LTF_CONFIRMATION_DIAGNOSTICS",market:"COMEX GC continuous front-month, provider-described roll-adjusted",period:process.env.CRT_GC_PERIOD_LABEL||"unspecified period",sourceRows:{M15:m15.length,H1:h1.candles.length,H1PartialHoursExcluded:h1.partialHours,M5:m5.candles.length,M1:m1.candles.length},routes,performance:{winRatePct:null,expectancyR:null,profitFactor:null},methodology:["Context is mechanically verified only when the immediate C2 sweeps exactly one side of C1 and its close is strictly back inside C1 range.","LTF confirmation calls the same findConfirmation function used by the full outcome replay: confirmed fractal MSS, displacement, FVG/OB selection and retest directional close.","LTF data must have an exact first bar at the C2 close and remain in one contiguous segment; gaps are not bridged.","This is mechanical rule validation, not discretionary weekly/daily bias or human chart review.","Counts are setup diagnostics, not performance metrics; trade outcomes remain in the paired-stop replay.","Provider intraday data is described as continuous and roll-adjusted; not independently certified raw-contract execution prices.","DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED."]};
 fs.writeFileSync(REPORT,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({report:REPORT,sourceRows:report.sourceRows,routes:routes.map(({route,counts})=>({route,counts}))},null,2));
}
if(require.main===module){try{main();}catch(e){console.error("CRT CONTEXT DIAGNOSTICS FAILED:",e.stack||e);process.exitCode=1;}}
module.exports={parseLower,aggregateH1,contiguousSegments,scan};
