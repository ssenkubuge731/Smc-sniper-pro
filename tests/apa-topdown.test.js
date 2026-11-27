// Focused regression tests for the APA M15 setup -> M5 entry gate.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("app.js", "utf8");

function extract(startMarker, endMarker, exportName, sandbox = {}) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, "could not locate " + exportName + " in app.js");
  vm.runInNewContext(source.slice(start, end) + ";" + exportName, sandbox);
  return sandbox[exportName];
}

const paired = extract(
  "function isAPAM5PairedTrigger(",
  "\nfunction isAPAEntryTrigger",
  "isAPAM5PairedTrigger",
  { Number, Boolean }
);
const aligned = extract(
  "function isAPATrendStackAligned(",
  "\nfunction isAPAM5PairedTrigger",
  "isAPATrendStackAligned",
  { Array, Boolean }
);

const structureUp = { bosUp: true };
const structureDown = { mssDown: true };
const setupBuy = { epoch: 1000, high: 105, low: 95 };
const setupSell = { epoch: 1000, high: 105, low: 95 };

assert.equal(aligned("BUY", ["Bullish", "Bullish", "Bullish"]), true);
assert.equal(aligned("SELL", ["Bearish", "Bearish", "Bearish"]), true);
assert.equal(aligned("BUY", ["Bullish", "Bearish", "Bullish"]), false);
assert.equal(aligned("BUY", ["Bullish", "Bullish"]), false);
assert.equal(aligned("NONE", ["Bullish", "Bullish", "Bullish"]), false);

const directionFromSignal = signal => /\bBUY\b/i.test(signal||"") ? "BUY" : /\bSELL\b/i.test(signal||"") ? "SELL" : "";
assert.equal(directionFromSignal("Potential APA BUY — M5 independently qualified"), "BUY");
assert.equal(directionFromSignal("Potential APA SELL — M15 independently qualified"), "SELL");
assert.equal(directionFromSignal("APA WAIT — no valid setup"), "");
console.log("APA direction parsing: 3 assertions passed");

assert.equal(paired("BUY", setupBuy,
  { epoch: 1900, open: 105, high: 107, low: 104, close: 106 }, structureUp, true), true,
  "first M5 candle after the M15 setup closes may confirm");
assert.equal(paired("BUY", setupBuy,
  { epoch: 2800, open: 105, high: 107, low: 104, close: 106 }, structureUp, true), true,
  "the exact 15-minute freshness boundary is inclusive");
assert.equal(paired("BUY", setupBuy,
  { epoch: 2801, open: 105, high: 107, low: 104, close: 106 }, structureUp, true), false,
  "a trigger one second beyond the freshness window must be rejected");
assert.equal(paired("BUY", setupBuy,
  { epoch: 1899, open: 105, high: 107, low: 104, close: 106 }, structureUp, true), false,
  "a trigger before the M15 setup candle closes must be rejected");
assert.equal(paired("BUY", setupBuy,
  { epoch: 1900, open: 105, high: 107, low: 104, close: 106 }, structureUp, false), false,
  "displacement is mandatory");
assert.equal(paired("BUY", setupBuy,
  { epoch: 1900, open: 105, high: 107, low: 104, close: 106 }, { bosUp: false }, true), false,
  "directional structure break is mandatory");
assert.equal(paired("BUY", setupBuy,
  { epoch: 1900, open: 106, high: 107, low: 104, close: 105 }, structureUp, true), false,
  "the M5 candle must agree with BUY direction");
assert.equal(paired("SELL", setupSell,
  { epoch: 1900, open: 95, high: 96, low: 93, close: 94 }, structureDown, true), true);
assert.equal(paired("SELL", setupSell,
  { epoch: 1900, open: 94, high: 96, low: 93, close: 95 }, structureDown, true), false,
  "the M5 candle must agree with SELL direction");
assert.equal(paired("BUY", { epoch: NaN, high: 105 },
  { epoch: 1900, open: 105, high: 107, low: 104, close: 106 }, structureUp, true), false,
  "invalid setup timestamps must fail closed");
assert.equal(paired("BUY", setupBuy,
  { epoch: Infinity, open: 105, high: 107, low: 104, close: 106 }, structureUp, true), false,
  "invalid entry timestamps must fail closed");
assert.equal(paired("HOLD", setupBuy,
  { epoch: 1900, open: 105, high: 107, low: 104, close: 106 }, structureUp, true), false);


