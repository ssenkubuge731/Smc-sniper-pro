"use strict";
const assert=require("node:assert/strict");
const {easternWallClockToEpoch,parseCsv,deriveH4,loadAnnotations,summarize}=require("../scripts/crt-gc-tbs-model1-replay.cjs");
assert.equal(easternWallClockToEpoch("2025-01-15 18:00"),Date.parse("2025-01-15T23:00:00Z"));
assert.equal(easternWallClockToEpoch("2025-07-15 18:00"),Date.parse("2025-07-15T22:00:00Z"));
const rows=[];
for(let i=0;i<16;i++){const mins=1080+i*15,day=1+Math.floor(mins/1440),clock=mins%1440,hh=String(Math.floor(clock/60)).padStart(2,"0"),mm=String(clock%60).padStart(2,"0");rows.push("2025-01-"+String(day).padStart(2,"0")+" "+hh+":"+mm+",100,102,99,101,10");}
const parsed=parseCsv("datetime_et,open,high,low,close,volume\n"+rows.join("\n"));
assert.equal(parsed.length,16);
const derived=deriveH4(parsed);
assert.equal(derived.h4.length,1);
assert.deepEqual([derived.h4[0].open,derived.h4[0].high,derived.h4[0].low,derived.h4[0].close,derived.h4[0].volume],[100,102,99,101,160]);
assert.equal(loadAnnotations("/tmp/crt-gc-no-annotations.json").size,0);
assert.deepEqual(summarize([]),{resolvedTrades:0,openTrades:0,wins:0,losses:0,winRatePct:null,expectancyR:null,profitFactor:null,grossOnly:true,costsDeducted:false});

// Structural candidate generation must not become a trade without all five
// human-verified HTF context gates.
const {scanCandidates}=require("../scripts/crt-gc-tbs-model1-replay.cjs");
const base=Date.parse("2025-01-02T00:00:00Z");
const ref={timestamp:base,open:100,high:130,low:90,close:105,completed:true,timeframe:"H4"};
const sweep={timestamp:base+4*3600000,open:100,high:109,low:89,close:100,completed:true,timeframe:"H4"};
const ltf=[
 {timestamp:base+8*3600000,open:92,high:100,low:89,close:95,completed:true,timeframe:"M15"},
 {timestamp:base+8*3600000+900000,open:95,high:100,low:94,close:99,completed:true,timeframe:"M15"},
 {timestamp:base+8*3600000+1800000,open:99,high:102,low:98,close:101,completed:true,timeframe:"M15"}
];
const scan=scanCandidates([ref,sweep],ltf,new Map());
assert.equal(scan.counts.breakoutCloseCandidates,1);
assert.equal(scan.counts.humanVerifiedCandidates,0);
assert.equal(scan.counts.trades,0);
assert.equal(scan.candidates[0].contextEvidenceStatus,"WAIT");
assert.equal(scan.waitReasons.CONTEXT_EVIDENCE_UNAVAILABLE,1);


// A later session after a weekend/omitted short-session window is not the
// immediately following H4 candle and must not generate a CRT setup.
const gapScan=scanCandidates([ref,{...sweep,timestamp:base+56*3600000}],ltf,new Map());
assert.equal(gapScan.counts.htfSweepCandidates,0);
assert.equal(gapScan.counts.trades,0);
assert.equal(gapScan.waitReasons.H4_SEQUENCE_GAP,1);


const riskScan=scanCandidates([{...ref,high:110},sweep],ltf,new Map());
assert.equal(riskScan.counts.preflightRejectedCandidates,1);
assert.equal(riskScan.counts.riskQualifiedCandidates,0);
assert.equal(riskScan.candidates[0].preflightReason,"CRT_TBS_TARGETS_NOT_AHEAD");
assert.equal(riskScan.counts.trades,0);

console.log("GC CRT replay unit tests passed");
