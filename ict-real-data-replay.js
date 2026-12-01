/**
 * Real historical CSV validation + ICT observational replay.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 * Usage: node ict-real-data-replay.js path/to/xauusd.csv
 */
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {runICTReplay}=require("./ict-replay");
const file=process.argv[2];
if(!file || !fs.existsSync(file)){console.error("DATA_FILE_MISSING");process.exit(2);}
const raw=fs.readFileSync(file,"utf8");
const imported=importHistoricalCSV(raw,{instrument:"XAUUSD",timeframe:"M1"});
if(!imported.ok){console.error(JSON.stringify({ok:false,reason:imported.reason,errors:imported.errors,validCandles:imported.validCandles},null,2));process.exit(1);}
const candles=imported.candles;
const flatCandles=candles.filter(c=>c.open===c.high&&c.high===c.low&&c.low===c.close).length;
const gaps=[];
for(let i=1;i<candles.length;i++){
 const delta=candles[i].timestamp-candles[i-1].timestamp;
 if(delta>60000)gaps.push({from:candles[i-1].timestamp,to:candles[i].timestamp,minutes:delta/60000});
}
const cfg={
 swingLookback:3,liquidityTolerance:0.5,
 displacementBodyRatio:0.6,minimumDisplacementRange:1,
 fvgInvalidationRule:"CLOSE_BEYOND_FAR_EDGE",
 setupInvalidationRule:"CLOSE_BEYOND_SWEEP_EXTREME",
 maximumSetupAgeBars:100
};
const replay=runICTReplay({instrument:"XAUUSD",mode:"intraday",timeframe:"M1",candles,config:cfg,windowCandles:500,evaluationInterval:5});
const report={
 ok:true,source:"Dukascopy public historical candles via dukascopy-node",
 file:path.basename(file),instrument:"XAUUSD",timeframe:"M1",timezone:"UTC",
 candleCount:candles.length,
 startUtc:new Date(candles[0].timestamp).toISOString(),
 endUtc:new Date(candles.at(-1).timestamp).toISOString(),
 firstTimestamp:candles[0].timestamp,lastTimestamp:candles.at(-1).timestamp,
 validation:{chronological:true,duplicates:0,malformedRows:0,ohlcGeometryValid:true,
  flatCandles,flatCandlePercent:Number((flatCandles/candles.length*100).toFixed(2)),
  gapsOverOneMinute:gaps.length,largestGapMinutes:gaps.length?Math.max(...gaps.map(g=>g.minutes)):0,
  gapSamples:gaps.slice(0,20)},
 replay:{signal:replay.signal,reason:replay.reason,...replay.replay}
};
console.log(JSON.stringify(report,null,2));