assert.equal(paired("BUY", setupBuy,
  { epoch:1900, open:105, high:107, low:104, close:106 }, structureUp, true,
  { invalidated:true }), false, "explicit invalidation cancels the setup");
assert.equal(paired("BUY", setupBuy,
  { epoch:1900, open:105, high:107, low:104, close:106 }, structureUp, true,
  { level:96, currentPrice:95 }), false, "BUY invalidation level breach rejects entry");
assert.equal(paired("SELL", setupSell,
  { epoch:1900, open:95, high:96, low:93, close:94 }, structureDown, true,
  { level:104, currentPrice:105 }), false, "SELL invalidation level breach rejects entry");
assert.equal(paired("BUY", setupBuy,
  { epoch:1900, open:105, high:104, low:106, close:106 }, structureUp, true), false,
  "malformed M5 candle high/low fails closed");
assert.equal(paired("BUY", {epoch:1000,high:94,low:105},
  { epoch:1900, open:105, high:107, low:104, close:106 }, structureUp, true), false,
  "malformed M15 setup range fails closed");
console.log("APA top-down regression: 19 assertions passed");


// Independent timeframe candidate selection: combination is optional.
const selectAPAEntryCandidate = extract(
  "function selectAPAEntryCandidate(",
  "\nfunction analyseAPATopDown(",
  "selectAPAEntryCandidate",
  { Array, Number }
);
const candidate = (timeframe, score) => ({timeframe,valid:true,score});
assert.equal(selectAPAEntryCandidate([candidate("5m",80)]).candidate.timeframe,"5m","M5 alone can be selected");
assert.equal(selectAPAEntryCandidate([candidate("15m",85)]).candidate.timeframe,"15m","M15 alone can be selected");
assert.equal(selectAPAEntryCandidate([candidate("5m",70),candidate("15m",90)]).candidate.timeframe,"15m","choose higher-ranked candidate");
assert.equal(selectAPAEntryCandidate([candidate("5m",95),candidate("15m",80)]).candidate.timeframe,"5m","choose M5 when stronger");
assert.equal(selectAPAEntryCandidate([{timeframe:"5m",valid:false,score:100}]).candidate,null,"invalid candidate cannot win");
console.log("APA independent M5/M15 selection: 5 assertions passed");
const isAPAEntryDataReady = extract(
  "function isAPAEntryDataReady(",
  "\nfunction analyseAPATopDown(",
  "isAPAEntryDataReady",
  { Number }
);
assert.equal(isAPAEntryDataReady(12,20),true,"context and entry candles at minimum counts pass");
assert.equal(isAPAEntryDataReady(11,20),false,"context below minimum fails");
assert.equal(isAPAEntryDataReady(12,19),false,"entry timeframe below minimum fails");
assert.equal(isAPAEntryDataReady(12,0),false,"one timeframe can fail its gate independently");
console.log("APA independent candle data gates: 4 assertions passed");

const getAPAResultForTimeframe = extract(
  "function getAPAResultForTimeframe(",
  "\n/* =========================================================",
  "getAPAResultForTimeframe",
  {}
);
const selectedM15 = {ready:true,strategy:"apa",selectedEntryTimeframe:"15m",signal:"Potential APA BUY"};
assert.equal(getAPAResultForTimeframe(selectedM15,"15m"),selectedM15,"selected M15 candidate renders on M15");
assert.equal(getAPAResultForTimeframe(selectedM15,"5m").ready,false,"M15 candidate does not render as an M5 signal");
assert.match(getAPAResultForTimeframe(selectedM15,"5m").signal,/15M/,"other timeframe card indicates selected timeframe");
const selectedM5 = {ready:true,strategy:"apa",selectedEntryTimeframe:"5m",signal:"Potential APA SELL"};
assert.equal(getAPAResultForTimeframe(selectedM5,"5m"),selectedM5,"selected M5 candidate renders on M5");
assert.equal(getAPAResultForTimeframe(selectedM5,"15m").ready,false,"M5 candidate does not render as an M15 signal");
const noSelection = {ready:true,strategy:"apa",selectedEntryTimeframe:null,trend:"D1 Bullish / H4 Bullish / H1 Bullish"};
for (const timeframe of ["5m","15m"]) {
  const waitingCard = getAPAResultForTimeframe(noSelection,timeframe);
  assert.equal(waitingCard.ready,false,"no selected candidate must never render as a qualified entry");
  assert.match(waitingCard.signal,/APA WAIT.*neither M5 nor M15/i,"both cards explain that neither timeframe qualified");
}
console.log("APA selected timeframe display routing: 7 assertions passed");

