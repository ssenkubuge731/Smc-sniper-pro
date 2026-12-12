"use strict";
/**
 * 2025 COMEX GC scheduled-session gap classifier.
 * Input timestamps are real epoch milliseconds produced from America/New_York
 * wall-clock timestamps. Only recognized scheduled closures may be crossed.
 * Unknown gaps remain unresolved; no candles are synthesized.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED.
 */
const HOLIDAY_DATES=new Set([
 "2025-01-01","2025-01-20","2025-02-17","2025-04-18",
 "2025-05-26","2025-06-19","2025-07-03","2025-07-04",
 "2025-09-01","2025-11-27","2025-11-28","2025-12-24","2025-12-25"
]);
function etParts(ms){
 const parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",weekday:"short",hourCycle:"h23"}).formatToParts(new Date(ms));
 const p=Object.fromEntries(parts.filter(x=>x.type!=="literal").map(x=>[x.type,x.value]));
 return {date:p.year+"-"+p.month+"-"+p.day,hour:Number(p.hour),minute:Number(p.minute),weekday:p.weekday};
}
function datesBetween(a,b){
 const out=[];const start=Date.UTC(Number(a.slice(0,4)),Number(a.slice(5,7))-1,Number(a.slice(8,10)));
 const end=Date.UTC(Number(b.slice(0,4)),Number(b.slice(5,7))-1,Number(b.slice(8,10)));
 for(let t=start;t<=end;t+=86400000)out.push(new Date(t).toISOString().slice(0,10));
 return out;
}
function classifyGcScheduledGap(previousTimestamp,nextTimestamp,intervalMs){
 if(!Number.isFinite(previousTimestamp)||!Number.isFinite(nextTimestamp)||nextTimestamp-previousTimestamp<=intervalMs)return null;
 const a=etParts(previousTimestamp),b=etParts(nextTimestamp);
 if(a.date===b.date&&a.hour===16&&a.minute>=55&&b.hour===18&&b.minute===0)return "DAILY_MAINTENANCE";
 if(a.weekday==="Fri"&&a.hour>=16&&b.weekday==="Sun"&&b.hour>=18)return "WEEKEND_CLOSURE";
 const dates=datesBetween(a.date,b.date);
 if(dates.some(d=>HOLIDAY_DATES.has(d))&&a.hour>=12&&b.hour>=17)return "SCHEDULED_HOLIDAY_CLOSURE";
 return null;
}
module.exports={HOLIDAY_DATES,etParts,classifyGcScheduledGap};
