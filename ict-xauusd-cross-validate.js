/**
 * Compare XAUUSD January 2025 M1 OHLC from two public archives.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {importHistoricalCSV}=require("./ict-csv-loader");
const basePath=process.argv[2], altDir=process.argv[3];
if(!basePath||!altDir||!fs.existsSync(basePath)||!fs.existsSync(altDir)){console.error("INPUT_MISSING");process.exit(2);}
const base=importHistoricalCSV(fs.readFileSync(basePath,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
if(!base.ok){console.error(JSON.stringify({baseImport:base},null,2));process.exit(1);}
function parseAlt(file){
 const rows=fs.readFileSync(file,"utf8").trim().split(/\r?\n/); const header=rows.shift().split(",").map(x=>x.trim().toLowerCase());
 const col=k=>header.indexOf(k); const ts=col("timestamp"),dt=col("datetime_utc"),oi=col("open"),hi=col("high"),lo=col("low"),ci=col("close");
 if([oi,hi,lo,ci].some(i=>i<0)||(ts<0&&dt<0))throw Error("ALT_SCHEMA_INVALID:"+file);
 return rows.map(line=>{const c=line.split(",");let t=ts>=0?Number(c[ts]):Date.parse(c[dt]+"Z");if(ts>=0&&t<1e12)t*=1000;
 return {timestamp:t,open:Number(c[oi]),high:Number(c[hi]),low:Number(c[lo]),close:Number(c[ci])};})
 .filter(c=>Number.isFinite(c.timestamp)&&[c.open,c.high,c.low,c.close].every(Number.isFinite));
}
const altFiles=fs.readdirSync(altDir).filter(f=>f.endsWith(".csv")).sort();
const alt=altFiles.flatMap(f=>parseAlt(path.join(altDir,f))).sort((a,b)=>a.timestamp-b.timestamp);
const map=new Map(alt.map(c=>[c.timestamp,c])); const overlaps=[];
for(const c of base.candles){const d=map.get(c.timestamp);if(d)overlaps.push({a:c,b:d});}
const diffs=overlaps.flatMap(({a,b})=>["open","high","low","close"].map(k=>Math.abs(a[k]-b[k])));
const exact=overlaps.filter(({a,b})=>["open","high","low","close"].every(k=>a[k]===b[k])).length;
const priceDiffs=overlaps.map(({a,b})=>Math.max(Math.abs(a.open-b.open),Math.abs(a.high-b.high),Math.abs(a.low-b.low),Math.abs(a.close-b.close)));
const offsetAudit=[];
const altByTime=new Map(alt.map(c=>[c.timestamp,c]));
function measureOffset(offsetMinutes){
 const matches=[];
 for(const a of base.candles){const b=altByTime.get(a.timestamp-offsetMinutes*60000);if(b)matches.push({a,b});}
 const closeDiffs=matches.map(x=>Math.abs(x.a.close-x.b.close)).sort((a,b)=>a-b);
 return {offsetMinutes,matchedBars:matches.length,medianCloseDifference:closeDiffs.length?closeDiffs[Math.floor((closeDiffs.length-1)*.5)]:null,p95CloseDifference:closeDiffs.length?closeDiffs[Math.floor((closeDiffs.length-1)*.95)]:null,exactCloseMatches:matches.filter(x=>x.a.close===x.b.close).length};
}
for(let offsetMinutes=-720;offsetMinutes<=720;offsetMinutes+=15)offsetAudit.push(measureOffset(offsetMinutes));
offsetAudit.sort((a,b)=>a.medianCloseDifference-b.medianCloseDifference||b.matchedBars-a.matchedBars);
const coarseBest=offsetAudit[0].offsetMinutes;
const fine=[];
for(let offsetMinutes=Math.max(-720,coarseBest-15);offsetMinutes<=Math.min(720,coarseBest+15);offsetMinutes++)fine.push(measureOffset(offsetMinutes));
fine.sort((a,b)=>a.medianCloseDifference-b.medianCloseDifference||b.matchedBars-a.matchedBars);
offsetAudit.splice(0,offsetAudit.length,...fine.slice(0,5),...offsetAudit.filter(x=>Math.abs(x.offsetMinutes-coarseBest)>15).slice(0,5));
offsetAudit.sort((a,b)=>a.medianCloseDifference-b.medianCloseDifference||b.matchedBars-a.matchedBars);
const sorted=[...priceDiffs].sort((a,b)=>a-b);
const percentile=p=>sorted.length?sorted[Math.min(sorted.length-1,Math.floor((sorted.length-1)*p))]:null;
const report={ok:true,verdict:"NOT_VALIDATED",period:"2025-01",instrument:"XAUUSD",timeframe:"M1",timezone:"UTC",
 sources:[{name:"Primary",file:path.basename(basePath),provenance:"Public Dukascopy-derived mirror; bid OHLC; upstream origin not authenticated"},{name:"Comparison archive",repository:"parshant65-lang/Gold-XAUUSD-1m-2020-2025-Historical-Data",provenance:"GitHub archive; README describes XAUUSD M1 UTC tick-volume data, but original broker/vendor provenance not independently verified"}],
 counts:{primaryBars:base.candles.length,comparisonBars:alt.length,overlapBars:overlaps.length,primaryOnly:base.candles.length-overlaps.length,comparisonOnly:alt.length-overlaps.length,exactOHLCMatches:exact,exactMatchPercent:overlaps.length?Number((exact/overlaps.length*100).toFixed(3)):null},
 differences:{maxBarAbsoluteOHLCDifference:sorted.at(-1)||null,median:percentile(.5),p95:percentile(.95),p99:percentile(.99),mean:diffs.length?Number((diffs.reduce((s,x)=>s+x,0)/diffs.length).toFixed(6)):null,matchWithin0_01:priceDiffs.filter(x=>x<=0.01).length,matchWithin0_05:priceDiffs.filter(x=>x<=0.05).length,matchWithin0_10:priceDiffs.filter(x=>x<=0.10).length,offsetAuditBest5:offsetAudit.slice(0,5)},
 checks:{overlapSufficient:overlaps.length>=1000,rangeConsistent:overlaps.length>0,comparisonChronological:alt.every((c,i)=>i===0||c.timestamp>alt[i-1].timestamp),ohlcValid:alt.every(c=>c.high>=Math.max(c.open,c.close,c.low)&&c.low<=Math.min(c.open,c.close,c.high)),sameTimestampCloseAgreement:percentile(.5)<=0.05,possibleTimestampOffsetMinutes:offsetAudit[0]?.offsetMinutes??null,sourceEquivalenceNotEstablished:exact!==overlaps.length}};
if(!report.checks.overlapSufficient||!report.checks.comparisonChronological||!report.checks.ohlcValid)report.ok=false;
report.verdict=report.counts.exactOHLCMatches===report.counts.overlapBars&&report.counts.overlapBars>0?"CANDLE_MATCH":"NOT_VALIDATED";
console.log(JSON.stringify(report,null,2)); if(!report.ok)process.exitCode=1;