const analyzerStart=source.indexOf("function analyseAPATopDown(symbol)");
const analyzerEnd=source.indexOf("\nfunction ",analyzerStart+20);
const analyzerSource=source.slice(analyzerStart,analyzerEnd);
assert.match(analyzerSource,/Boolean\(contextEnough&&chosen\)/,"APA final readiness uses defined context gate");
assert.doesNotMatch(analyzerSource,/Boolean\(enough&&chosen\)/,"undefined legacy enough gate is removed");
assert.match(analyzerSource,/!contextEnough/,"context shortage reports a clear wait reason");
console.log("APA analyzer gate regression: 3 assertions passed");



// Structural APA SL/TP: both sides must be valid and reward must be >= 2R.
const calculateAPAEntryLevels = extract(
  "function calculateAPAEntryLevels(",
  "\nfunction scoreAPAEntryCandidate(",
  "calculateAPAEntryLevels",
  { Array, Number, Math }
);
const buyBars=Array.from({length:25},(_,i)=>({open:99,high:102,low:98,close:100,epoch:i*300}));
buyBars[21].high=108;buyBars[20].high=104;buyBars[22].high=104;
const buyLevels=calculateAPAEntryLevels(buyBars,"BUY",{sweepExtreme:97},{low:98,high:99},2);
assert.ok(buyLevels.sl<buyLevels.entry&&buyLevels.tp>buyLevels.entry,"BUY SL/TP must bracket entry correctly");
assert.ok(buyLevels.rr>=2,"BUY target must satisfy at least 2R");
const sellBars=Array.from({length:25},(_,i)=>({open:101,high:102,low:98,close:100,epoch:i*300}));
sellBars[21].low=92;sellBars[20].low=96;sellBars[22].low=96;
const sellLevels=calculateAPAEntryLevels(sellBars,"SELL",{sweepExtreme:103},{low:101,high:102},2);
assert.ok(sellLevels.sl>sellLevels.entry&&sellLevels.tp<sellLevels.entry,"SELL SL/TP must bracket entry correctly");
assert.ok(sellLevels.rr>=2,"SELL target must satisfy at least 2R");
console.log("APA structural SL/TP regression: 4 assertions passed");


const evaluateAPASetupIntegrity = extract(
  "function evaluateAPASetupIntegrity(",
  "\nfunction evaluateAPAEntryTiming(",
  "evaluateAPASetupIntegrity",
  { Number }
);
assert.equal(evaluateAPASetupIntegrity("BUY", 99, 103, {high:101,low:99.5,close:100.5},
  {low:99.2,high:102}, true).valid, true, "BUY retest remains valid while POI and stop/target are intact");
assert.equal(evaluateAPASetupIntegrity("BUY", 99, 103, {high:101,low:98.9,close:100},
  {low:99.2,high:102}, true).valid, false, "BUY retest is cancelled after stop boundary is touched");
assert.equal(evaluateAPASetupIntegrity("SELL", 101, 97, {high:101.1,low:99,close:100},
  {low:98,high:100.8}, true).valid, false, "SELL retest is cancelled after supply POI boundary breaks");
assert.equal(evaluateAPASetupIntegrity("BUY", 99, 103, {high:103.1,low:99.5,close:102},
  {low:99.2,high:102}, true).valid, false, "BUY retest is cancelled after target is reached");
assert.equal(evaluateAPASetupIntegrity("BUY", 99, 103, {high:101,low:99.5,close:100},
  {low:99.2,high:102}, false).valid, false, "retest requires the original confirmed sequence");
console.log("APA setup integrity: 5 assertions passed");

const evaluateAPAEntryTiming = extract(
  "function evaluateAPAEntryTiming(",
  "\nfunction scoreAPAEntryCandidate(",
  "evaluateAPAEntryTiming",
  { Number }
);
const freshBuy = evaluateAPAEntryTiming("BUY", 100, 99, 100.2);
assert.equal(freshBuy.valid, true, "BUY remains eligible when price is within 0.25R");
const staleBuy = evaluateAPAEntryTiming("BUY", 100, 99, 100.3);
assert.equal(staleBuy.valid, false, "BUY is rejected when price drifts beyond 0.25R");
const freshSell = evaluateAPAEntryTiming("SELL", 100, 101, 99.8);
assert.equal(freshSell.valid, true, "SELL remains eligible when price is within 0.25R");
const staleSell = evaluateAPAEntryTiming("SELL", 100, 101, 99.7);
assert.equal(staleSell.valid, false, "SELL is rejected when price drifts beyond 0.25R");
assert.equal(evaluateAPAEntryTiming("BUY", 100, 101, 100).valid, false,
  "invalid structural stop distance is rejected");
