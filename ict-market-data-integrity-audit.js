"use strict";
const fs=require("node:fs");
function parseBars(text){
 const lines=text.trim().split(/\r?\n/);
 if(lines.shift()!=="timestamp,open,high,low,close")throw new Error("BAD_CSV_HEADER");
 return lines.map((line,index)=>{
  const v=line.split(",").map(Number);
  if(v.length!==5||!v.every(Number.isFinite))throw new Error("BAD_ROW_"+(index+2));
  return {timestamp:v[0],open:v[1],high:v[2],low:v[3],close:v[4]};
 });
}
function percentile(sorted,p){return sorted.length?sorted[Math.floor((sorted.length-1)*p)]:null;}
function auditMonth(bid,ask,month){
 const year=Number(month.slice(0,4)),m=Number(month.slice(5,7));
 const expected= new Date(Date.UTC(year,m,0)).getUTCDate()*1440;
 const start=Date.UTC(year,m-1,1);
 const errors=[];
 if(bid.length!==expected)errors.push("BID_ROW_COUNT");
 if(ask.length!==expected)errors.push("ASK_ROW_COUNT");
 let timestampMismatch=0,ohlcInvalid=0,nonpositiveSpread=0,askBelowBid=0,flatBars=0,weekendFlatBars=0;
 const spreads=[],flatRuns=[];
 let run=null;
 const n=Math.min(bid.length,ask.length);
 for(let i=0;i<n;i++){
  const b=bid[i],a=ask[i],expectedTs=start+i*60000;
  if(b.timestamp!==expectedTs||a.timestamp!==expectedTs||b.timestamp!==a.timestamp)timestampMismatch++;
  for(const x of [b,a])if(x.high<Math.max(x.open,x.close)||x.low>Math.min(x.open,x.close)||x.high<x.low)ohlcInvalid++;
  if(a.open<b.open||a.high<b.high||a.low<b.low||a.close<b.close)askBelowBid++;
  const spread=a.close-b.close;spreads.push(spread);if(spread<=0)nonpositiveSpread++;
  const flat=b.open===b.high&&b.high===b.low&&b.low===b.close;
  if(flat){
   flatBars++;
   const dow=new Date(b.timestamp).getUTCDay();if(dow===0||dow===6)weekendFlatBars++;
   if(run&&run.price===b.close&&run.end===b.timestamp-60000){run.end=b.timestamp;run.minutes++;}
   else{if(run)flatRuns.push(run);run={start:b.timestamp,end:b.timestamp,minutes:1,price:b.close};}
  }else if(run){flatRuns.push(run);run=null;}
 }
 if(run)flatRuns.push(run);
 if(timestampMismatch)errors.push("TIMESTAMP_SEQUENCE_OR_PAIR_MISMATCH");
 if(ohlcInvalid)errors.push("INVALID_OHLC");
 if(nonpositiveSpread)errors.push("NONPOSITIVE_CLOSE_SPREAD");
 if(askBelowBid)errors.push("ASK_BELOW_BID");
 spreads.sort((a,b)=>a-b);
 const longRuns=flatRuns.filter(x=>x.minutes>=30).sort((a,b)=>b.minutes-a.minutes);
 return {
  month,expectedRows:expected,bidRows:bid.length,askRows:ask.length,
  firstTimestamp:bid[0]?.timestamp,lastTimestamp:bid.at(-1)?.timestamp,
  timestampMismatch,ohlcInvalid,nonpositiveSpread,askBelowBid,
  flatBars,flatPct:+(flatBars/Math.max(1,n)*100).toFixed(2),weekendFlatBars,
  flatRunCount:flatRuns.length,longFlatRunCount:longRuns.length,
  longestFlatRuns:longRuns.slice(0,8).map(x=>({...x,startUtc:new Date(x.start).toISOString(),endUtc:new Date(x.end).toISOString()})),
  closeSpread:{min:percentile(spreads,0),p50:percentile(spreads,.5),p95:percentile(spreads,.95),p99:percentile(spreads,.99),max:percentile(spreads,1)},
  errors,ok:errors.length===0
 };
}
function runAudit(files){
 const months=[];
 for(const item of files){
  const bid=parseBars(fs.readFileSync(item.bid,"utf8"));
  const ask=parseBars(fs.readFileSync(item.ask,"utf8"));
  months.push(auditMonth(bid,ask,item.month));
 }
 months.sort((a,b)=>a.month.localeCompare(b.month));
 const totalRows=months.reduce((s,m)=>s+m.bidRows,0);
 const flatBars=months.reduce((s,m)=>s+m.flatBars,0);
 return {ok:months.length===12&&months.every(m=>m.ok),source:"Market-Data-Lab XAUUSD Dukascopy M1 bid/ask monthly CSVs",period:"2025-01 through 2025-12",months:months.length,totalRows,flatBars,flatPct:+(flatBars/Math.max(1,totalRows)*100).toFixed(2),errors:months.flatMap(m=>m.errors.map(e=>m.month+":"+e)),monthReports:months,
 limitations:["A clean calendar-minute sequence does not mean every minute was tradable; repeated flat OHLC bars include market closures/no-quote intervals.","The repository metadata documents Dukascopy via dukascopy-node, but this audit does not independently authenticate the original provider feed.","Bid/ask OHLC extrema are not synchronized tick-by-tick, so close spread is a proxy and not an exact executable spread at every price level.","A separate broker's daily bars are only a coarse cross-check because daily session boundaries differ."]};
}
if(require.main===module){
 const files=[];
 for(let m=1;m<=12;m++){const key="2025_"+String(m).padStart(2,"0");files.push({month:key,bid:"data/raw/2025/bid/xauusd_bid_m1_"+key+".csv",ask:"data/raw/2025/ask/xauusd_ask_m1_"+key+".csv"});}
 const report=runAudit(files);console.log(JSON.stringify(report,null,2));if(!report.ok)process.exit(1);
}
module.exports={parseBars,auditMonth,runAudit};
