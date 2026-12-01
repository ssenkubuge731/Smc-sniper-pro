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
const {isFlatCandle,flatRunLengths,filterLongFlatRuns}=require("./ict-data-quality");
const file=process.argv[2];
if(!file || !fs.existsSync(file)){console.error("DATA_FILE_MISSING");process.exit(2);}
const raw=fs.readFileSync(file,"utf8");
const imported=importHistoricalCSV(raw,{instrument:"XAUUSD",timeframe:"M1"});
if(!imported.ok){console.error(JSON.stringify({ok:false,reason:imported.reason,errors:imported.errors,validCandles:imported.validCandles},null,2));process.exit(1);}
const candles=imported.candles;
const flatCandles=candles.filter(isFlatCandle).length;
const flatStreaks=flatRunLengths(candles).map(s=>({...s,startUtc:new Date(candles[s.start].timestamp).toISOString(),endUtc:new Date(candles[s.end].timestamp).toISOString()}));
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
const filtered=filterLongFlatRuns(candles,5);
const filteredReplay=runICTReplay({instrument:"XAUUSD",mode:"intraday",timeframe:"M1",candles:filtered.candles,config:cfg,windowCandles:500,evaluationInterval:5});
const statusPercentages=replay.replay.statusCounts;\nconst report={
 ok:true,source:"Public Dukascopy-derived mirror; bid M1 CSV (source provenance not independently authenticated)",
 file:path.basename(file),instrument:"XAUUSD",timeframe:"M1",timezone:"UTC",
 candleCount:candles.length,
 startUtc:new Date(candles[0].timestamp).toISOString(),
 endUtc:new Date(candles.at(-1).timestamp).toISOString(),
 firstTimestamp:candles[0].timestamp,lastTimestamp:candles.at(-1).timestamp,
 validation:{chronological:true,duplicates:0,malformedRows:0,ohlcGeometryValid:true,
  flatCandles,flatCandlePercent:Number((flatCandles/candles.length*100).toFixed(2)),flatStreakCount:flatStreaks.length,maxFlatStreakBars:flatStreaks.length?Math.max(...flatStreaks.map(s=>s.length)):0,flatStreakSamples:flatStreaks.sort((a,b)=>b.length-a.length).slice(0,20),longFlatRunBarsAtLeast5:flatStreaks.filter(s=>s.length>=5).reduce((n,s)=>n+s.length,0),
  gapsOverOneMinute:gaps.length,largestGapMinutes:gaps.length?Math.max(...gaps.map(g=>g.minutes)):0,
  gapSamples:gaps.slice(0,20)},
 replay:{raw:{signal:replay.signal,reason:replay.reason,...replay.replay,statusPercentages:Object.fromEntries(Object.entries(replay.replay.statusCounts).map(([k,v])=>[k,Number((v/replay.replay.evaluatedPrefixes*100).toFixed(2))]))},sensitivityFiltered:{removedBars:filtered.removedBars,removedRuns:filtered.removedRuns,thresholdFlatRunBars:filtered.threshold,remainingCandles:filtered.candles.length,signal:filteredReplay.signal,reason:filteredReplay.reason,...filteredReplay.replay,statusPercentages:Object.fromEntries(Object.entries(filteredReplay.replay.statusCounts).map(([k,v])=>[k,Number((v/filteredReplay.replay.evaluatedPrefixes*100).toFixed(2))]))}}
};
console.log(JSON.stringify(report,null,2));