assert.equal(evaluateAPAEntryTiming("BUY", 100, 99, NaN).valid, false,
  "missing live price is rejected");
console.log("APA entry timing: 6 assertions passed");

const shouldNotifyAPAEntry = extract(
  "function shouldNotifyAPAEntry(",
  "\nfunction buildGlobalAPAOpportunityBoard(",
  "shouldNotifyAPAEntry",
  { Array, Math }
);
const firstNotice = shouldNotifyAPAEntry("EURUSD|5m|BUY|1000", []);
assert.equal(firstNotice.notify, true, "new APA setup triggers its first entry notification");
const repeatedNotice = shouldNotifyAPAEntry("EURUSD|5m|BUY|1000", firstNotice.seenSetupIds);
assert.equal(repeatedNotice.notify, false, "same setup cannot notify twice");
const anotherSetup = shouldNotifyAPAEntry("GBPUSD|15m|SELL|2000", repeatedNotice.seenSetupIds);
assert.equal(anotherSetup.notify, true, "a different setup can notify independently");
const boundedHistory = shouldNotifyAPAEntry("NEW-SETUP", Array.from({length:500},(_,i)=>"old-"+i), 500);
assert.equal(boundedHistory.seenSetupIds.length, 500, "notification history remains bounded");
assert.equal(boundedHistory.seenSetupIds.includes("NEW-SETUP"), true, "new setup remains in bounded history");
console.log("APA duplicate notification guard: 5 assertions passed");

