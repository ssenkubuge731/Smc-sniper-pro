/**
 * Report-only ICT sequence audit: Sweep -> MSS -> Displacement -> FVG -> Entry revisit.
 * Uses closed candles and strict event chronology; no signal or execution.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
function auditICTSequences(candles, sweepEvents, config={}) {
 const windows=config.windows??{mss:15,displacement:5,fvg:5,entry:20};
 const bodyAtrMin=config.displacementBodyAtrMin??0.8;
 const nearExtreme=config.closeNearExtremePct??0.25;
 if(!Array.isArray(candles)||!Array.isArray(sweepEvents)||!windows||Object.values(windows).some(v=>!Number.isInteger(v)||v<1)||!Number.isFinite(bodyAtrMin)||bodyAtrMin<=0||!Number.isFinite(nearExtreme)||nearExtreme<0||nearExtreme>0.5)return {ok:false,reason:"INVALID_INPUT"};
 const rangeAvg=(idx,n=10)=>{const from=Math.max(0,idx-n);const a=candles.slice(from,idx).map(c=>c.high-c.low).filter(x=>Number.isFinite(x)&&x>0);return a.length?a.reduce((s,x)=>s+x,0)/a.length:null;};
 const displacement=(idx,dir)=>{const c=candles[idx],avg=rangeAvg(idx);if(!c||!avg)return false;const body=Math.abs(c.close-c.open),range=c.high-c.low;if(range<=0||body/avg<bodyAtrMin)return false;const bullish=c.close>c.open, bearish=c.close<c.open;if((dir==="BUY"&&!bullish)||(dir==="SELL"&&!bearish))return false;return dir==="BUY"?(c.high-c.close)/range<=nearExtreme:(c.close-c.low)/range<=nearExtreme;};
 const fvgAt=(idx,dir)=>{if(idx<2)return null;const a=candles[idx-2],c=candles[idx];if(dir==="BUY"&&c.low>a.high)return {low:a.high,high:c.low};if(dir==="SELL"&&c.high<a.low)return {low:c.high,high:a.low};return null;};
 const retest=(idx,zone)=>candles[idx].low<=zone.high&&candles[idx].high>=zone.low;
 const events=sweepEvents.filter(e=>!e.ambiguous&&e.direction&&Number.isInteger(e.sweepIndex)).sort((a,b)=>a.sweepIndex-b.sweepIndex);
 const used=new Set(),rows=[];
 for(const e of events){const row={sweepId:e.id??e.sweepIndex,sweepIndex:e.sweepIndex,direction:e.direction,stage:"SWEEP",mssIndex:null,displacementIndex:null,fvgIndex:null,entryIndex:null,fvg:null,reason:null};
   const m=e.alternatives?.strictCloseMSSIndex;
   if(!Number.isInteger(m)||m<=e.sweepIndex||m-e.sweepIndex>windows.mss||used.has("mss:"+m)){row.reason="MSS_MISSING_STALE_OR_REUSED";rows.push(row);continue;}
   row.mssIndex=m;row.stage="MSS";used.add("mss:"+m);
   let d=null;for(let j=m+1;j<=Math.min(candles.length-1,m+windows.displacement);j++){if(!used.has("disp:"+j)&&displacement(j,e.direction)){d=j;break;}}
   if(d===null){row.reason="DISPLACEMENT_NOT_FOUND_WITHIN_WINDOW";rows.push(row);continue;}
   row.displacementIndex=d;row.stage="DISPLACEMENT";used.add("disp:"+d);
   let fi=null,zone=null;for(let j=d+1;j<=Math.min(candles.length-1,d+windows.fvg);j++){const z=fvgAt(j,e.direction);if(z&&!used.has("fvg:"+j)){fi=j;zone=z;break;}}
   if(fi===null){row.reason="FVG_NOT_FOUND_AFTER_DISPLACEMENT";rows.push(row);continue;}
   row.fvgIndex=fi;row.fvg=zone;row.stage="FVG";used.add("fvg:"+fi);
   let entry=null;for(let j=fi+1;j<=Math.min(candles.length-1,fi+windows.entry);j++){if(!used.has("entry:"+j)&&retest(j,zone)){entry=j;break;}}
   if(entry===null){row.reason="NO_FVG_RETEST_WITHIN_ENTRY_WINDOW";rows.push(row);continue;}
   row.entryIndex=entry;row.stage="ENTRY_REVISIT";used.add("entry:"+entry);row.reason="SEQUENCE_COMPLETE";rows.push(row);
 }
 const counts={sweeps:rows.length,mss:rows.filter(x=>x.mssIndex!==null).length,displacement:rows.filter(x=>x.displacementIndex!==null).length,fvg:rows.filter(x=>x.fvgIndex!==null).length,entryRevisit:rows.filter(x=>x.entryIndex!==null).length};
 return {ok:true,counts,rows,settings:{windows,displacementBodyAtrMin:bodyAtrMin,closeNearExtremePct:nearExtreme},caveat:"Exploratory thresholds only. ATR proxy is prior average candle range; displacement/FVG/retest definitions are simplified and must not be treated as validated ICT trading rules."};
}
module.exports={auditICTSequences};
