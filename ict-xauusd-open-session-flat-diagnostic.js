/**
 * Diagnostic-only attribution of flat XAUUSD BID/ASK candles inside the
 * baseline Dukascopy New York weekly session. US market-holiday dates are
 * candidate labels only, not proof of Dukascopy closure. No rows are removed.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {isXauUsdTradingMinute,getNewYorkParts}=require("./ict-xauusd-session-calendar");
const HOLIDAY_CANDIDATES_2025=Object.freeze({
 "2025-01-01":"New Year's Day","2025-01-20":"Martin Luther King Jr. Day",
 "2025-02-17":"Washington's Birthday","2025-04-18":"Good Friday",
 "2025-05-26":"Memorial Day","2025-06-19":"Juneteenth",
 "2025-07-04":"Independence Day","2025-09-01":"Labor Day",
 "2025-11-27":"Thanksgiving Day","2025-12-25":"Christmas Day"
});
const HOLIDAY_ADJACENT_CANDIDATES_2025=Object.freeze({
 "2024-12-31":"New Year’s Eve (prior-year boundary)","2025-04-17":"Good Friday eve",
 "2025-11-28":"Day after Thanksgiving","2025-12-24":"Christmas Eve","2025-12-31":"New Year’s Eve"
});
const US_FEDERAL_HOLIDAYS_2025=Object.freeze({
 "2025-01-01":"New Year's Day","2025-01-20":"Martin Luther King Jr. Day / Inauguration Day",
 "2025-02-17":"Washington's Birthday","2025-05-26":"Memorial Day",
 "2025-06-19":"Juneteenth","2025-07-04":"Independence Day",
 "2025-09-01":"Labor Day","2025-10-13":"Columbus Day",
 "2025-11-11":"Veterans Day","2025-11-27":"Thanksgiving Day","2025-12-25":"Christmas Day"
});
const dateFormatter=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"});
function isFlat(c){return c.open===c.high&&c.open===c.low&&c.open===c.close;}
function sameOHLC(a,b){return a.open===b.open&&a.high===b.high&&a.low===b.low&&a.close===b.close;}
function analyzeOpenSessionFlatMinutes(bidCandles,askCandles){
 if(!Array.isArray(bidCandles)||!Array.isArray(askCandles))throw new TypeError("BID_ASK_ARRAYS_REQUIRED");
 const askByTime=new Map(askCandles.map(c=>[c.timestamp,c])),matched=[];
 for(const bid of bidCandles){const ask=askByTime.get(bid.timestamp);if(ask&&isXauUsdTradingMinute(bid.timestamp))matched.push({timestamp:bid.timestamp,bid,ask});}
 matched.sort((a,b)=>a.timestamp-b.timestamp);
 const days=new Map(),hours=new Map(),holidayWindowDays=new Map();let previous=null,consecutivePairs=0,bothFlatConsecutivePairs=0;
 for(const pair of matched){
  const date=dateFormatter.format(new Date(pair.timestamp)),hour=getNewYorkParts(pair.timestamp).hour,key=date+" "+String(hour).padStart(2,"0")+":00";
  if(!days.has(date))days.set(date,{date,matchedOpenMinutes:0,bidFlat:0,askFlat:0,bothFlat:0,bidOnlyFlat:0,askOnlyFlat:0,neitherFlat:0,repeatedBothOHLC:0,consecutiveMinutePairs:0,bothFlatConsecutivePairs:0,longestBothFlatRun:0,holidayCandidate:HOLIDAY_CANDIDATES_2025[date]||null,holidayAdjacentCandidate:HOLIDAY_ADJACENT_CANDIDATES_2025[date]||null});
  if(!hours.has(key))hours.set(key,{date,newYorkHour:hour,matchedOpenMinutes:0,bothFlat:0,bidOnlyFlat:0,askOnlyFlat:0,repeatedBothOHLC:0});
  const d=days.get(date),h=hours.get(key),bf=isFlat(pair.bid),af=isFlat(pair.ask);d.matchedOpenMinutes++;h.matchedOpenMinutes++;
  if(US_FEDERAL_HOLIDAYS_2025[date]&&hour>=13&&hour<17){
   if(!holidayWindowDays.has(date))holidayWindowDays.set(date,{date,holiday:US_FEDERAL_HOLIDAYS_2025[date],matchedMinutes:0,bothFlat:0,bidOnlyFlat:0,askOnlyFlat:0,neitherFlat:0});
   const hd=holidayWindowDays.get(date);hd.matchedMinutes++;
   if(bf&&af)hd.bothFlat++;else if(bf)hd.bidOnlyFlat++;else if(af)hd.askOnlyFlat++;else hd.neitherFlat++;
  }
  if(bf)d.bidFlat++;if(af)d.askFlat++;
  if(bf&&af){d.bothFlat++;h.bothFlat++;}else if(bf){d.bidOnlyFlat++;h.bidOnlyFlat++;}else if(af){d.askOnlyFlat++;h.askOnlyFlat++;}else d.neitherFlat++;
  if(previous&&pair.timestamp-previous.timestamp===60000){
   consecutivePairs++;d.consecutiveMinutePairs++;
   if(sameOHLC(pair.bid,previous.bid)&&sameOHLC(pair.ask,previous.ask)){d.repeatedBothOHLC++;h.repeatedBothOHLC++;}
   if(bf&&af&&isFlat(previous.bid)&&isFlat(previous.ask)){bothFlatConsecutivePairs++;d.bothFlatConsecutivePairs++;}
  }
  previous=pair;
 }
 let run=0,lastTime=null,lastDate=null;
 for(const pair of matched){
  const date=dateFormatter.format(new Date(pair.timestamp));if(date!==lastDate)run=0;
  const flat=isFlat(pair.bid)&&isFlat(pair.ask);run=flat&&lastTime!==null&&date===lastDate&&pair.timestamp-lastTime===60000?run+1:(flat?1:0);
  days.get(date).longestBothFlatRun=Math.max(days.get(date).longestBothFlatRun,run);lastTime=pair.timestamp;lastDate=date;
 }
 const bothFlatRuns=[];let active=null;
 const snapshot=p=>({timestamp:p.timestamp,utc:new Date(p.timestamp).toISOString(),newYorkDate:dateFormatter.format(new Date(p.timestamp)),bid:{open:p.bid.open,high:p.bid.high,low:p.bid.low,close:p.bid.close},ask:{open:p.ask.open,high:p.ask.high,low:p.ask.low,close:p.ask.close}});
 for(let i=0;i<matched.length;i++){
  const p=matched[i],date=dateFormatter.format(new Date(p.timestamp)),flat=isFlat(p.bid)&&isFlat(p.ask);
  const contiguous=active&&active.date===date&&p.timestamp-active.last.timestamp===60000;
  if(flat){
   if(!contiguous){if(active)bothFlatRuns.push(active);active={date,start:p.timestamp,end:p.timestamp,count:0,first:snapshot(p),last:snapshot(p),before:i>0&&matched[i-1].timestamp===p.timestamp-60000?snapshot(matched[i-1]):null,after:null,flatMinutes:[]};}
   active.count++;active.end=p.timestamp;active.last=snapshot(p);active.flatMinutes.push({utc:new Date(p.timestamp).toISOString(),bidClose:p.bid.close,askClose:p.ask.close});
  }else if(active){active.after=p.timestamp===active.end+60000?snapshot(p):null;bothFlatRuns.push(active);active=null;}
  if(active&&i===matched.length-1)bothFlatRuns.push(active);
 }
 const enrichedRuns=bothFlatRuns.map(r=>({date:r.date,startUtc:new Date(r.start).toISOString(),endUtc:new Date(r.end).toISOString(),startNewYorkHour:getNewYorkParts(r.start).hour,count:r.count,candidateLabel:HOLIDAY_CANDIDATES_2025[r.date]||HOLIDAY_ADJACENT_CANDIDATES_2025[r.date]||null,candidateType:HOLIDAY_CANDIDATES_2025[r.date]?"holiday":HOLIDAY_ADJACENT_CANDIDATES_2025[r.date]?"adjacent-session":"unlabelled",before:r.before,firstFlat:r.first,lastFlat:r.last,after:r.after,flatMinutes:r.flatMinutes,unchangedQuoteTransitions:r.flatMinutes.slice(1).filter((v,i)=>v.bidClose===r.flatMinutes[i].bidClose&&v.askClose===r.flatMinutes[i].askClose).length,changedQuoteTransitions:r.flatMinutes.slice(1).filter((v,i)=>v.bidClose!==r.flatMinutes[i].bidClose||v.askClose!==r.flatMinutes[i].askClose).length}));
 const unlabelledRuns=enrichedRuns.filter(r=>r.candidateType==="unlabelled");
 const daily=[...days.values()].filter(d=>d.bothFlat||d.bidOnlyFlat||d.askOnlyFlat).sort((a,b)=>a.date.localeCompare(b.date));
 const hourly=[...hours.values()].filter(h=>h.bothFlat||h.bidOnlyFlat||h.askOnlyFlat).sort((a,b)=>a.date.localeCompare(b.date)||a.newYorkHour-b.newYorkHour);
 const candidates=daily.filter(d=>d.holidayCandidate||d.holidayAdjacentCandidate),bothFlat=daily.reduce((n,d)=>n+d.bothFlat,0),candidateFlat=candidates.reduce((n,d)=>n+d.bothFlat,0);
 return {ok:true,policy:"Weekly-session minutes only. Flat candles are preserved. US market holidays are candidate labels, not confirmed XAUUSD closure dates; no rows are filtered.",timezone:"America/New_York",matchedOpenSessionMinutes:matched.length,
 flatCounts:{bidFlat:daily.reduce((n,d)=>n+d.bidFlat,0),askFlat:daily.reduce((n,d)=>n+d.askFlat,0),bothFlat,bidOnlyFlat:daily.reduce((n,d)=>n+d.bidOnlyFlat,0),askOnlyFlat:daily.reduce((n,d)=>n+d.askOnlyFlat,0)},
 repeatedBothOHLCAcrossConsecutiveMinutes:daily.reduce((n,d)=>n+d.repeatedBothOHLC,0),consecutiveMatchedMinutePairs:consecutivePairs,bothFlatConsecutivePairs,
 holidayCandidateSummary:{candidateDatesWithFlatMinutes:candidates.length,candidateDates:candidates.map(d=>({date:d.date,name:d.holidayCandidate||d.holidayAdjacentCandidate,candidateType:d.holidayCandidate?"holiday":"adjacent-session",bothFlat:d.bothFlat,bidOnlyFlat:d.bidOnlyFlat,askOnlyFlat:d.askOnlyFlat,longestBothFlatRun:d.longestBothFlatRun})),candidateDateBothFlatMinutes:candidateFlat,shareOfBothFlatMinutesPct:bothFlat?+(candidateFlat/bothFlat*100).toFixed(4):0},unlabelledFlatRunSummary:{runCount:unlabelledRuns.length,bothFlatMinutes:unlabelledRuns.reduce((n,r)=>n+r.count,0),runs:unlabelledRuns},holidayWindowSummary:{sourceRule:"Dukascopy published XAU/USD US-national-holiday closure 17:00-21:00 GMT during summer time and 18:00-22:00 GMT during winter time; equivalent 13:00-17:00 America/New_York. OPM 2025 federal dates are reference candidates, not proof of Dukascopy holiday applicability.",timezone:"America/New_York",localWindow:"13:00-17:00",dates:[...holidayWindowDays.values()].sort((a,b)=>a.date.localeCompare(b.date)),totals:[...holidayWindowDays.values()].reduce((a,x)=>({matchedMinutes:a.matchedMinutes+x.matchedMinutes,bothFlat:a.bothFlat+x.bothFlat,bidOnlyFlat:a.bidOnlyFlat+x.bidOnlyFlat,askOnlyFlat:a.askOnlyFlat+x.askOnlyFlat,neitherFlat:a.neitherFlat+x.neitherFlat}),{matchedMinutes:0,bothFlat:0,bidOnlyFlat:0,askOnlyFlat:0,neitherFlat:0})},allBothFlatRuns:enrichedRuns,daily,hourly};
}
function readCsv(file){const p=importHistoricalCSV(fs.readFileSync(file,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});if(!p.ok)throw new Error(file+": "+p.reason);return p.candles;}
if(require.main===module){const files=process.argv.slice(2);if(!files.length||files.length%2){console.error("EXPECTED_PAIRS: BID_CSV ASK_CSV [BID_CSV ASK_CSV ...]");process.exit(2);}const months=[];for(let i=0;i<files.length;i+=2)months.push({bidFile:files[i],askFile:files[i+1],diagnostic:analyzeOpenSessionFlatMinutes(readCsv(files[i]),readCsv(files[i+1]))});console.log(JSON.stringify({ok:true,instrument:"XAUUSD",timeframe:"M1",source:"Dukascopy-labelled mirrored BID/ASK; not independently authenticated",months},null,2));}
module.exports={HOLIDAY_CANDIDATES_2025,HOLIDAY_ADJACENT_CANDIDATES_2025,US_FEDERAL_HOLIDAYS_2025,isFlat,sameOHLC,analyzeOpenSessionFlatMinutes};