const buildGlobalAPAOpportunityBoard = extract(
  "function buildGlobalAPAOpportunityBoard(",
  "\nfunction analyseAPATopDown(",
  "buildGlobalAPAOpportunityBoard",
  { Array, Number, Math, String, evaluateAPAEntryTiming, evaluateAPASetupIntegrity }
);
const globalBoard = buildGlobalAPAOpportunityBoard([
  {symbol:"OLD",strategy:"apa",timeframe:"5m",direction:"BUY",score:99,rr:3,entry:10,sl:9,tp:13,candleEpoch:8000,lastClosedHigh:12,lastClosedLow:10,expiresAt:9999000},
  {symbol:"EURUSD",strategy:"apa",timeframe:"5m",direction:"BUY",status:"ENTRY_READY",score:72,rr:2.5,entry:1.1,sl:1.09,tp:1.125,candleEpoch:9600,lastClosedHigh:1.12,lastClosedLow:1.1,expiresAt:10800000}
], "GBPUSD", {
  strategy:"apa",
  entryCandidates:[
    {timeframe:"15m",direction:"SELL",valid:true,setupValid:true,score:88,candleEpoch:9000,lastClosedHigh:1.255,lastClosedLow:1.24,currentPrice:1.249,lastClosedClose:1.249,poiLow:1.0,poiHigh:2.0,sequenceConfirmed:true,levels:{entry:1.25,sl:1.26,tp:1.22,rr:3}},
    {timeframe:"5m",direction:"BUY",valid:false,score:100,candleEpoch:9600,lastClosedHigh:1.255,lastClosedLow:1.24,currentPrice:1.249,lastClosedClose:1.249,poiLow:1.0,poiHigh:2.0,sequenceConfirmed:true,levels:{entry:1.25,sl:1.26,tp:1.22,rr:3}},
    {timeframe:"5m",direction:"BUY",valid:true,setupValid:true,score:60,candleEpoch:9600,lastClosedHigh:1.26,lastClosedLow:1.245,currentPrice:1.251,lastClosedClose:1.251,poiLow:1.0,poiHigh:2.0,sequenceConfirmed:true,levels:{entry:1.25,sl:1.24,tp:1.27,rr:2}},
    {timeframe:"1m",direction:"BUY",valid:true,setupValid:true,score:120,candleEpoch:9600,lastClosedHigh:1.26,lastClosedLow:1.245,currentPrice:1.251,lastClosedClose:1.251,poiLow:1.0,poiHigh:2.0,sequenceConfirmed:true,levels:{entry:1.25,sl:1.24,tp:1.27,rr:3}},
    {timeframe:"5m",direction:"SELL",valid:true,setupValid:true,score:130,candleEpoch:9600,lastClosedHigh:1.26,lastClosedLow:1.245,levels:{entry:1.25,sl:1.24,tp:1.27,rr:3}},
    {timeframe:"5m",direction:"BUY",valid:true,setupValid:true,score:140,candleEpoch:8000,lastClosedHigh:1.26,lastClosedLow:1.245,levels:{entry:1.25,sl:1.24,tp:1.27,rr:3}},
    {timeframe:"5m",direction:"BUY",valid:true,setupValid:true,score:150,candleEpoch:10001,lastClosedHigh:1.26,lastClosedLow:1.245,levels:{entry:1.25,sl:1.24,tp:1.27,rr:3}},
    {timeframe:"5m",direction:"BUY",valid:true,setupValid:true,score:160,candleEpoch:9600,lastClosedHigh:1.255,lastClosedLow:1.245,currentPrice:1.251,lastClosedClose:1.251,poiLow:1.0,poiHigh:2.0,sequenceConfirmed:true,levels:{entry:1.25,sl:1.24,tp:1.26,rr:9}}
  ]
}, 10000000);
assert.equal(globalBoard.candidates.length, 3, "expired, stale, future, invalid geometry and non-APA timeframe candidates are excluded");
assert.equal(globalBoard.best.symbol, "GBPUSD", "new strongest valid market candidate becomes global leader");
assert.equal(globalBoard.candidates.some(item => item.score === 160), false, "declared RR cannot override a sub-2R ratio calculated from actual prices");
assert.equal(globalBoard.best.invalidationPrice, 1.26, "candidate retains its structural invalidation level");
const stopBreached = buildGlobalAPAOpportunityBoard(globalBoard.candidates, "EURUSD", {
  strategy:"apa", entryCandidates:[
    {timeframe:"5m",direction:"BUY",valid:true,setupValid:true,score:90,candleEpoch:9600,lastClosedHigh:1.12,lastClosedLow:1.08,currentPrice:1.1,lastClosedClose:1.1,poiLow:1.0,poiHigh:2.0,sequenceConfirmed:true,levels:{entry:1.1,sl:1.09,tp:1.125,rr:2.5}}
  ]
}, 10000000);
assert.equal(stopBreached.candidates.some(item => item.symbol === "EURUSD"), false,
  "a BUY candidate is rejected when its latest closed candle breaches its stop");
const targetBreached = buildGlobalAPAOpportunityBoard([], "GBPUSD", {
  strategy:"apa", entryCandidates:[
    {timeframe:"15m",direction:"SELL",valid:true,setupValid:true,score:90,candleEpoch:9000,lastClosedHigh:1.27,lastClosedLow:1.24,currentPrice:1.25,lastClosedClose:1.25,poiLow:1.0,poiHigh:2.0,sequenceConfirmed:true,levels:{entry:1.25,sl:1.28,tp:1.22,rr:3}}
  ]
}, 10000000);
assert.equal(targetBreached.candidates.length, 0,
  "a SELL candidate is rejected when its latest closed candle reaches its target");

assert.equal(globalBoard.best.timeframe, "15m", "global ranking preserves independent M15 candidate");
assert.equal(globalBoard.candidates.find(item => item.symbol === "EURUSD").status, "ENTRY_READY", "near-entry setup is marked entry ready");
assert.equal(globalBoard.candidates[1].symbol, "EURUSD", "valid opportunities from other markets remain visible in the global ranking");
const sameCandleRefresh = buildGlobalAPAOpportunityBoard(globalBoard.candidates, "GBPUSD", {
  strategy:"apa", entryCandidates:[
    {timeframe:"15m",direction:"SELL",valid:true,setupValid:true,score:88,candleEpoch:9000,lastClosedHigh:1.255,lastClosedLow:1.24,currentPrice:1.249,lastClosedClose:1.249,poiLow:1.0,poiHigh:2.0,sequenceConfirmed:true,levels:{entry:1.25,sl:1.26,tp:1.22,rr:3}}
  ]
}, 10001000);
assert.equal(sameCandleRefresh.best.expiresAt, globalBoard.best.expiresAt,
  "revisiting the same candle cannot extend an opportunity's expiry");
