/**
 * January 2025 XAUUSD historical bounded episode-MSS sensitivity replay.
 * Compact report-only output; no signals or execution.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {diagnoseMSS}=require("./ict-mss-diagnostic");
const {analyzeBoundedEpisodeMSS}=require("./ict-episode-mss-bounded");
const file=process.argv[2];
if(!file||!fs.existsSync(file)){console.error("CSV_REQUIRED");process.exit(2);}
const parsed=importHistoricalCSV(fs.readFileSync(file,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
if(!parsed.ok){console.error(JSON.stringify({ok:false,reason:parsed.reason,errors:parsed.errors}));process.exit(1);}
const d=diagnoseMSS(parsed.candles,{swingLookback:3,liquidityTolerance:0.5});
if(!d.ok){console.error(JSON.stringify({ok:false,reason:d.reason}));process.exit(1);}
const r=analyzeBoundedEpisodeMSS(d.events,{gapWindowsBars:[1,5,15,30,60],mssLagWindowsBars:[5,15,30,60],levelDecimals:1});
if(!r.ok){console.error(JSON.stringify(r));process.exit(1);}
const summary=Object.fromEntries(Object.entries(r.gapSensitivity).map(([gap,v])=>[gap,{episodeCount:v.episodeCount,episodesWithAnyCandidate:v.episodesWithAnyCandidate,lagSensitivity:Object.fromEntries(Object.entries(v.lagSensitivity).map(([lag,x])=>[lag,{matchedEpisodes:x.matchedEpisodes,matchRatePct:x.matchRatePct,uniqueMSSCount:x.uniqueMSSCount,medianLagBars:x.medianLagBars}]))}]));
console.log(JSON.stringify({source:"Mirrored historical BID M1 data; provenance not independently authenticated.",instrument:"XAUUSD",timeframe:"M1",candleCount:parsed.candles.length,diagnosticSweepEventCount:d.nonAmbiguousSweepCandleEvents,ambiguousEventCount:d.ambiguousSweepEvents,summary,caution:"Strictly chronological MSS, lag capped, unique MSS per episode per window; shortest-lag-first greedy matching. Pool identity approximates direction plus rounded level. These are associations, not validated ICT setups."},null,2));
