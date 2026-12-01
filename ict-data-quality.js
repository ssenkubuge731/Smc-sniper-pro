/**
 * Research-only data-quality helpers.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
function isFlatCandle(c){return c&&c.open===c.high&&c.high===c.low&&c.low===c.close;}
function flatRunLengths(candles){
 const runs=[];let start=null;
 for(let i=0;i<candles.length;i++){
  if(isFlatCandle(candles[i])){if(start===null)start=i;}
  else if(start!==null){runs.push({start,end:i-1,length:i-start});start=null;}
 }
 if(start!==null)runs.push({start,end:candles.length-1,length:candles.length-start});
 return runs;
}
/** Exclude only long flat stretches; preserve short flat bars for sensitivity testing. */
function filterLongFlatRuns(candles,threshold=5){
 if(!Array.isArray(candles)||!Number.isInteger(threshold)||threshold<2)return {ok:false,reason:"INVALID_FILTER_OPTIONS"};
 const runs=flatRunLengths(candles),remove=new Set();
 for(const r of runs)if(r.length>=threshold)for(let i=r.start;i<=r.end;i++)remove.add(i);
 return {ok:true,candles:candles.filter((_,i)=>!remove.has(i)),removedIndices:[...remove],removedBars:remove.size,removedRuns:runs.filter(r=>r.length>=threshold).length,threshold};
}
module.exports={isFlatCandle,flatRunLengths,filterLongFlatRuns};