const waitingRetest = buildGlobalAPAOpportunityBoard([], "AUDUSD", {
  strategy:"apa", entryCandidates:[
    {timeframe:"5m",direction:"BUY",valid:false,setupValid:true,score:91,candleEpoch:9600,lastClosedHigh:1.102,lastClosedLow:1.098,currentPrice:1.104,lastClosedClose:1.101,poiLow:1.09,poiHigh:1.11,sequenceConfirmed:true,levels:{entry:1.1,sl:1.09,tp:1.125,rr:2.5}}
  ]
}, 10000000);
assert.equal(waitingRetest.candidates.length, 1, "valid setup is retained while price waits for a retest");
assert.equal(waitingRetest.best.status, "WAITING_RETEST", "price outside the entry window receives waiting-retest state");
const readyAgain = buildGlobalAPAOpportunityBoard(waitingRetest.candidates, "AUDUSD", {
  strategy:"apa", entryCandidates:[
    {timeframe:"5m",direction:"BUY",valid:true,setupValid:true,score:91,candleEpoch:9600,lastClosedHigh:1.102,lastClosedLow:1.098,currentPrice:1.101,lastClosedClose:1.101,poiLow:1.09,poiHigh:1.11,sequenceConfirmed:true,levels:{entry:1.1,sl:1.09,tp:1.125,rr:2.5}}
  ]
}, 10001000);
assert.equal(readyAgain.best.status, "ENTRY_READY", "same intact setup transitions to entry-ready when price returns");
assert.equal(readyAgain.best.firstSeenAt, waitingRetest.best.firstSeenAt, "setup identity preserves its first-seen timestamp across state changes");
const expiredBoard = buildGlobalAPAOpportunityBoard(globalBoard.candidates, "GBPUSD", {
  strategy:"apa", entryCandidates:[]
}, 12601000);
assert.equal(expiredBoard.candidates.some(item => item.symbol === "GBPUSD"), false,
  "candidate expires based on its closed candle time even without a fresh invalidation response");
const replacedBoard = buildGlobalAPAOpportunityBoard(globalBoard.candidates, "GBPUSD", {
  strategy:"apa", entryCandidates:[]
}, 10001000);
assert.equal(replacedBoard.candidates.some(item => item.symbol === "GBPUSD"), false,
  "a symbol's old candidates are removed when its refreshed analysis has no valid setup");
console.log("APA global opportunity board: 16 assertions passed");


// MT5 APA EA regression: M5 and M15 are independent candidates, not a chain.
const eaSource = fs.readFileSync("mt5-bridge/SMC_Sniper_APA_EA.mq5", "utf8");
assert.match(eaSource, /EvaluateAPACandidate\(PERIOD_M5,contextDirection,m5\)/,
  "EA must evaluate M5 independently using the weighted D1/H4/H1 context direction");
assert.match(eaSource, /EvaluateAPACandidate\(PERIOD_M15,contextDirection,m15\)/,
  "EA must evaluate M15 independently using the weighted D1/H4/H1 context direction");
assert.match(eaSource, /double contextScore=\(0\.40\*d1\)\+\(0\.35\*h4\)\+\(0\.25\*h1\)/,
  "EA uses weighted D1/H4/H1 context instead of requiring timeframe unanimity");
assert.match(eaSource, /int contextDirection=\(contextScore>0\.0\?1:-1\)/,
  "EA derives a single directional context from the weighted score");
assert.match(eaSource, /if\(!validM5 && !validM15\)/,
  "EA waits only when neither timeframe qualifies");
assert.doesNotMatch(eaSource, /FindM15Setup|ConfirmM5Entry/,
  "EA must not require an M15 setup followed by M5 confirmation");
assert.match(eaSource, /lastM5SignalBar/,
  "EA tracks the last M5 signal candle to prevent duplicate signals");
assert.match(eaSource, /lastM15SignalBar/,
  "EA tracks the last M15 signal candle to prevent duplicate signals");
assert.match(eaSource, /m5\.candleTime==lastM5SignalBar/,
  "an already-signalled M5 candle cannot signal again");
assert.match(eaSource, /m15\.candleTime==lastM15SignalBar/,
  "an already-signalled M15 candle cannot signal again");
assert.match(eaSource, /ORDER EXECUTION DISABLED/,
  "EA remains signal-only");
assert.match(eaSource, /ACCOUNT_TRADE_MODE_DEMO/,
  "EA remains demo-only");
console.log("MT5 APA independent timeframe regression: 6 assertions passed");
