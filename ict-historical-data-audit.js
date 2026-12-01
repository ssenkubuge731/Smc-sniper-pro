/**
 * Historical XAUUSD M1 dataset quality audit. Report-only; does not alter raw bars.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const { flatRunLengths, isFlatCandle, gapSummary } = require("./ict-data-quality");
const { validCandle } = require("./ict-engine");
function auditHistoricalSeries(candles, intervalMs=60000) {
  if (!Array.isArray(candles) || candles.length < 2 || !Number.isFinite(intervalMs) || intervalMs<=0)
    return {ok:false,reason:"INVALID_AUDIT_INPUT"};
  const invalid=[];
  for(let i=0;i<candles.length;i++){
    const c=candles[i];
    if(!validCandle(c)||!Number.isFinite(c.timestamp)) invalid.push({index:i,reason:"INVALID_CANDLE"});
    if(i>0 && (!Number.isFinite(c.timestamp)||c.timestamp<=candles[i-1].timestamp))
      invalid.push({index:i,reason:"NON_CHRONOLOGICAL"});
  }
  if(invalid.length) return {ok:false,reason:"SERIES_INVALID",invalid};
  const flatIndices=[];
  for(let i=0;i<candles.length;i++) if(isFlatCandle(candles[i])) flatIndices.push(i);
  const runs=flatRunLengths(candles);
  const gaps=[];
  let missingIntervals=0,offGridGaps=0;
  for(let i=1;i<candles.length;i++){
    const delta=candles[i].timestamp-candles[i-1].timestamp;
    if(delta>intervalMs){
      const missing=delta/intervalMs-1;
      missingIntervals+=Number.isInteger(missing)?missing:Math.floor(missing);
      if(delta%intervalMs!==0)offGridGaps++;
      gaps.push({fromIndex:i-1,toIndex:i,from:candles[i-1].timestamp,to:candles[i].timestamp,minutes:delta/60000,missingExpectedBars:missing});
    }
  }
  const utcStart=new Date(candles[0].timestamp).toISOString();
  const utcEnd=new Date(candles[candles.length-1].timestamp).toISOString();
  const spanMinutes=(candles[candles.length-1].timestamp-candles[0].timestamp)/60000;
  return {ok:true,intervalMs,candleCount:candles.length,utcStart,utcEnd,spanMinutes,
    flatCandleCount:flatIndices.length,flatCandlePct:Number((flatIndices.length/candles.length*100).toFixed(4)),
    flatRunCount:runs.length,flatRunLengthCounts:Object.fromEntries([...new Set(runs.map(r=>r.length))].sort((a,b)=>a-b).map(n=>[n,runs.filter(r=>r.length===n).length])),
    flatRunMax:runs.reduce((m,r)=>Math.max(m,r.length),0),gapCount:gaps.length,missingExpectedBars:missingIntervals,
    offGridGapCount:offGridGaps,largestGapMinutes:gaps.reduce((m,g)=>Math.max(m,g.minutes),0),
    gapDetails:gaps,warning:"Flat bars and timestamp gaps are descriptive only. Do not infer market closure, filler, or missing data without source metadata. Raw candles are unchanged."};
}
module.exports={auditHistoricalSeries};
