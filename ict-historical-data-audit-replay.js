/**
 * Audit a historical CSV before ICT replay. JSON only, read-only.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {auditHistoricalSeries}=require("./ict-historical-data-audit");
const file=process.argv[2];
if(!file||!fs.existsSync(file)){console.error("CSV_REQUIRED");process.exit(2);}
const parsed=importHistoricalCSV(fs.readFileSync(file,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
if(!parsed.ok){console.error(JSON.stringify({ok:false,reason:parsed.reason,errors:parsed.errors}));process.exit(1);}
const report=auditHistoricalSeries(parsed.candles);
if(!report.ok){console.error(JSON.stringify(report));process.exit(1);}
console.log(JSON.stringify({source:"Downloaded mirrored dataset; vendor provenance not authenticated",instrument:"XAUUSD",timeframe:"M1",...report},null,2));
