/**
 * No-lookahead higher-timeframe context alignment for ICT research.
 * Context is available only after its HTF candle has fully closed.
 * No strategy signal, order, or profitability logic is included.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const TIMEFRAME_MINUTES=Object.freeze({M1:1,M5:5,M15:15,M30:30,H1:60,H4:240,D1:1440});
function validateSeries(candles,timeframe){
 const minutes=TIMEFRAME_MINUTES[timeframe];
 if(!minutes)return "UNSUPPORTED_TIMEFRAME";
 if(!Array.isArray(candles)||!candles.length)return "CANDLES_REQUIRED";
 const step=minutes*60000;
 for(let i=0;i<candles.length;i++){
  const c=candles[i];
  if(!c||!Number.isFinite(c.timestamp)||c.timestamp%step!==0||
   ![c.open,c.high,c.low,c.close].every(Number.isFinite)||
   c.high<Math.max(c.open,c.close,c.low)||c.low>Math.min(c.open,c.close,c.high))return "INVALID_CANDLE";
  if(i&&c.timestamp<=candles[i-1].timestamp)return "NON_CHRONOLOGICAL_CANDLES";
 }
 return null;
}
function findLastClosedHTFContext(htfCandles,entryTime,htfTimeframe,options={}){
 const invalid=validateSeries(htfCandles,htfTimeframe);
 if(invalid)return {ok:false,status:"WAIT",reason:invalid};
 if(!Number.isFinite(entryTime))return {ok:false,status:"WAIT",reason:"INVALID_ENTRY_TIMESTAMP"};
 const htfMs=TIMEFRAME_MINUTES[htfTimeframe]*60000;
 let lo=0,hi=htfCandles.length-1,best=-1;
 while(lo<=hi){
  const mid=(lo+hi)>>1,closeTime=htfCandles[mid].timestamp+htfMs;
  if(closeTime<=entryTime){best=mid;lo=mid+1;}else hi=mid-1;
 }
 if(best<0)return {ok:true,status:"WAIT",reason:"NO_CLOSED_HTF_CONTEXT",context:null};
 const candle=htfCandles[best],closeTime=candle.timestamp+htfMs,ageMs=entryTime-closeTime;
 if(options.maxAgeMs!==undefined&&(!Number.isFinite(options.maxAgeMs)||options.maxAgeMs<0))return {ok:false,status:"WAIT",reason:"INVALID_MAX_CONTEXT_AGE"};
 if(Number.isFinite(options.maxAgeMs)&&ageMs>options.maxAgeMs)return {ok:true,status:"WAIT",reason:"STALE_HTF_CONTEXT",context:null,ageMs,contextTimestamp:candle.timestamp,contextCloseTime:closeTime};
 return {ok:true,status:"READY",reason:"LAST_FULLY_CLOSED_HTF_CANDLE",context:candle,contextTimestamp:candle.timestamp,contextCloseTime:closeTime,ageMs};
}
function alignHTFContextToLTF(htfCandles,ltfCandles,htfTimeframe,ltfTimeframe,options={}){
 const htfMinutes=TIMEFRAME_MINUTES[htfTimeframe],ltfMinutes=TIMEFRAME_MINUTES[ltfTimeframe];
 if(!htfMinutes||!ltfMinutes)return {ok:false,reason:"UNSUPPORTED_TIMEFRAME"};
 if(htfMinutes<=ltfMinutes)return {ok:false,reason:"HTF_MUST_BE_HIGHER_THAN_LTF"};
 const htfInvalid=validateSeries(htfCandles,htfTimeframe);
 if(htfInvalid)return {ok:false,reason:"INVALID_HTF_SERIES",detail:htfInvalid};
 const ltfInvalid=validateSeries(ltfCandles,ltfTimeframe);
 if(ltfInvalid)return {ok:false,reason:"INVALID_LTF_SERIES",detail:ltfInvalid};
 const aligned=[];let cursor=0,lastClosed=-1;
 const htfMs=htfMinutes*60000,ltfMs=ltfMinutes*60000;
 for(const ltf of ltfCandles){
  const ltfClose=ltf.timestamp+ltfMs;
  while(cursor<htfCandles.length&&htfCandles[cursor].timestamp+htfMs<=ltfClose){lastClosed=cursor;cursor++;}
  if(lastClosed<0){aligned.push({ltfTimestamp:ltf.timestamp,ltfCloseTime:ltfClose,status:"WAIT",reason:"NO_CLOSED_HTF_CONTEXT"});continue;}
  const htf=htfCandles[lastClosed],htfClose=htf.timestamp+htfMs,ageMs=ltfClose-htfClose;
  if(options.maxAgeMs!==undefined&&(!Number.isFinite(options.maxAgeMs)||options.maxAgeMs<0))return {ok:false,reason:"INVALID_MAX_CONTEXT_AGE"};
  if(Number.isFinite(options.maxAgeMs)&&ageMs>options.maxAgeMs){
   aligned.push({ltfTimestamp:ltf.timestamp,ltfCloseTime:ltfClose,status:"WAIT",reason:"STALE_HTF_CONTEXT",htfTimestamp:htf.timestamp,htfCloseTime:htfClose,ageMs});
  }else{
   aligned.push({ltfTimestamp:ltf.timestamp,ltfCloseTime:ltfClose,status:"READY",reason:"LAST_FULLY_CLOSED_HTF_CANDLE",htfTimestamp:htf.timestamp,htfCloseTime:htfClose,ageMs,context:htf});
  }
 }
 const ready=aligned.filter(x=>x.status==="READY").length;
 return {ok:true,htfTimeframe,ltfTimeframe,records:aligned,counts:{ltfCandles:ltfCandles.length,ready,waiting:ltfCandles.length-ready,noClosedContext:aligned.filter(x=>x.reason==="NO_CLOSED_HTF_CONTEXT").length,staleContext:aligned.filter(x=>x.reason==="STALE_HTF_CONTEXT").length},
  policy:"Only HTF candles whose close time is at or before the LTF candle close are exposed. Equal close boundaries are allowed; future/in-progress HTF candles are never exposed."};
}
module.exports={TIMEFRAME_MINUTES,validateSeries,findLastClosedHTFContext,alignHTFContextToLTF};
