"use strict";
/** Historical MSS diagnostic; report only, not strategy optimization or signals. */
const fs=require("node:fs"),{importHistoricalCSV}=require("./ict-csv-loader"),{diagnoseMSS}=require("./ict-mss-diagnostic");
const filename=process.argv[2];if(!filename||!fs.existsSync(filename)){console.error("CSV_REQUIRED");process.exit(2);}
const parsed=importHistoricalCSV(fs.readFileSync(filename,"utf8"),{instrument:"XAUUSD",timeframe:"M1"});
if(!parsed.ok){console.error(JSON.stringify({ok:false,reason:parsed.reason,errors:parsed.errors}));process.exit(1);}
const report=diagnoseMSS(parsed.candles,{swingLookback:3,liquidityTolerance:0.5});
console.log(JSON.stringify({source:"Mirrored historical BID M1 data; provenance not independently authenticated.",instrument:"XAUUSD",timeframe:"M1",report,caution:"Variant counts are hypothesis diagnostics, not validated ICT rules, trade performance, or signals. Same-candle and wick alternatives require owner review; raw data is unchanged."},null,2));
