/**
 * Historical ICT sweep-episode sensitivity replay; report only. CI artifact records sensitivity, not signals.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {diagnoseMSS}=require("./ict-mss-diagnostic");
const {analyzeSweepEpisodes}=require("./ict-sweep-episodes");
const file=process.argv[2];
if(!file||!fs.existsSync(file)){console.error("CSV_REQUIRED");process.exit(2);}
const parsed=importHistoricalCSV(fs.readFileSync(file,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
if(!parsed.ok){console.error(JSON.stringify({ok:false,reason:parsed.reason,errors:parsed.errors}));process.exit(1);}
const diagnostic=diagnoseMSS(parsed.candles,{swingLookback:3,liquidityTolerance:0.5});
if(!diagnostic.ok){console.error(JSON.stringify({ok:false,reason:diagnostic.reason}));process.exit(1);}
const episodes=analyzeSweepEpisodes(diagnostic.events,{gapWindowsBars:[1,5,15,30,60],levelDecimals:1});
console.log(JSON.stringify({source:"Mirrored historical BID M1 data; provenance not independently authenticated.",instrument:"XAUUSD",timeframe:"M1",candleCount:parsed.candles.length,diagnosticSweepEventCount:diagnostic.nonAmbiguousSweepCandleEvents,ambiguousEventCount:diagnostic.ambiguousSweepEvents,episodeSensitivity:episodes,caution:"Episode clusters are rounded-price/gap sensitivities, not validated ICT rules. MSS association metrics are event-based and may include stale matches. No strategy or signals changed."},null,2));
