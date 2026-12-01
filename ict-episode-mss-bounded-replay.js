/**
 * January 2025 XAUUSD historical bounded episode-MSS sensitivity replay.
 * Report-only; no signals or execution.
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
const report=analyzeBoundedEpisodeMSS(d.events,{gapWindowsBars:[1,5,15,30,60],mssLagWindowsBars:[5,15,30,60],levelDecimals:1});
if(!report.ok){console.error(JSON.stringify(report));process.exit(1);}
console.log(JSON.stringify({source:"Mirrored historical BID M1 data; provenance not independently authenticated.",instrument:"XAUUSD",timeframe:"M1",candleCount:parsed.candles.length,diagnosticSweepEventCount:d.nonAmbiguousSweepCandleEvents,ambiguousEventCount:d.ambiguousSweepEvents,episodeMSS:report,caution:"Association is greedy shortest-lag-first and strictly chronological, with unique MSS indices and tested maximum lag windows. Pool identity is approximated by direction plus rounded price; this is sensitivity research, not a validated ICT setup or trading rule."},null,2));
