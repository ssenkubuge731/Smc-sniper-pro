/**
 * Cross-check XAUUSD M1 bars against independently packaged Dukascopy ticks.
 * Rebuild BID candles from tick data; source is a mirror of Dukascopy raw ticks.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs"),path=require("node:path"),zlib=require("node:zlib"),readline=require("node:readline");
const {importHistoricalCSV}=require("./ict-csv-loader");
const primaryFile=process.argv[2],tickDir=process.argv[3];
if(!primaryFile||!tickDir||!fs.existsSync(primaryFile)||!fs.existsSync(tickDir)){console.error("INPUT_MISSING");process.exit(2);}
const primary=importHistoricalCSV(fs.readFileSync(primaryFile,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
if(!primary.ok){console.error(JSON.stringify(primary,null,2));process.exit(1);}
const primaryMap=new Map(primary.candles.map(c=>[c.timestamp,c]));
const minuteBars=new Map();let ticks=0,invalid=0,first=null,last=null;
async function ingest(file){
 const stream=fs.createReadStream(file).pipe(zlib.createGunzip());
 const rl=readline.createInterface({input:stream,crlfDelay:Infinity});
 let header=true;
 for await(const line of rl){
  if(header){header=false;continue;}
  if(!line.trim())continue;
  const cols=line.split(",");
  if(cols.length<3){invalid++;continue;}
  const ts=Date.parse(cols[0].trim().replace(" ","T")+"Z"),bid=Number(cols[2]);
  if(!Number.isFinite(ts)||!Number.isFinite(bid)||bid<=0){invalid++;continue;}
  const date=new Date(ts);
  if(date.getUTCFullYear()!==2025||date.getUTCMonth()!==0)continue;
  ticks++;first??=ts;last=ts;
  const key=Math.floor(ts/60000)*60000;
  let b=minuteBars.get(key);
  if(!b)minuteBars.set(key,b={timestamp:key,open:bid,high:bid,low:bid,close:bid,tickCount:0});
  b.high=Math.max(b.high,bid);b.low=Math.min(b.low,bid);b.close=bid;b.tickCount++;
 }
}
(async()=>{
 for(const file of fs.readdirSync(tickDir).filter(f=>f.endsWith(".csv.gz")).sort())await ingest(path.join(tickDir,file));
 const ticksBars=[...minuteBars.values()].sort((a,b)=>a.timestamp-b.timestamp);
 const matches=[];
 for(const t of ticksBars){const p=primaryMap.get(t.timestamp);if(p)matches.push({t,p});}
 function calc(items){const ds=items.map(({t,p})=>Math.max(...["open","high","low","close"].map(k=>Math.abs(t[k]-p[k])))).sort((a,b)=>a-b);return {n:items.length,exact:items.filter(({t,p})=>["open","high","low","close"].every(k=>t[k]===p[k])).length,median:ds.length?ds[Math.floor((ds.length-1)*.5)]:null,p95:ds.length?ds[Math.floor((ds.length-1)*.95)]:null,max:ds.at(-1)??null,within0_01:ds.filter(x=>x<=.01).length,within0_05:ds.filter(x=>x<=.05).length,within0_10:ds.filter(x=>x<=.10).length};}
 const offsetResults=[];
 for(let off=-180;off<=180;off++){
  const shifted=ticksBars.map(t=>({...t,timestamp:t.timestamp+off*60000}));
  const m=[];for(const t of shifted){const p=primaryMap.get(t.timestamp);if(p)m.push({t,p});}
  offsetResults.push({offsetMinutes:off,...calc(m)});
 }
 offsetResults.sort((a,b)=>(a.median??Infinity)-(b.median??Infinity)||b.n-a.n);
 const report={status:"REPORT_ONLY",instrument:"XAUUSD",period:"2025-01",timezone:"UTC",tickSource:{repository:"Touhid-HZ/xauusd-tick-data-2025",sourceClaim:"Dukascopy Bank SA public raw ticks",caveat:"Packaging/mirror, not an independently authenticated feed; it is useful for independently rebuilding M1 bars."},counts:{tickRows: ticks,invalidRows:invalid,rebuiltBidM1Bars:ticksBars.length,primaryM1Bars:primary.candles.length,overlapBars:matches.length,primaryBarsMissingFromTickRebuild:primary.candles.length-matches.length,tickBarsMissingFromPrimary:ticksBars.length-matches.length,firstTickUTC:first?new Date(first).toISOString():null,lastTickUTC:last?new Date(last).toISOString():null},sameTimestamp:calc(matches),bestOffsets:offsetResults.slice(0,5),validation:{enoughOverlap:matches.length>=1000,ticksPresent:ticks>0,chronological: ticksBars.every((b,i)=>!i||b.timestamp>ticksBars[i-1].timestamp),ohlcValid:ticksBars.every(b=>b.high>=Math.max(b.open,b.close,b.low)&&b.low<=Math.min(b.open,b.close,b.high)),noInterpolation:true,provenanceIndependentVendorConfirmed:false}};
 report.status=report.validation.enoughOverlap&&report.validation.ticksPresent&&report.validation.chronological&&report.validation.ohlcValid?"COMPARISON_COMPLETED":"BLOCKED";
 console.log(JSON.stringify(report,null,2));
 if(report.status==="BLOCKED")process.exitCode=1;
})().catch(e=>{console.error(e.stack||String(e));process.exitCode=1;});
