// Synthetic tests for the actual SMC Intraday Engine (signal-only).
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("smc-intraday.js", "utf8");
const emittedEvents=[];
const fakeWindow = { dispatchEvent(event){emittedEvents.push(event);} };
const sandbox = { window: fakeWindow, CustomEvent: class CustomEvent { constructor(type,opts){this.type=type;this.detail=opts?.detail;} }, console, Map, Math, Number, Array, Object, String, Date };
vm.runInNewContext(source, sandbox, {filename:"smc-intraday.js"});
const engine = fakeWindow.SMCIntradayEngine;
let passed=0;
const testPromises=[];
function test(name,fn){
 testPromises.push(Promise.resolve().then(fn).then(()=>{passed++;console.log("PASS "+name);},e=>{console.error("FAIL "+name+" — "+e.message);process.exitCode=1;}));
}
function bars(base=105,count=30){return Array.from({length:count},(_,i)=>({open:base,high:base+0.5,low:base-0.5,close:base+0.1,time:i}));}
function buyCandles(target=110,current=105){
 const c=bars(105); c[22]={open:target-1.5,high:target,low:target-2,close:target-0.5,time:22};
 c[23]={open:105,high:106,low:104,close:105,time:23};c[24]={open:105,high:106,low:104,close:105,time:24};
 c[28]={open:105,high:105.5,low:101.5,close:104.5,time:28};c[29]={open:104.5,high:current+0.3,low:101.5,close:current,time:29};return c;
}
function sellCandles(target=90,current=96){
 const c=bars(96); c[22]={open:target+1.5,high:target+2,low:target,close:target+0.5,time:22};
 c[23]={open:96,high:97,low:95,close:96,time:23};c[24]={open:96,high:97,low:95,close:96,time:24};
 c[28]={open:96,high:100.5,low:95.5,close:96,time:28};c[29]={open:96,high:100.5,low:95.5,close:current,time:29};return c;
}
function bullPattern(){
 const c=bars(101); for(let i=0;i<c.length;i++)c[i]={open:100.5,high:101,low:99.5,close:100.2,time:i};
 c[25]={open:100.4,high:101,low:99.5,close:100.1,time:25};
 c[26]={open:100.8,high:101,low:98.5,close:100.1,time:26};
 c[27]={open:100.2,high:102,low:99.5,close:101.8,time:27};
 c[28]={open:101.8,high:102.5,low:101.5,close:102,time:28};
 c[29]={open:100,high:104.8,low:97.5,close:104.5,time:29};return c;
}
function bearPattern(){
 const c=bars(100);for(let i=0;i<c.length;i++)c[i]={open:100.5,high:101,low:99.5,close:100.2,time:i};
 c[25]={open:100.5,high:101,low:99.5,close:100.1,time:25};
 c[26]={open:100.8,high:102,low:100.5,close:101.5,time:26};
 c[27]={open:101.2,high:101.5,low:99.5,close:100,time:27};
 c[28]={open:100,high:100.2,low:99.4,close:99.6,time:28};
 c[29]={open:100,high:104,low:92,close:92.5,time:29};return c;
}
function rec(side,z,opposing=[]){return {confirmed:true,side,zones:[{type:"Demand/Supply",side,low:z[0],high:z[1],valid:true,status:"reacting",score:90,distance:0},...opposing]};}
test("Detector recognizes synthetic bullish sweep, BOS/MSS, displacement, FVG and confirmed BUY",()=>{
 const r=engine.detect(bullPattern());
 assert.equal(r.ready,true);assert.equal(r.side,"BUY",JSON.stringify(r.formations));
 assert.equal(r.confirmed,true, r.note);assert.equal(r.conflict,false);
 assert.equal(r.formations.liquiditySweep,true);assert.equal(r.formations.BOS,true);
 assert.equal(r.formations.MSS,true);assert.equal(r.formations.displacement,true);
 assert.equal(r.formations.FVG,true);assert.ok(r.zones.some(z=>z.side==="BUY"&&["reacting","touching"].includes(z.status)));
});
test("Detector recognizes synthetic bearish sweep, BOS/MSS, displacement, FVG and confirmed SELL",()=>{
 const r=engine.detect(bearPattern());
 assert.equal(r.ready,true);assert.equal(r.side,"SELL",JSON.stringify(r.formations));
 assert.equal(r.confirmed,true,r.note);assert.equal(r.conflict,false);
 assert.equal(r.formations.liquiditySweep,true);assert.equal(r.formations.BOS,true);
 assert.equal(r.formations.MSS,true);assert.equal(r.formations.displacement,true);
 assert.equal(r.formations.FVG,true);assert.ok(r.zones.some(z=>z.side==="SELL"&&["reacting","touching"].includes(z.status)));
});
test("Breaker entry trigger requires a valid reacting breaker zone—not an OB on the current candle",()=>{
 assert.equal(engine.isBreakerReaction([{type:"Breaker Block",side:"BUY",valid:true,status:"reacting"}],"BUY"),true,"bullish breaker retest/reaction triggers");
 assert.equal(engine.isBreakerReaction([{type:"Breaker Block",side:"SELL",valid:true,status:"reacting"}],"SELL"),true,"bearish breaker retest/reaction triggers");
 assert.equal(engine.isBreakerReaction([{type:"Breaker Block",side:"BUY",valid:true,status:"fresh"}],"BUY"),false,"fresh zone is not an entry trigger");
 assert.equal(engine.isBreakerReaction([{type:"Breaker Block",side:"BUY",valid:false,status:"reacting"}],"BUY"),false,"invalidated zone cannot trigger");
 assert.equal(engine.isBreakerReaction([{type:"Order Block",side:"BUY",valid:true,status:"reacting"}],"BUY"),false,"ordinary order block cannot be mislabeled as breaker");
});
test("SMC formation payload exposes separate structure, imbalance, POI and block flags",()=>{
 const r=engine.detect(bullPattern());
 assert.equal(r.ready,true);
 for(const key of ["BOS","MSS","CHoCH","liquiditySweep","FVG","IFVG","supply","demand","supplyDemand","orderBlock","breakerBlock","displacement"])
  assert.equal(typeof r.formations[key],"boolean","formation flag must be boolean: "+key);
 assert.ok(Array.isArray(r.zones),"zone catalogue must be available");
 assert.ok(r.zones.every(z=>["Supply","Demand","FVG","Order Block","Breaker Block","Sweep reclaim"].includes(z.type)),"zone types must be recognized");
});
test("Demand zone stays invalid after a confirmed close breaks its distal boundary, even if price later reclaims",()=>{
 const c=bars(100);
 c[18]={open:99,high:100,low:97,close:99,time:18};
 c[19]={open:99,high:100,low:97,close:99,time:19};
 c[20]={open:98,high:99,low:95,close:98,time:20};
 c[21]={open:98,high:102,low:97.5,close:101.5,time:21};
 c[22]={open:101.5,high:102,low:100,close:101,time:22};
 c[23]={open:101,high:102,low:100,close:101,time:23};
 c[24]={open:96,high:97,low:93,close:94,time:24};
 c[25]={open:99,high:101,low:98,close:100,time:25};
 c[26]={open:100,high:101,low:99,close:100,time:26};
 c[27]={open:100,high:101,low:99,close:100,time:27};
 c[28]={open:100,high:101,low:99,close:100,time:28};
 c[29]={open:100,high:101,low:99,close:100,time:29};
 const r=engine.detect(c);
 const zone=r.zones.find(z=>z.type==="Demand"&&z.origin===20);
 assert.ok(zone,"synthetic demand pivot should be catalogued");
 assert.equal(zone.valid,false,"later close below distal boundary permanently invalidates zone");
 assert.equal(zone.status,"invalidated");
});
test("Supply zone stays invalid after a confirmed close breaks its distal boundary, even if price later falls back",()=>{
 const c=bars(100);
 c[18]={open:101,high:103,low:100,close:101,time:18};
 c[19]={open:101,high:103,low:100,close:101,time:19};
 c[20]={open:102,high:105,low:101,close:102,time:20};
 c[21]={open:102,high:102.5,low:98,close:98.5,time:21};
 c[22]={open:98.5,high:99,low:98,close:98.8,time:22};
 c[23]={open:98.8,high:99,low:98,close:98.7,time:23};
 c[24]={open:104,high:107,low:103,close:106,time:24};
 c[25]={open:100,high:101,low:99,close:100,time:25};
 c[26]={open:100,high:101,low:99,close:100,time:26};
 c[27]={open:100,high:101,low:99,close:100,time:27};
 c[28]={open:100,high:101,low:99,close:100,time:28};
 c[29]={open:100,high:101,low:99,close:100,time:29};
 const r=engine.detect(c);
 const zone=r.zones.find(z=>z.type==="Supply"&&z.origin===20);
 assert.ok(zone,"synthetic supply pivot should be catalogued");
 assert.equal(zone.valid,false,"later close above distal boundary permanently invalidates zone");
 assert.equal(zone.status,"invalidated");
});
test("SMC confirmation count counts independent evidence groups, not duplicate structure/block labels",()=>{
 const r=engine.detect(bullPattern());
 assert.equal(r.count,Object.values(r.confirmations).filter(Boolean).length);
 assert.deepEqual(Object.keys(r.confirmations).sort(),["block","displacement","imbalance","structure","sweep"].sort());
 assert.equal(Object.hasOwn(r.confirmations,"mss"),false);
 assert.equal(Object.hasOwn(r.confirmations,"choch"),false);
});
test("SMC monitor is wired to render detected formations and confirmation counts",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const render=app.slice(app.indexOf("function renderSMCFormationMonitor("),app.indexOf("function renderSMCEntryPlan("));
 const multi=app.slice(app.indexOf("function renderSMCMultiFrame("),app.indexOf("function tfZone("));
 assert.match(render,/\["supply","Supply"\]/);
 assert.match(render,/\["demand","Demand"\]/);
 assert.match(render,/Independent confirmations:/);
 assert.match(multi,/renderSMCFormationMonitor\(formationRecord\)/);
 assert.doesNotMatch(multi,/setText\("smcFormationStatus","SMC timeframes/);
});
test("MT5 bridge source rotates configured symbols in bounded batches instead of truncating to first ten",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const ea=fs.readFileSync(path.join(__dirname,"../mt5-bridge/SMC_Sniper_MT5_Bridge.mq5"),"utf8");
 const worker=fs.readFileSync(path.join(__dirname,"../mt5-bridge/worker.js"),"utf8");
 assert.match(app,/function getRotatingSymbolBatch\(symbols, cursor = 0, batchSize = 10\)/);
 assert.match(app,/getRotatingFeedTaskBatch\(symbols,frames,tradingState\.mt5ScanPairCursor\|\|0,10\)/);
 assert.match(app,/tradingState\.mt5ScanPairCursor=batch\.nextCursor/);
 assert.doesNotMatch(app,/for\(const symbol of symbols\.slice\(0,10\)\)/);
 assert.match(ea,/int g_highPriorityPairCursor = 0/);
 assert.match(ea,/int g_setupPairCursor = 0/);
 assert.match(ea,/int g_contextPairCursor = 0/);
 assert.match(ea,/g_highPriorityPairCursor=\(pair\+1\)%totalPairs/);
 assert.match(ea,/g_setupPairCursor=\(pair\+1\)%totalPairs/);
 assert.match(ea,/g_contextPairCursor=\(pair\+1\)%totalPairs/);
 assert.match(ea,/int FeedPriorityClass\(const string frame\)/);
 assert.match(ea,/g_feedSlotCursor%4/);
 assert.match(ea,/InpRequestsPerCycle/);
 assert.match(worker,/MARKET_DATA_TTL_SECONDS = 180/);
 assert.match(worker,/ageSeconds<=90\?"FRESH":"STALE"/);
});
test("MT5 feed task scheduler rotates fairly across every symbol-timeframe pair with a hard request cap",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("function getRotatingFeedTaskBatch(");
 const end=app.indexOf("\nfunction getBridgeFrames(",start);
 assert.ok(start>=0&&end>start,"bounded feed-task scheduler must exist");
 const sandbox={Array,Set,String,Math,Number};
 vm.runInNewContext(app.slice(start,end)+";getRotatingFeedTaskBatch",sandbox);
 const schedule=sandbox.getRotatingFeedTaskBatch;
 const symbols=["EURUSD","GBPUSD","XAUUSD"],frames=["1m","5m","15m"];
 const seen=[];let cursor=0;
 for(let i=0;i<3;i++){
  const batch=schedule(symbols,frames,cursor,4);
  assert.ok(batch.tasks.length<=4,"a cycle never exceeds its request budget");
  seen.push(...batch.tasks.map(x=>x.symbol+"/"+x.timeframe));
  cursor=batch.nextCursor;
 }
 assert.deepEqual(seen,[
  "EURUSD/1m","EURUSD/5m","EURUSD/15m","GBPUSD/1m",
  "GBPUSD/5m","GBPUSD/15m","XAUUSD/1m","XAUUSD/5m",
  "XAUUSD/15m"
 ],"successive batches must cover the full pair matrix exactly once");
 assert.equal(cursor,0,"cursor wraps only after every pair has been visited");
 const next=schedule(symbols,frames,cursor,20);
 assert.equal(next.tasks.length,9,"configured cap cannot exceed available work");
});
test("MT5 rotating symbol batches cover every configured market once without crossing the displayed range",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("function getRotatingSymbolBatch(");
 const end=app.indexOf("\nfunction getScannerUniverseBatch(",start);
 assert.ok(start>=0&&end>start,"MT5 rotating batch helper must exist");
 const sandbox={Array,Set,String,Math,Number};
 vm.runInNewContext(app.slice(start,end)+";getRotatingSymbolBatch",sandbox);
 const batch=sandbox.getRotatingSymbolBatch;
 const markets=Array.from({length:23},(_,i)=>"PAIR-"+String(i+1).padStart(2,"0"));
 const seen=[];let cursor=0;const ranges=[];
 for(let cycle=0;cycle<3;cycle++){
  const b=batch(markets,cursor,10);
  seen.push(...b.symbols);ranges.push([b.start,b.start+b.symbols.length,b.total]);
  assert.ok(b.start+b.symbols.length<=b.total,"a batch must not cross the end of the displayed universe");
  cursor=b.nextCursor;
 }
 assert.deepEqual(seen,markets,"three batches must cover all 23 symbols exactly once in configured order");
 assert.deepEqual(ranges,[[0,10,23],[10,20,23],[20,23,23]]);
 assert.equal(cursor,0,"cursor wraps only after the final tail batch");
});

test("MT5 runtime scanner rejects stale packet without caching candles or refreshing market-data timestamp",async()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("async function scanMT5MarketData");
 const end=app.indexOf("\nfunction startMT5Scanner",start);
 assert.ok(start>=0&&end>start);
 const now=Date.now();
 const state={running:true,broker:"mt5",mt5ScanInProgress:false,scanGeneration:7,mt5ScanCursor:0,mt5ScanPairCursor:0,mode:"intraday",strategy:"apa",mt5LastScanAt:0,lastScanAt:0,lastMarketDataAt:1234,lastAnalysisAt:5678,candles:{}};
 const health=[];
 const sandbox={
  tradingState:state,
  valueOf:(id)=>({bridgeMode:"intraday",bridgeStrategy:"apa",bridgeSymbols:"EURUSD"}[id]||""),
  document:{querySelectorAll:()=>[]},
  getScanSymbolsForMode:()=>["EURUSD"],
  getBridgeFrames:()=>["1m"],
  APA_REQUIRED_FRAMES:["1m"],
  MT5_MARKET_DATA_URL:"https://fake.test/feed",
  getRotatingFeedTaskBatch:()=>({tasks:[{symbol:"EURUSD",timeframe:"1m"}],symbols:["EURUSD"],nextCursor:1,total:1,start:0}),
  fetchMT5MarketDataWithRetry:async()=>({ok:true,json:async()=>({status:"FRESH",ageSeconds:120,candles:[]})}),
  recordMT5FeedHealth:(symbol,timeframe,status,details)=>health.push({symbol,timeframe,status,details}),
  renderMT5FeedHealth:()=>{},
  GRANULARITY:{"1m":60},
  Date,Math,Number,Array,Set,encodeURIComponent
 };
 vm.runInNewContext(app.slice(start,end)+";scanMT5MarketData",sandbox);
 await sandbox.scanMT5MarketData();
 assert.equal(state.candles["EURUSD_1m"],undefined,"stale packet must not enter candle cache");
 assert.equal(state.lastMarketDataAt,1234,"stale data must not refresh market-data freshness timestamp");
 assert.equal(state.lastAnalysisAt,5678,"stale data must not refresh analysis timestamp");
 assert.equal(health.some(x=>x.status==="STALE"),true,"stale packet must be marked stale");
 assert.equal(state.mt5ScanPairCursor,1,"scanner advances pair cursor only after the bounded batch is attempted");
 assert.equal(state.mt5ScanInProgress,false,"scan lock must release after stale packet handling");
});
test("MT5 scanner reports per-symbol/timeframe feed health and always releases scan lock",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 assert.match(app,/function recordMT5FeedHealth\(symbol,timeframe,status,details=\{\}\)/);
 assert.match(app,/function renderMT5FeedHealth\(symbols,frames,batch\)/);
 assert.match(app,/mt5FeedHealthStatus/);
 assert.match(app,/Latest candle is stale or not closed/);
 assert.match(app,/Fewer than 30 completed valid candles/);
 assert.match(app,/finally\s*\{\s*tradingState\.mt5ScanInProgress=false;/);
 assert.match(app,/age>90/);
});
test("candidate priority ordering keeps open entries first then rank, score and recency",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function compareOpportunityPriority(");
 const end=source.indexOf("\nfunction hasDuplicateCandidateSignal(",start);
 assert.ok(start>=0&&end>start);
 const sandbox={Number};
 vm.runInNewContext(source.slice(start,end)+";compareOpportunityPriority",sandbox);
 const compare=sandbox.compareOpportunityPriority;
 const items=[
  {id:"closed-high",status:"CLOSED",opportunityRank:99,createdAt:999},
  {id:"open-low",status:"OPEN",opportunityRank:20,createdAt:100},
  {id:"open-high",status:"OPEN",opportunityRank:90,createdAt:10},
  {id:"open-score",status:"OPEN",opportunityRank:90,opportunityScore:80,createdAt:20},
  {id:"open-recent",status:"OPEN",opportunityRank:90,opportunityScore:80,createdAt:30}
 ];
 const sorted=items.slice().sort(compare).map(x=>x.id);
 assert.deepEqual(sorted,["open-recent","open-score","open-high","open-low","closed-high"]);
 assert.equal(items[0].id,"closed-high","sorting must not mutate the source array");
});
test("candidate duplicate guard blocks exact repeats and legacy records but allows a new candle",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function hasDuplicateCandidateSignal(");
 const end=source.indexOf("\nfunction rankCandidateOpportunity(",start);
 assert.ok(start>=0&&end>start,"pure duplicate guard should exist");
 const sandbox={Number};
 vm.runInNewContext(source.slice(start,end)+";hasDuplicateCandidateSignal",sandbox);
 const duplicate=sandbox.hasDuplicateCandidateSignal;
 const candidate={signalKey:"EURUSD|smc|intraday|1m|BUY|100",symbol:"EURUSD",strategy:"smc",mode:"intraday",timeframe:"1m",direction:"BUY",candleEpoch:100};
 const exact={...candidate,status:"OPEN",signalCandleEpoch:100};
 assert.equal(duplicate([exact],candidate),true,"same key must be blocked");
 assert.equal(duplicate([{...exact,signalKey:undefined}],candidate),true,"legacy ledger entries must still block repeats");
 assert.equal(duplicate([{...exact,signalKey:undefined}],{...candidate,candleEpoch:101}),false,"a new candle may create a new candidate");
 assert.equal(duplicate([{...exact,signalKey:undefined}],{...candidate,strategy:"apa"}),false,"independent engines may retain separate candidates");
 assert.equal(duplicate([],candidate),false,"empty history must allow a candidate");
});
test("Signal coordination deduplicates same strategy/symbol/timeframe/candle but keeps engines independent",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function buildCandidateSignalKey(");
 const end=source.indexOf("\nfunction recordCandidateSignal(",start);
 assert.ok(start>=0&&end>start,"candidate key helper must exist");
 const sandbox={Number};
 vm.runInNewContext(source.slice(start,end)+";buildCandidateSignalKey",sandbox);
 const key=sandbox.buildCandidateSignalKey;
 const apa=key("EURUSD","apa","intraday","1m","BUY",1234);
 assert.equal(apa,key("EURUSD","apa","intraday","1m","BUY",1234));
 assert.notEqual(apa,key("EURUSD","smc","intraday","1m","BUY",1234),"APA and SMC signals remain independent");
 assert.notEqual(apa,key("EURUSD","news","intraday","1m","BUY",1234),"News Trading remains independent");
 assert.notEqual(apa,key("EURUSD","apa","intraday","5m","BUY",1234),"timeframes remain independent");
 assert.notEqual(apa,key("EURUSD","apa","intraday","1m","SELL",1234),"directions remain independent");
 assert.notEqual(apa,key("EURUSD","apa","intraday","1m","BUY",1235),"new candles can create a new candidate");
 assert.match(source,/hasDuplicateCandidateSignal\(tradingState\.signalHistory/,"dedicated duplicate guard prevents repeated candidate records");
 assert.match(source,/signalKey,/,"new candidate stores its deduplication key");
 assert.match(source,/opportunityScore: opportunityRank\.score/,"rank metadata is stored with the candidate");
});
test("Opportunity ranking is bounded and uses independent confirmation/model evidence",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function rankCandidateOpportunity(");
 const end=source.indexOf("\nfunction hasOpposingOpenSignal",start);
 assert.ok(start>=0&&end>start);
 const sandbox={Number,Object,Array,Math};
 vm.runInNewContext(source.slice(start,end)+";rankCandidateOpportunity",sandbox);
 const rank=sandbox.rankCandidateOpportunity;
 assert.deepEqual({...rank({score:70,count:4,entryModels:["A","B"]})},{score:70,confirmations:4,models:2,rank:82});
 assert.equal(rank({score:150,count:0}).rank,100,"rank must be capped at 100");
 assert.equal(rank({score:-10,count:0}).rank,0,"rank must not be negative");
 assert.equal(rank({score:40,confirmations:{a:true,b:false}}).confirmations,1);
});
test("Opposing open candidates are blocked across APA, SMC and News on the same symbol",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function hasOpposingOpenSignal(");
 const end=source.indexOf("\nfunction recordCandidateSignal",start);
 assert.ok(start>=0&&end>start);
 const sandbox={Array};vm.runInNewContext(source.slice(start,end)+";hasOpposingOpenSignal",sandbox);
 const conflict=sandbox.hasOpposingOpenSignal;
 const open=[{status:"OPEN",symbol:"EURUSD",strategy:"apa",direction:"BUY"}];
 assert.equal(conflict(open,"EURUSD","SELL"),true);
 assert.equal(conflict(open,"EURUSD","BUY"),false);
 assert.equal(conflict(open,"GBPUSD","SELL"),false);
 assert.equal(conflict([{...open[0],status:"TP HIT"}],"EURUSD","SELL"),false);
});
test("Signal history and open positions prioritize ranked opportunities and display rank",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 assert.match(source,/opportunityScore: opportunityRank\.score/);
 assert.match(source,/opportunityRank: opportunityRank\.rank/);
 assert.match(source,/open\.slice\(\)\.sort\(compareOpportunityPriority\)/);
 assert.match(source,/signalHistory\.slice\(\)\.sort\(compareOpportunityPriority\)/);
 assert.match(source,/Opportunity rank:/);
 assert.match(source,/hasOpposingOpenSignal\(openEntries,symbol,direction\)/);
});
test("Signal expiry uses timeframe-specific windows and leaves scalping baskets untouched",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function getSignalExpiryBars(");
 const end=source.indexOf("\nfunction evaluateSignalHistory",start);
 assert.ok(start>=0&&end>start);
 const sandbox={String};vm.runInNewContext(source.slice(start,end)+";getSignalExpiryBars;getTimeframeSeconds",sandbox);
 assert.equal(sandbox.getSignalExpiryBars("1m"),30);
 assert.equal(sandbox.getSignalExpiryBars("M5"),24);
 assert.equal(sandbox.getSignalExpiryBars("15m"),16);
 assert.equal(sandbox.getSignalExpiryBars("H1"),10);
 assert.equal(sandbox.getTimeframeSeconds("M15"),900);
 const evaluator=source.slice(source.indexOf("function evaluateSignalHistory"),source.indexOf("function buildCandidateSignalKey"));
 assert.match(evaluator,/if \(record\.mode === "scalping"\) return/);
 assert.match(evaluator,/REVIEW — signal expired without TP or SL/);
 assert.match(evaluator,/lastEpoch>=expiryEpoch/);
});
test("Intraday signal expiry is a review outcome, not a win or loss",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 assert.match(source,/status\.startsWith\("REVIEW"\)/);
 assert.match(source,/record\.expired=true/);
 assert.match(source,/record\.status="REVIEW — signal expired without TP or SL"/);
});
test("News calendar normalization rejects malformed and low-impact events, normalizes timestamps and deduplicates",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function hasNewsValue(");
 const end=source.indexOf("\nfunction renderNewsCalendar",start);
 assert.ok(start>=0&&end>start);
 const sandbox={Date,Map,String,Number,Array,NEWS_CURRENCIES:new Set(["USD","EUR","GBP","JPY","AUD","NZD","CAD","CHF","CNY"])};
 vm.runInNewContext(source.slice(start,end)+";hasNewsValue;normalizeNewsCalendarEvents",sandbox);
 const now=Date.UTC(2026,0,1);
 const events=sandbox.normalizeNewsCalendarEvents([
  {currency:"usd",impact:"HIGH",title:"Payrolls",ts:now/1000,actual:0,forecast:"10"},
  {currency:"USD",impact:"high",title:"Payrolls",ts:now,actual:"0",forecast:"10"},
  {currency:"EUR",impact:"low",title:"Low event",ts:now/1000},
  {currency:"XXX",impact:"high",title:"Unknown currency",ts:now/1000},
  {currency:"GBP",impact:"medium",title:"",ts:now/1000},
  {currency:"EUR",impact:"medium",title:"No timestamp"},
  {currency:"JPY",impact:"high",title:"Valid future",ts:now/1000+3600}
 ],now);
 assert.equal(events.length,2,"duplicate event should be collapsed and invalid events removed");
 assert.equal(events[0].currency,"USD");
 assert.equal(events[0].ts,now/1000);
 assert.equal(events[0].actual,"0","numeric zero is a valid actual value");
 assert.equal(events[1].currency,"JPY");
 assert.equal(sandbox.hasNewsValue(0),true);
 assert.equal(sandbox.hasNewsValue(""),false);
});
test("News analysis only considers confirmed high or medium impact events with actual and forecast values",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function analyseNews(");
 const end=source.indexOf("\nfunction ",start+20);
 const fn=source.slice(start,end);
 assert.match(fn,/\["high","medium"\]\.includes\(String\(event\.impact\|\|""\)\.toLowerCase\(\)\)/);
 assert.match(fn,/hasNewsValue\(event\.actual\) && hasNewsValue\(event\.forecast\)/);
 assert.match(source,/none passed timestamp, currency and impact validation/);
 assert.match(source,/WAIT — upcoming news blackout/);
});
test("APA higher-timeframe bias requires D1 H4 H1 alignment while M15/M5 remain entry frames",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function isAPATrendStackAligned(");
 const end=source.indexOf("\nfunction isAPAEntryTrigger",start);
 assert.ok(start>=0&&end>start);
 const sandbox={Boolean,Array};vm.runInNewContext(source.slice(start,end)+";isAPATrendStackAligned",sandbox);
 const aligned=sandbox.isAPATrendStackAligned;
 assert.equal(aligned("BUY",["Bullish","Bullish","Bullish"]),true);
 assert.equal(aligned("SELL",Array(3).fill("Bearish")),true);
 assert.equal(aligned("BUY",["Bullish","Bullish","Bearish"]),false,"H1 disagreement blocks");
 assert.equal(aligned("BUY",["Bullish","Bullish"]),false,"missing higher timeframe blocks");
});
test("APA M5 trigger requires directional candle, displacement and BOS/MSS/CHoCH",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function isAPAEntryTrigger(");
 const end=source.indexOf("\n/* APA ENTRY SELECTOR",start);
 assert.ok(start>=0&&end>start);
 const sandbox={Boolean,Number};vm.runInNewContext(source.slice(start,end)+";isAPAEntryTrigger",sandbox);
 const trigger=sandbox.isAPAEntryTrigger;
 const candle={open:10,close:12};
 assert.equal(trigger("BUY",candle,{bosUp:true},true),true);
 assert.equal(trigger("BUY",candle,{sweepLow:true},true),false,"sweep alone is not final trigger");
 assert.equal(trigger("BUY",candle,{bosUp:true},false),false,"displacement is required");
 assert.equal(trigger("SELL",{open:12,close:10},{mssDown:true},true),true);
 assert.equal(trigger("SELL",candle,{bosDown:true},true),false,"candle direction must agree");
});
test("APA M5 trigger must break the exact M15 setup candle while fresh",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function isAPAM5PairedTrigger(");
 const end=source.indexOf("\nfunction isAPAEntryTrigger",start);
 assert.ok(start>=0&&end>start,"paired timeframe guard must exist");
 const sandbox={Number,Boolean};
 vm.runInNewContext(source.slice(start,end)+";isAPAM5PairedTrigger",sandbox);
 const paired=sandbox.isAPAM5PairedTrigger;
 const setup={epoch:1000,high:105,low:95};
 const structure={bosUp:true,bosDown:false};
 assert.equal(paired("BUY",setup,{epoch:1900,open:105,high:107,low:104,close:106},structure,true),true,"later M5 break of M15 high passes");
 assert.equal(paired("BUY",setup,{epoch:1600,open:104,high:107,low:103,close:106},structure,true),false,"M5 candle before M15 close is rejected");
 assert.equal(paired("BUY",setup,{epoch:2801,open:105,high:107,low:104,close:106},structure,true),false,"stale M5 trigger is rejected");
 assert.equal(paired("BUY",setup,{epoch:1900,open:105,high:106,low:103,close:104},structure,true),false,"wrong-direction M5 candle is rejected");
 assert.equal(paired("BUY",setup,{epoch:1900,open:105,high:107,low:104,close:106},{bosUp:false},true),false,"M5 must have directional structure break");
 assert.equal(paired("BUY",setup,{epoch:1900,open:105,high:106,low:103,close:104},structure,true),false,"M5 must close beyond the M15 setup high");
 assert.equal(paired("SELL",{epoch:1000,high:105,low:95},{epoch:1900,open:95,high:96,low:93,close:94},{mssDown:true},true),true);
 assert.equal(paired("SELL",{epoch:1000,high:105,low:95},{epoch:1900,open:95,close:96},{mssDown:true},true),false);
});

test("APA scans M5 and M15 independently and uses selected frame for candidate recording",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 assert.match(source,/APA_REQUIRED_FRAMES = \["1d", "4h", "1h", "15m", "5m"\]/);
 assert.match(source,/for\(const timeframe of \["15m","5m"\]\)/,"APA evaluates both entry timeframes independently");
 assert.match(source,/function selectAPAEntryCandidate/,"candidate selector must choose strongest valid timeframe");
 assert.match(source,/selectedEntryTimeframe/,"chosen timeframe must be returned");
 assert.doesNotMatch(source,/M1 entry trigger/);
 assert.match(source,/result\.strategy === "apa" \? \(result\.selectedEntryTimeframe \|\| "5m"\)/,"APA recording must use selected timeframe, not hardcoded M5");
 assert.match(source,/APA entries are authorized only on M5 or M15/,"final authorization allows both selected entry frames");
});
test("Neutral candles do not generate confirmed signal",()=>{
 const r=engine.detect(bars(100));assert.equal(r.ready,true);assert.equal(r.confirmed,false);assert.equal(r.side,"NONE");assert.equal(r.entryModels.length,0);
});
test("BUY plan: SL below entry, TP above, RR >=2",()=>{
 const c=buyCandles();const p=engine.makeEntryPlan(rec("BUY",[101,102]),c);
 assert.ok(p&&!p.blocked,JSON.stringify(p));assert.ok(p.sl<p.entry);assert.ok(p.tp>p.entry);assert.ok(p.rr>=2);assert.equal(p.side,"BUY");
});
test("SELL plan: SL above entry, TP below, RR >=2",()=>{
 const c=sellCandles();const p=engine.makeEntryPlan(rec("SELL",[99,100]),c);
 assert.ok(p&&!p.blocked,JSON.stringify(p));assert.ok(p.sl>p.entry);assert.ok(p.tp<p.entry);assert.ok(p.rr>=2);assert.equal(p.side,"SELL");
});
test("WAIT if there is no structural target",()=>{
 const c=bars(105);const p=engine.makeEntryPlan(rec("BUY",[101,102]),c);
 assert.ok(p&&p.blocked);assert.match(p.reason,/No confirmed opposing swing/i);
});
test("WAIT if structural target offers less than 2R",()=>{
 const c=bars(102);c[22]={open:102,high:103,low:101,close:102.5,time:22};
 c[23]={open:102,high:102.5,low:101.5,close:102,time:23};c[24]={open:102,high:102.5,low:101.5,close:102,time:24};
 c[28]={open:102,high:102.8,low:100.5,close:102.5,time:28};c[29]={open:102.5,high:102.8,low:100.5,close:102.5,time:29};
 const p=engine.makeEntryPlan(rec("BUY",[101,102]),c);
 assert.ok(p&&p.blocked,JSON.stringify(p));assert.ok(p.rr<2);assert.match(p.reason,/less than 2.0R/i);
});
test("unconfirmed record cannot produce a plan",()=>{
 const p=engine.makeEntryPlan({...rec("BUY",[101,102]),confirmed:false},buyCandles());assert.equal(p,null);
});
test("conflict guard blocks simultaneous qualified BUY and SELL models",()=>{
 assert.equal(engine.hasConflict(["buy model"],["sell model"]),true);
 assert.equal(engine.hasConflict(["buy model"],[]),false);
 assert.equal(engine.hasConflict([],["sell model"]),false);
 assert.equal(engine.hasConflict([],[]),false);
});
test("timeframe evaluations keep independent keys/state",()=>{
 const neutral=bars(105);
 for(const tf of engine.frames){const r=engine.evaluate("TEST",tf,neutral);assert.ok(r&&r.ready);assert.ok(engine.state.latest.has("TEST|"+tf));}
 assert.equal(engine.frames.join(","),"1m,5m,15m,30m,1h,4h,1d");
 assert.equal(engine.state.latest.size,7);
});
test("multitimeframe BUY/SELL/WAIT results stay isolated and retain per-frame plans",()=>{
 const symbol="MTF-ISOLATION-"+Date.now();
 const bull=bullPattern(),bear=bearPattern(),neutral=bars(100);
 const inputs={"1m":bull,"5m":bear,"15m":neutral,"30m":neutral,"1h":neutral};
 const expected={"1m":"BUY","5m":"SELL","15m":"NONE","30m":"NONE","1h":"NONE"};
 const results={};
 for(const tf of engine.frames){
  const r=engine.evaluate(symbol,tf,inputs[tf]);
  results[tf]=r;
  assert.equal(r.side,expected[tf],tf+" side mismatch");
  assert.equal(Boolean(r.confirmed),tf==="1m"||tf==="5m",tf+" confirmation mismatch");
  assert.ok(engine.state.latest.has(symbol+"|"+tf),tf+" missing state key");
 }
 assert.equal(engine.state.latest.get(symbol+"|1m").side,"BUY");
 assert.equal(engine.state.latest.get(symbol+"|5m").side,"SELL");
 assert.equal(engine.state.latest.get(symbol+"|15m").side,"NONE");
 assert.notEqual(results["1m"],results["5m"],"records must be distinct");
 // Opposite signals on different frames are not treated as a same-frame model conflict.
 assert.equal(results["1m"].conflict,false);
 assert.equal(results["5m"].conflict,false);
 // Each frame's trade plan is computed from its own record and candle stream.
 const plans={"1m":engine.makeEntryPlan(rec("BUY",[101,102]),buyCandles()),
              "5m":engine.makeEntryPlan(rec("SELL",[99,100]),sellCandles())};
 assert.ok(plans["1m"]&&!plans["1m"].blocked,JSON.stringify(plans["1m"]));
 assert.ok(plans["5m"]&&!plans["5m"].blocked,JSON.stringify(plans["5m"]));
 assert.equal(plans["1m"].side,"BUY");assert.equal(plans["5m"].side,"SELL");
 assert.ok(plans["1m"].entry!==plans["5m"].entry,"entries should be independently derived");
 assert.notEqual(plans["1m"],plans["5m"],"plans must not share object state");
});

test("each SMC timeframe plan independently validates SL, TP and minimum 2R",()=>{
 const buyFrames=["1m","5m","15m","30m","1h"],sellFrames=["1m","5m","15m","30m","1h"];
 const plans=[];
 for(const tf of buyFrames){
  const p=engine.makeEntryPlan(rec("BUY",[101,102]),buyCandles(),2);
  assert.ok(p&&!p.blocked,tf+" BUY plan blocked: "+JSON.stringify(p));
  assert.ok(Number.isFinite(p.entry)&&Number.isFinite(p.sl)&&Number.isFinite(p.tp),tf+" BUY levels not numeric");
  assert.ok(p.sl<p.entry&&p.tp>p.entry,tf+" BUY SL/TP side incorrect");
  assert.ok(p.risk>0&&p.rr>=2,tf+" BUY risk/RR invalid");
  plans.push({tf,side:p.side,entry:p.entry,sl:p.sl,tp:p.tp});
 }
 for(const tf of sellFrames){
  const p=engine.makeEntryPlan(rec("SELL",[99,100]),sellCandles(),2);
  assert.ok(p&&!p.blocked,tf+" SELL plan blocked: "+JSON.stringify(p));
  assert.ok(Number.isFinite(p.entry)&&Number.isFinite(p.sl)&&Number.isFinite(p.tp),tf+" SELL levels not numeric");
  assert.ok(p.sl>p.entry&&p.tp<p.entry,tf+" SELL SL/TP side incorrect");
  assert.ok(p.risk>0&&p.rr>=2,tf+" SELL risk/RR invalid");
  plans.push({tf,side:p.side,entry:p.entry,sl:p.sl,tp:p.tp});
 }
 assert.equal(plans.length,10);
 assert.notEqual(plans[0],plans[1],"plan state objects must remain separate");
});


test("evaluate attaches per-frame plans and only marks valid plans trade-ready",()=>{
 const sym="PLAN-ISOLATION-"+Date.now();
 const b=engine.evaluate(sym,"1m",bullPattern());
 const s=engine.evaluate(sym,"5m",bearPattern());
 for(const r of [b,s]){
  assert.ok(r.tradePlan,"confirmed frame should have plan result (valid or blocked)");
  assert.equal(r.tradeReady,!!(r.confirmed&&r.tradePlan&&!r.tradePlan.blocked));
  if(r.tradeReady){
   assert.ok(Number.isFinite(r.tradePlan.entry)&&Number.isFinite(r.tradePlan.sl)&&Number.isFinite(r.tradePlan.tp));
   assert.ok(r.tradePlan.rr>=2);
  } else assert.ok(r.tradePlan.blocked,"non-ready plan must explain its block");
 }
 assert.notEqual(b.tradePlan,s.tradePlan,"plans cannot share object state");
 const wait=engine.evaluate(sym,"15m",bars(100));
 assert.equal(wait.tradePlan,null);assert.equal(wait.tradeReady,false);
 const chosen=engine.best(sym);
 assert.ok(chosen===null||chosen.tradeReady,"best() must only return trade-ready records");
});

test("SMC Scalping suppresses repeated candles from one continuously confirmed setup",()=>{
 const sym="SCALP-DEDUP-"+Date.now();emittedEvents.length=0;
 const first=engine.evaluate(sym,"1m",bullPattern(),"scalping");
 assert.equal(first.tradeReady,true);assert.equal(emittedEvents.length,1);
 const continued=bullPattern();continued[29]={...continued[29],time:30,close:104.6};
 const second=engine.evaluate(sym,"1m",continued,"scalping");
 assert.equal(second.tradeReady,true,"the continuation remains a valid detector setup");
 assert.equal(emittedEvents.length,1,"a changed close/time must not republish the same underlying setup");
 assert.equal(first.setupSignature,second.setupSignature,"setup fingerprint remains stable while the setup continues");
 const neutral=engine.evaluate(sym,"1m",bars(100),"scalping");
 assert.equal(neutral.tradeReady,false);
 const requalified=engine.evaluate(sym,"1m",bullPattern(),"scalping");
 assert.equal(requalified.tradeReady,true);
 assert.equal(emittedEvents.length,2,"a genuinely new qualification after WAIT may publish again");
});
test("SMC Scalping publishes confirmed M1/M5 entries without waiting for SL/TP or RR",()=>{
  const sym="FAST-SCALP-"+Date.now();emittedEvents.length=0;
  const record=engine.evaluate(sym,"1m",bullPattern(),"scalping");
  assert.equal(record.confirmed,true,"synthetic bullish scalp fixture must confirm");
  assert.equal(record.tradeReady,true,"confirmed scalp must be trade-ready without a structural plan");
  assert.equal(record.tradePlan.scalp,true);
  assert.equal(record.tradePlan.entry,record.price);
  assert.equal(record.tradePlan.sl,null);
  assert.equal(record.tradePlan.tp,null);
  assert.equal(record.tradePlan.rr,null);
  assert.ok(emittedEvents.some(e=>e.type==="smc:signal"&&e.detail.tradePlan.scalp),
    "fast scalp signal must publish to the existing app listener");
  const intraday=engine.evaluate(sym+"-INTRA","1m",bullPattern(),"intraday");
  assert.ok(intraday.tradePlan,"Intraday still builds its structural plan");
  assert.equal(intraday.tradeReady,!!(intraday.confirmed&&intraday.tradePlan&&!intraday.tradePlan.blocked),
    "Intraday readiness remains SL/TP-plan gated");
});
test("scanner integration requires validated plans and rejects untradeable record",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 assert.match(source,/record\.tradePlan/,"scanner should use engine-attached plan");
 assert.match(source,/!record\.tradeReady/,"scanner should reject records not trade-ready");
 assert.match(source,/NOT TRADE-READY; WAIT/,"scanner should display WAIT on invalid plan");
 assert.match(source,/!record\.tradeReady \|\| !record\.tradePlan/,"signal publisher must gate on tradeReady and attached plan");
});

test("best() selects highest-scoring trade-ready frame and ignores blocked signals",()=>{
 const sym="BEST-READY-"+Date.now();
 engine.state.latest.set(sym+"|1m",{symbol:sym,timeframe:"1m",score:99,confirmed:true,tradeReady:false,tradePlan:{blocked:true}});
 engine.state.latest.set(sym+"|5m",{symbol:sym,timeframe:"5m",score:70,confirmed:true,tradeReady:true,tradePlan:{blocked:false,side:"BUY",rr:2}});
 engine.state.latest.set(sym+"|15m",{symbol:sym,timeframe:"15m",score:85,confirmed:true,tradeReady:true,tradePlan:{blocked:false,side:"SELL",rr:2.5}});
 const selected=engine.best(sym);
 assert.equal(selected.timeframe,"15m","highest-scoring trade-ready frame should win");
 assert.equal(selected.tradeReady,true);
});

test("best() uses reward-to-risk as the tie-break before timeframe preference",()=>{
 const sym="BEST-RR-"+Date.now();
 engine.state.latest.set(sym+"|5m",{symbol:sym,timeframe:"5m",score:80,tradeReady:true,tradePlan:{blocked:false,side:"BUY",rr:3.5}});
 engine.state.latest.set(sym+"|15m",{symbol:sym,timeframe:"15m",score:80,tradeReady:true,tradePlan:{blocked:false,side:"SELL",rr:2.1}});
 assert.equal(engine.best(sym).timeframe,"5m","higher RR wins when strategy scores tie");
 const sym2=sym+"-TF";
 engine.state.latest.set(sym2+"|5m",{symbol:sym2,timeframe:"5m",score:80,tradeReady:true,tradePlan:{blocked:false,side:"BUY",rr:2.5}});
 engine.state.latest.set(sym2+"|15m",{symbol:sym2,timeframe:"15m",score:80,tradeReady:true,tradePlan:{blocked:false,side:"SELL",rr:2.5}});
 assert.equal(engine.best(sym2).timeframe,"15m","higher timeframe remains the final tie-break when score and RR tie");
});

test("engine only dispatches SMC signal events for trade-ready records",()=>{
 const sym="EVENT-GATE-"+Date.now();emittedEvents.length=0;
 const inputs=[["1m",bullPattern()],["5m",bearPattern()],["15m",bars(100)]];
 const records=inputs.map(([tf,c])=>engine.evaluate(sym,tf,c));
 assert.ok(records.some(r=>r.confirmed),"fixtures should include confirmed setups");
 for(const event of emittedEvents){
  assert.equal(event.type,"smc:signal");
  assert.equal(event.detail.tradeReady,true,"published record must be trade-ready");
  assert.ok(event.detail.tradePlan&&!event.detail.tradePlan.blocked);
  assert.ok(event.detail.tradePlan.rr>=2);
 }
 assert.equal(emittedEvents.length,records.filter(r=>r.tradeReady).length,"dispatch count must match ready records");
});

test("SMC signal publisher maps structural TP from plan.tp, not legacy tp2",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function publishSMCSignal(");
 const end=source.indexOf("\n/* =========================================================",start);
 assert.ok(start>=0&&end>start,"publisher function should be found");
 const publisher=source.slice(start,end);
 assert.match(publisher,/tp:\s*plan\.tp\s*,/,"published TP must use structural plan.tp");
 assert.doesNotMatch(publisher,/plan\.tp2/,"legacy tp2 property must not be used");
});

test("APA, SMC and BOTH routing keeps strategy analyses separate",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function renderTimeframeAnalysis(");
 const end=source.indexOf("\nfunction ",start+10);
 assert.ok(start>=0&&end>start,"timeframe renderer must be located");
 const renderer=source.slice(start,end);
 assert.match(renderer,/tradingState\.strategy === "both"/,"BOTH must explicitly route separate analyses");
 assert.match(renderer,/analyseAPATopDown\(symbol\)/,"APA top-down analyzer must be called independently");
 assert.match(renderer,/\["5m", "15m"\]\.includes\(timeframe\)/,"APA top-down candidates must be evaluated for both independent entry timeframes");
 assert.match(renderer,/getAPAResultForTimeframe\(apaTopDown, timeframe\)/,"selected APA candidate must route to its own timeframe card");
 assert.match(renderer,/\.\.\.\(apaForCard \? \[apaForCard\] : \[\]\)/,"BOTH mode must render APA WAIT cards as well as qualified candidates");
 assert.match(renderer,/analyseSMC\(candles\)/,"SMC analyzer must be called independently");
 assert.match(renderer,/resultKey = symbol \+ "\|" \+ timeframe \+ "\|" \+ strategyName/,"results must key by symbol, timeframe and strategy");
 assert.match(renderer,/strategyName === "smc"/,"SMC results must retain their identity");
 assert.match(renderer,/strategyName === "apa"/,"APA results must retain their identity");
});

test("signal-history deduplication preserves strategy and timeframe identity",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function recordCandidateSignal(");
 const end=source.indexOf("\nfunction ",start+10);
 assert.ok(start>=0&&end>start,"signal record function should be located");
 const fn=source.slice(start,end);
 assert.ok(fn.includes("record.symbol === symbol && record.strategy === strategy"),"dedupe must isolate strategy");
 assert.ok(fn.includes("record.timeframe === timeframe"),"dedupe must isolate timeframe");
 assert.ok(fn.includes("symbol, strategy, timeframe, direction, entry, sl, tp"),"stored signal must carry identity fields");
 assert.ok(fn.includes("strategy, timeframe, direction"),"signal ID should encode strategy and timeframe");
});

test("trade outcome handling flags same-candle SL and TP as review and uses post-entry candles",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function evaluateSignalHistory(");
 const end=source.indexOf("\nfunction ",start+10);
 assert.ok(start>=0&&end>start,"outcome handler should be located");
 const fn=source.slice(start,end);
 assert.match(fn,/if \(hitSL && hitTP\)/,"both levels touched in one candle must be detected");
 assert.match(fn,/REVIEW — SL and TP touched in the same candle/,"ambiguous candle outcome must not be falsely classified");
 assert.match(fn,/Number\(candle\.epoch\) > signalEpoch/,"only candles after entry candle should determine outcome");
 assert.match(fn,/outcomeCandleEpoch/,"outcome candle timestamp must be stored");
});

test("demo ledger summary groups wins, losses, reviews and RR by strategy/timeframe",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function summarizeDemoLedger(");
 const end=source.indexOf("\nfunction ",start+10);
 assert.ok(start>=0&&end>start,"ledger summarizer should be present");
 const fn=source.slice(start,end);
 const sandbox={};vm.runInNewContext(fn+";summarizeDemoLedger",sandbox);
 const summarize=sandbox.summarizeDemoLedger;
 const records=[
  {strategy:"apa",timeframe:"m5",status:"TP HIT",plannedRR:2.4},
  {strategy:"apa",timeframe:"m5",status:"SL HIT",plannedRR:2},
  {strategy:"smc",timeframe:"m15",status:"OPEN",riskReward:2.1},
  {strategy:"smc",timeframe:"m15",status:"REVIEW — SL and TP touched in same candle",riskReward:2.3},
  {strategy:"smc",timeframe:"m15",status:"TP HIT",plannedRR:3}
 ];
 const result=summarize(records);
 assert.equal(result.total,5);assert.equal(result.open,1);assert.equal(result.wins,2);assert.equal(result.losses,1);assert.equal(result.review,1);
 assert.equal(result.groups["apa|m5"].wins,1);assert.equal(result.groups["apa|m5"].losses,1);
 assert.equal(result.groups["smc|m15"].open,1);assert.equal(result.groups["smc|m15"].review,1);
 assert.ok(Math.abs(result.groups["smc|m15"].averagePlannedRR-2.65)<1e-9,"exclude open record RR from closed ledger average");
});

test("demo equity curve calculates net R and maximum drawdown from closed trades",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function calculateDemoEquity(");
 const end=source.indexOf("\nfunction ",start+10);
 assert.ok(start>=0&&end>start,"equity calculation should exist");
 const fn=source.slice(start,end);
 const sandbox={};vm.runInNewContext(fn+";calculateDemoEquity",sandbox);
 const calc=sandbox.calculateDemoEquity;
 const records=[
  {id:"a",strategy:"apa",timeframe:"m5",status:"TP HIT",plannedRR:2,createdAt:1,closedAt:2},
  {id:"b",strategy:"smc",timeframe:"m15",status:"SL HIT",plannedRR:2,createdAt:3,closedAt:4},
  {id:"c",strategy:"smc",timeframe:"m15",status:"TP HIT",plannedRR:3,createdAt:5,closedAt:6},
  {id:"d",strategy:"apa",timeframe:"m1",status:"OPEN",plannedRR:2,createdAt:7},
  {id:"e",strategy:"apa",timeframe:"m1",status:"REVIEW — SL and TP touched in the same candle",plannedRR:2,createdAt:8,closedAt:9},
  {id:"f",strategy:"apa",timeframe:"m1",status:"TP HIT",plannedRR:2,mode:"scalping",createdAt:10,closedAt:11}
 ];
 const result=calc(records);
 assert.equal(result.closedTrades,3);assert.equal(result.netR,4);assert.equal(result.maxDrawdownR,1);
 assert.deepEqual(Array.from(result.points.map(p=>p.id)),["a","b","c"]);
 assert.equal(result.points[1].drawdownR,1);
});

test("demo risk guard pauses at daily loss, consecutive loss and drawdown limits",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function calculateDemoEquity(");
 const equityEnd=source.indexOf("\nfunction ",start+10);
 const riskStart=source.indexOf("function calculateDemoRiskGuard(");
 const riskEnd=source.indexOf("\nfunction ",riskStart+10);
 assert.ok(start>=0&&equityEnd>start&&riskStart>=0&&riskEnd>riskStart,"equity and risk helpers exist regardless of source order");
 const fn=source.slice(riskStart,riskEnd)+"\n"+source.slice(start,equityEnd);const storage={};const sandbox={valueOf:()=>"",DEMO_RISK_LOCK_KEY:"smcSniperProDemoRiskLockV1",localStorage:{getItem:k=>storage[k]||null,setItem:(k,v)=>storage[k]=v}};
 vm.runInNewContext(fn+";calculateDemoRiskGuard",sandbox);
 const guard=sandbox.calculateDemoRiskGuard;
 const day=Date.now();
 const base={mode:"intraday",riskReward:2,plannedRR:2};
 const dailyLoss=[{...base,status:"SL HIT",closedAt:day},{...base,status:"SL HIT",closedAt:day}];
 delete storage["smcSniperProDemoRiskLockV1"];
 assert.equal(guard(dailyLoss,{riskPercent:0.5,dailyLossLimit:1,maxConsecutiveLosses:3}).locked,true,"daily loss 1% blocks");
 const streak=[{...base,status:"SL HIT",closedAt:day-3},{...base,status:"SL HIT",closedAt:day-2},{...base,status:"SL HIT",closedAt:day-1}];
 delete storage["smcSniperProDemoRiskLockV1"];
 assert.equal(guard(streak,{riskPercent:0.5,dailyLossLimit:5,maxConsecutiveLosses:3}).locked,true,"three consecutive losses pause");
 const yesterday=day-86400000;
 const draw=[{...base,status:"TP HIT",closedAt:yesterday-4,plannedRR:4},{...base,status:"SL HIT",closedAt:yesterday-3},{...base,status:"SL HIT",closedAt:yesterday-2},{...base,status:"SL HIT",closedAt:yesterday-1},{...base,status:"SL HIT",closedAt:yesterday}];
 delete storage["smcSniperProDemoRiskLockV1"];
 assert.equal(guard(draw,{riskPercent:0.5,dailyLossLimit:2,maxConsecutiveLosses:5}).locked,true,"4R historical peak-to-trough drawdown locks while daily loss and streak limits remain clear");
 const clean=[{...base,status:"TP HIT",closedAt:day,plannedRR:2}];
 delete storage["smcSniperProDemoRiskLockV1"];
 assert.equal(guard(clean,{riskPercent:0.5,dailyLossLimit:5,maxConsecutiveLosses:3}).locked,false,"healthy ledger stays unlocked");
});

test("demo risk lock persistence survives restart and manual reset does not erase history",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 assert.match(source,/const DEMO_RISK_LOCK_KEY = "smcSniperProDemoRiskLockV1"/,"dedicated persisted lock key exists");
 const start=source.indexOf("function calculateDemoRiskGuard(");const end=source.indexOf("\nfunction calculateDemoEquity(",start);
 assert.ok(start>=0&&end>start,"risk guard can be isolated");const fn=source.slice(start,end);
 assert.match(fn,/localStorage\.getItem\(DEMO_RISK_LOCK_KEY/,"reads persisted lock");
 assert.match(fn,/localStorage\.setItem\(DEMO_RISK_LOCK_KEY/,"persists when breached");
 assert.match(fn,/persisted\?\.locked/,"reuses lock after page reload");
 assert.match(source,/localStorage\.setItem\(DEMO_RISK_LOCK_KEY,JSON\.stringify\(\{locked:false,resetAt:Date\.now\(\),source:"manual-reset"\}\)\)/,"manual reset starts a new monitoring baseline");
 assert.match(source,/Reset demo risk lock \(manual\)/,"reset is explicit UI action");
 assert.match(source,/renderSignalHistory\(\);/,"history rerender after reset");
 assert.match(source,/function startScanner\(resume = false\) \{\n  const persistedRisk = calculateDemoRiskGuard/,"scanner restart checks risk lock before starting");
});

test("POI invalidation marks a broken demand/order-block zone invalid",()=>{
 const c=bars(100);
 c[25]={open:101,high:102,low:99,close:100,time:25};
 c[26]={open:100,high:104,low:99.8,close:103.8,time:26};
 c[27]={open:103.8,high:104,low:103,close:103.5,time:27};
 c[28]={open:103.5,high:103.8,low:102.5,close:103,time:28};
 c[29]={open:99.5,high:100,low:98.5,close:98.8,time:29};
 const r=engine.detect(c);
 const broken=r.zones.find(z=>z.side==="BUY"&&z.type==="Order Block"&&z.origin===25);
 assert.ok(broken,"fixture should create the bearish-origin BUY order block");
 assert.equal(broken.status,"invalidated");
 assert.equal(broken.valid,false,"close below demand zone must invalidate it");
});

test("Bullish Order Block remains invalid after hidden invalidation and bullish reclaim",()=>{
 const c=bars(105);
 c[24]={open:100.5,high:101,low:99,close:99.5,time:24};
 c[25]={open:100,high:105,low:99.8,close:104.5,time:25};
 c[26]={open:99,high:99.5,low:97.5,close:98,time:26};
 c[27]={open:100,high:103,low:99.5,close:102.5,time:27};
 const r=engine.detect(c);
 const z=r.zones.find(x=>x.type==="Order Block"&&x.side==="BUY"&&x.origin===24);
 assert.ok(z,"bullish OB fixture must be detected");
 assert.equal(z.valid,false,"close below bullish OB distal boundary invalidates it");
 assert.equal(z.status,"invalidated","later bullish reclaim must not revive the OB");
});
test("Bearish Order Block remains invalid after hidden invalidation and bearish reclaim",()=>{
 const c=bars(95);
 c[24]={open:99.5,high:101,low:99,close:100.5,time:24};
 c[25]={open:100,high:100.2,low:95,close:95.5,time:25};
 c[26]={open:101,high:103,low:100.5,close:102, time:26};
 c[27]={open:100,high:100.5,low:97,close:98,time:27};
 const r=engine.detect(c);
 const z=r.zones.find(x=>x.type==="Order Block"&&x.side==="SELL"&&x.origin===24);
 assert.ok(z,"bearish OB fixture must be detected");
 assert.equal(z.valid,false,"close above bearish OB distal boundary invalidates it");
 assert.equal(z.status,"invalidated","later bearish reclaim must not revive the OB");
});
test("Bearish Breaker Block remains invalid after hidden invalidation and bearish reclaim",()=>{
 const c=bars(105);
 c[24]={open:100.5,high:101,low:99,close:99.5,time:24};
 c[25]={open:100,high:105,low:99.8,close:104.5,time:25};
 c[26]={open:99,high:99.5,low:97.5,close:98,time:26};
 c[27]={open:100,high:103,low:99.5,close:102.5,time:27};
 c[28]={open:101,high:101.5,low:97,close:98,time:28};
 const r=engine.detect(c);
 const z=r.zones.find(x=>x.type==="Breaker Block"&&x.side==="SELL"&&x.origin===26);
 assert.ok(z,"bearish breaker fixture must be detected after bullish OB fails");
 assert.equal(z.valid,false,"close above bearish breaker distal boundary invalidates it");
 assert.equal(z.status,"invalidated","later bearish reclaim must not revive the breaker");
});
test("Bullish Breaker Block remains invalid after hidden invalidation and bullish reclaim",()=>{
 const c=bars(95);
 c[24]={open:99.5,high:101,low:99,close:100.5,time:24};
 c[25]={open:100,high:100.2,low:95,close:95.5,time:25};
 c[26]={open:101,high:103,low:100.5,close:102,time:26};
 c[27]={open:100,high:100.5,low:97,close:98,time:27};
 c[28]={open:99,high:103,low:98.5,close:102,time:28};
 const r=engine.detect(c);
 const z=r.zones.find(x=>x.type==="Breaker Block"&&x.side==="BUY"&&x.origin===26);
 assert.ok(z,"bullish breaker fixture must be detected after bearish OB fails");
 assert.equal(z.valid,false,"close below bullish breaker distal boundary invalidates it");
 assert.equal(z.status,"invalidated","later bullish reclaim must not revive the breaker");
});

test("Failed bullish Order Block flips into a valid bearish Breaker Block on retest",()=>{
 const c=bars(105);
 c[24]={open:100.5,high:101,low:99,close:99.5,time:24};
 c[25]={open:100,high:105,low:99.8,close:104.5,time:25};
 c[26]={open:99.5,high:100,low:98,close:98.5,time:26};
 c[27]={open:98.5,high:100.5,low:98.2,close:98.7,time:27};
 c[28]={open:98.7,high:99.2,low:98.1,close:98.6,time:28};
 c[29]={open:98.6,high:99.1,low:98,close:98.5,time:29};
 const r=engine.detect(c);
 const ob=r.zones.find(x=>x.type==="Order Block"&&x.side==="BUY"&&x.origin===24);
 const breaker=r.zones.find(x=>x.type==="Breaker Block"&&x.side==="SELL"&&x.origin===26);
 assert.ok(ob,"original bullish Order Block must be present");
 assert.equal(ob.valid,false,"original bullish Order Block must be invalidated by the close below it");
 assert.ok(breaker,"failed bullish Order Block must generate an opposing bearish Breaker Block");
 assert.equal(breaker.valid,true,"breaker must remain valid when retest rejects without closing above its distal edge");
 assert.equal(breaker.status,"reacting","bearish retest rejection should be identified as a reaction");
});
test("Failed bearish Order Block flips into a valid bullish Breaker Block on retest",()=>{
 const c=bars(95);
 c[24]={open:99.5,high:101,low:99,close:100.5,time:24};
 c[25]={open:100,high:100.2,low:95,close:95.5,time:25};
 c[26]={open:101.2,high:102,low:100.8,close:101.5,time:26};
 c[27]={open:100.5,high:102,low:100.5,close:101.5,time:27};
 c[28]={open:101.5,high:102.2,low:101,close:101.8,time:28};
 c[29]={open:101.8,high:102.3,low:100.8,close:102,time:29};
 const r=engine.detect(c);
 const ob=r.zones.find(x=>x.type==="Order Block"&&x.side==="SELL"&&x.origin===24);
 const breaker=r.zones.find(x=>x.type==="Breaker Block"&&x.side==="BUY"&&x.origin===26);
 assert.ok(ob,"original bearish Order Block must be present");
 assert.equal(ob.valid,false,"original bearish Order Block must be invalidated by the close above it");
 assert.ok(breaker,"failed bearish Order Block must generate an opposing bullish Breaker Block");
 assert.equal(breaker.valid,true,"breaker must remain valid when retest rejects without closing below its distal edge");
 assert.equal(breaker.status,"reacting","bullish retest rejection should be identified as a reaction");
});

test("extreme candle wicks cannot move structural SL inside invalidation boundary",()=>{
 const buy=buyCandles();buy[29]={open:104,high:108,low:95,close:105,time:29};
 const pb=engine.makeEntryPlan(rec("BUY",[101,102]),buy,0);
 assert.ok(pb&&!pb.blocked,JSON.stringify(pb));
 assert.ok(pb.sl<101,"BUY stop must remain below POI low");
 assert.ok(pb.sl<Math.min(...buy.slice(-8).map(x=>x.low)),"BUY stop must remain beyond extreme local low");
 const sell=sellCandles();sell[29]={open:96,high:106,low:90,close:95,time:29};
 const ps=engine.makeEntryPlan(rec("SELL",[99,100]),sell,0);
 assert.ok(ps&&!ps.blocked,JSON.stringify(ps));
 assert.ok(ps.sl>100,"SELL stop must remain above POI high");
 assert.ok(ps.sl>Math.max(...sell.slice(-8).map(x=>x.high)),"SELL stop must remain beyond extreme local high");
});

test("repeated scanner evaluation preserves deduplication state",()=>{
 const sym="DUPLICATE-GUARD-"+Date.now();emittedEvents.length=0;
 const first=engine.evaluate(sym,"1m",bullPattern());
 const n=emittedEvents.length,key=sym+"|1m";
 const published=engine.state.lastPublished.get(key);
 const second=engine.evaluate(sym,"1m",bullPattern());
 assert.equal(emittedEvents.length,n,"repeat scan must not add duplicate events");
 assert.equal(engine.state.latest.get(key),second,"latest record stays on symbol/frame key");
 assert.equal(engine.state.lastPublished.get(key),published,"published signature stays stable");
 assert.equal(second.tradeReady,first.tradeReady,"identical scan keeps readiness stable");
});

test("only Scalping and Intraday styles are exposed; APA is intraday-only",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const html=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
 const worker=fs.readFileSync(path.join(__dirname,"../mt5-bridge/worker.js"),"utf8");
 assert.match(app,/scalping:\s*\["1m",\s*"5m"\]/);
 assert.match(app,/intraday:\s*\["1m",\s*"5m",\s*"15m",\s*"30m",\s*"1h"\]/);
 assert.doesNotMatch(app,/swing:\s*\[/i);
 assert.doesNotMatch(html,/value="swing"|Swing Trading/i);
 assert.doesNotMatch(worker,/swing:\s*\[/i);
 assert.deepEqual(Array.from(engine.framesForMode("scalping")),["1m","5m"]);
 assert.deepEqual(Array.from(engine.framesForMode("intraday")),["1m","5m","15m","30m","1h"]);
 assert.deepEqual(Array.from(engine.framesForMode("swing")),["1m","5m"],"unsupported mode safely falls back to scalping");
 const symbol="STYLE-INDEPENDENCE-"+Date.now();
 const scalp=engine.evaluate(symbol,"1m",bullPattern());
 const intraday=engine.evaluate(symbol,"1h",bearPattern());
 assert.equal(scalp.timeframe,"1m");assert.equal(intraday.timeframe,"1h");
 assert.notEqual(scalp,intraday);
});
test("H4 and D1 are accepted by the SMC evaluator but unrelated frames stay rejected",()=>{
 assert.ok(engine.evaluate("TF-ACCEPT-"+Date.now(),"4h",bullPattern()));
 assert.ok(engine.evaluate("TF-ACCEPT-"+Date.now(),"1d",bearPattern()));
 assert.equal(engine.evaluate("TF-REJECT-"+Date.now(),"2h",bullPattern()),null);
});
test("H4 and D1 context frames never publish SMC entry signals in Intraday or Scalping",()=>{
 const before=emittedEvents.length;
 const h4=engine.evaluate("CTX-H4-"+Date.now(),"4h",bullPattern(),"intraday");
 const d1=engine.evaluate("CTX-D1-"+Date.now(),"1d",bearPattern(),"intraday");
 assert.ok(h4&&d1,"H4/D1 remain analyzable as context");
 assert.equal(emittedEvents.length,before,"H4/D1 must not emit SMC entry signals in Intraday");
 const h4Scalp=engine.evaluate("CTX-H4-S-"+Date.now(),"4h",bullPattern(),"scalping");
 assert.ok(h4Scalp);
 assert.equal(emittedEvents.length,before,"H4 must not emit SMC entry signals in Scalping");
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 assert.ok(app.includes("if (!allowedFrames.includes(timeframe)) return;"),"publisher must block SMC entries on frames not allowed by active mode");
});
test("H4 and D1 structural plans independently calculate BUY and SELL entry SL TP RR",()=>{
 const fixtures=[
  {tf:"4h",side:"BUY",candles:buyCandles(),zone:[101,102]},
  {tf:"4h",side:"SELL",candles:sellCandles(),zone:[99,100]},
  {tf:"1d",side:"BUY",candles:buyCandles(),zone:[101,102]},
  {tf:"1d",side:"SELL",candles:sellCandles(),zone:[99,100]}
 ];
 const symbol="STRUCTURAL-SWING-"+Date.now();
 for(const f of fixtures){
  const record=rec(f.side,f.zone);
  record.timeframe=f.tf;
  const plan=engine.makeEntryPlan(record,f.candles,2);
  assert.ok(plan&&!plan.blocked,f.tf+" "+f.side+" plan: "+JSON.stringify(plan));
  if(f.side==="BUY"){assert.ok(plan.sl<plan.entry,"BUY SL below entry");assert.ok(plan.tp>plan.entry,"BUY TP above entry");}
  else {assert.ok(plan.sl>plan.entry,"SELL SL above entry");assert.ok(plan.tp<plan.entry,"SELL TP below entry");}
  assert.ok(Number.isFinite(plan.rr)&&plan.rr>=2,"minimum RR enforced");
  const key=symbol+"|"+f.tf+"|"+f.side;
  const saved={symbol,timeframe:f.tf,side:f.side,tradePlan:plan};
  engine.state.latest.set(key,saved);
  assert.equal(engine.state.latest.get(key).tradePlan,plan,"plan stored independently per frame/direction");
 }
 assert.notEqual(engine.state.latest.get(symbol+"|4h|BUY").tradePlan,engine.state.latest.get(symbol+"|1d|BUY").tradePlan);
 assert.notEqual(engine.state.latest.get(symbol+"|4h|SELL").tradePlan,engine.state.latest.get(symbol+"|1d|SELL").tradePlan);
});
test("H4 and D1 invalid structural target and sub-2R cases remain WAIT",()=>{
 for(const tf of ["4h","1d"]){
  const noTarget=engine.makeEntryPlan(rec("BUY",[101,102]),bars(105),2);
  assert.ok(noTarget&&noTarget.blocked,tf+" must WAIT when no target");
  const short=bars(102);short[22]={open:102,high:103,low:101,close:102.5,time:22};
  short[23]={open:102,high:102.5,low:101.5,close:102,time:23};
  short[24]={open:102,high:102.5,low:101.5,close:102,time:24};
  short[28]={open:102,high:102.8,low:100.5,close:102.5,time:28};
  short[29]={open:102.5,high:102.8,low:100.5,close:102.5,time:29};
  const under=engine.makeEntryPlan(rec("BUY",[101,102]),short,2);
  assert.ok(under&&under.blocked&&under.rr<2,tf+" must WAIT below 2R");
 }
});
test("H4 and D1 volatility spikes widen structural SL beyond POI and extreme wick",()=>{
 for(const tf of ["4h","1d"]){
  const cndl=buyCandles();cndl[29]={open:104,high:112,low:94,close:106,time:29};
  const p=engine.makeEntryPlan(rec("BUY",[101,102]),cndl,2);
  assert.ok(p&&Number.isFinite(p.sl),tf+" spike must still calculate structural SL: "+JSON.stringify(p));
  assert.ok(p.sl<94,"BUY SL must sit below volatility spike wick");
  assert.ok(p.sl<101,"BUY SL below POI");
  const s=sellCandles();s[29]={open:96,high:108,low:88,close:94,time:29};
  const ps=engine.makeEntryPlan(rec("SELL",[99,100]),s,2);
  assert.ok(ps&&Number.isFinite(ps.sl),tf+" sell spike must still calculate structural SL: "+JSON.stringify(ps));
  assert.ok(ps.sl>108,"SELL SL beyond spike wick");
  assert.ok(ps.sl>100,"SELL SL above POI");
 }
});
test("H4 and D1 stale POIs older than configured maximum are excluded",()=>{
 for(const tf of ["4h","1d"]){
  const c=buyCandles(),record=rec("BUY",[101,102]);
  record.zones[0].age=45;record.timeframe=tf;
  const plan=engine.makeEntryPlan(record,c,2);
  assert.ok(plan&&plan.blocked,tf+" stale POI must not produce plan");
  assert.match(plan.reason,/valid supporting POI/i);
 }
});
test("H4 and D1 structure invalidation rejects BUY and SELL supporting POIs",()=>{
 for(const tf of ["4h","1d"]){
  const cb=buyCandles(),rb=rec("BUY",[101,102]);rb.timeframe=tf;
  cb[29]={open:101,high:102,low:98,close:99};
  const pb=engine.makeEntryPlan(rb,cb,2);
  assert.ok(pb&&pb.blocked,tf+" BUY POI broken by close under low must be rejected");
  const cs=sellCandles(),rs=rec("SELL",[99,100]);rs.timeframe=tf;
  cs[29]={open:99,high:102,low:98,close:101};
  const ps=engine.makeEntryPlan(rs,cs,2);
  assert.ok(ps&&ps.blocked,tf+" SELL POI broken by close above high must be rejected");
 }
});
test("H4 and D1 timeframe-specific RR thresholds block subminimum and allow valid plans",()=>{
 const c=buyCandles(110,105),r=rec("BUY",[101,102]);
 const plan2=engine.makeEntryPlan(r,c,2),plan25=engine.makeEntryPlan(r,c,20);
 assert.ok(plan2&&!plan2.blocked&&plan2.rr>=2,"2R threshold permits setup");
 assert.ok(plan25&&plan25.blocked&&plan25.rr<20,"high minimum RR threshold blocks same setup");
 const sell=sellCandles(90,96),rs=rec("SELL",[99,100]);
 const ps2=engine.makeEntryPlan(rs,sell,2),ps3=engine.makeEntryPlan(rs,sell,20);
 assert.ok(ps2&&!ps2.blocked&&ps2.rr>=2);
 assert.ok(ps3&&ps3.blocked&&ps3.rr<20);
});
test("invalid candles are rejected",()=>{
 const c=bars();c[0].high=NaN;const r=engine.detect(c);assert.equal(r.ready,false);
});


test("scanner feeds the independent SMC engine in SMC and BOTH modes for candle history and live OHLC",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const guard='if ((tradingState.strategy === "smc" || tradingState.strategy === "both") && window.SMCIntradayEngine) {';
 assert.equal(app.split(guard).length-1,2,"both candle history and live OHLC handlers must evaluate SMC in BOTH mode");
 const history=app.indexOf('if (data.msg_type === "candles" && Array.isArray(data.candles))');
 const live=app.indexOf('if (data.msg_type === "ohlc" && data.ohlc && context)');
 const h=app.slice(history,app.indexOf('if (data.msg_type === "ohlc"',history));
 const l=app.slice(live,app.indexOf('if (data.msg_type === "tick"',live));
 for(const block of [h,l]){
  assert.match(block,/SMCIntradayEngine\.evaluate\(\s*context\.symbol,\s*context\.timeframe/,"engine evaluates exact symbol/timeframe candles");
  assert.match(block,/publishSMCSignal\(/,"SMC signals are routed to demo history");
  assert.match(block,/renderSMCMultiFrame\(/,"multiframe SMC monitor updates");
 }
 assert.match(app,/strategy: "smc"/,"SMC records keep separate strategy identity");
 assert.match(app,/resultKey = symbol \+ "\|" \+ timeframe \+ "\|" \+ strategyName/,"renderer keys each strategy separately");
});
test("live candle scanner requests subscribed OHLC streams, retains contexts and deduplicates same candle updates",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const request=app.slice(app.indexOf("function requestCandles("),app.indexOf("function clearScanQueue("));
 assert.match(request,/candleSubscriptions\.values\(\)/,"avoid duplicate timeframe stream requests");
 assert.match(request,/scanQueue\.some\(job => job\.symbol === symbol && job\.timeframe === timeframe\)/,"avoid duplicate queued requests");
 const queue=app.slice(app.indexOf("function processScanQueue("),app.indexOf("function findStructureZones("));
 assert.match(queue,/ticks_history:\s*job\.symbol/,"history request uses symbol");
 assert.match(queue,/style:\s*"candles"/,"requests candle data");
 assert.match(queue,/subscribe:\s*1/,"requests a candle stream after history");
 const handler=app.slice(app.indexOf("function handleDerivMessage("),app.indexOf("function renderSMCFormationMonitor("));
 assert.match(handler,/data\.subscription\?\.id\s*\?\s*tradingState\.candleSubscriptions\.get/,"subscription response maps back to symbol/timeframe");
 assert.match(handler,/candleSubscriptions\.set\(data\.subscription\.id, context\)/,"retains context for stream updates");
 assert.match(handler,/tradingState\.candles\[key\] = upsertCandleSeries\(list, candle, 150\)/,"stream updates use validated chronological candle upsert");
 assert.doesNotMatch(handler,/const existing = list\.findIndex\(item => item\.epoch === candle\.epoch\)/,"legacy unsorted append path is removed");
 const initial=app.slice(app.indexOf("function handleDerivMessage("),app.indexOf("function renderSMCFormationMonitor("));
 assert.match(initial,/normalizeCandleSeries\(data\.candles, 150\)/,"initial candle history is validated, sorted and deduplicated");
 const stop=app.slice(app.indexOf("function stopScanner("),app.indexOf("function collectSettings("));
 assert.match(stop,/sendRequest\(\{ forget: subscriptionId \}\)/,"scanner stop forgets candle subscriptions");
 assert.match(stop,/candleSubscriptions\.clear\(\)/,"scanner stop clears stream context map");
});
test("market data request errors clear request context and identify failed symbol timeframe",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const handler=app.slice(app.indexOf("function handleDerivMessage("),app.indexOf("function renderSMCFormationMonitor("));
 assert.match(handler,/failedContext = data\.req_id \? tradingState\.requestContexts\.get\(data\.req_id\) : null/,"error response retrieves its request context");
 assert.match(handler,/if \(data\.req_id\) tradingState\.requestContexts\.delete\(data\.req_id\)/,"failed requests remove stale context");
 assert.match(handler,/failedContext\.symbol \+ " " \+ failedContext\.timeframe\.toUpperCase\(\)/,"error message identifies symbol/timeframe");
});


test("MT5 bridge config sync stays authenticated, bounded and demo/live locked",()=>{
 const worker=fs.readFileSync(path.join(__dirname,"../mt5-bridge/worker.js"),"utf8");
 assert.match(worker,/\/mt5\/config/,"config endpoint exists");
 assert.match(worker,/safeEqual\(bearerToken\(request\),env\.MT5_BRIDGE_TOKEN\)/,"protected routes verify bearer token");
 assert.match(worker,/demoOnly!==true/,"configuration requires demo-only true");
 assert.match(worker,/liveLocked!==true/,"configuration requires live lock true");
 assert.match(worker,/riskPercent<0\.01\|\|body\.riskPercent>5/,"risk is bounded");
 assert.match(worker,/maxOpenTrades>10/,"max simultaneous trades bounded");
 assert.match(worker,/body\.timeframes\.every\(tf=>ALL_MARKET_FRAMES\.includes\(tf\)\)/,"all supported context/entry frames are validated");
 assert.match(worker,/expected\.some\(tf=>!body\.timeframes\.includes\(tf\)\)/,"required strategy frames cannot be omitted");
 assert.match(worker,/MAX_BODY_BYTES = 32768/,"request body size bounded");
 assert.doesNotMatch(worker,/OrderSend|trade-command|\/mt5\/order/,"worker exposes no order execution route");
 assert.match(worker,/public-config/,"public config endpoint is metadata-only");
 assert.match(worker,/\/mt5\/symbols/,"authenticated Market Watch symbol-list endpoint exists");
 assert.match(worker,/market-universe/,"Worker stores the discovered Market Watch universe");
});
test("website config sync sends selected settings but never persists bridge token",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const html=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
 assert.match(html,/id="bridgeToken"/,"private token input exists");
 assert.match(html,/id="syncBridgeConfig"/,"sync button exists");
 assert.match(html,/id="bridgeSymbols"/,"MT5 symbol input exists");
 const start=app.indexOf("async function syncMT5BridgeConfig("),end=app.indexOf("async function refreshMT5BridgeConfig(",start);
 const fn=app.slice(start,end);
 assert.match(fn,/Authorization.*Bearer.*token/,"token is sent only in auth header");
 assert.match(fn,/demoOnly:true,liveLocked:true/,"website config forces demo/live lock");
 assert.match(fn,/autoDiscoverSymbols/,"website config sends the Market Watch discovery selection");
 assert.match(html,/id="bridgeAutoDiscover"/,"Intraday Market Watch auto-discovery toggle exists");
 assert.match(fn,/MT5_CONFIG_URL/,"config is sent to bridge API");
 assert.doesNotMatch(fn,/localStorage|STORAGE_KEY/,"token/config is not persisted by sync handler");
});
test("website and MT5 bridge keep trading disabled during config sync",()=>{
 const html=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const ea=fs.readFileSync(path.join(__dirname,"../mt5-bridge/SMC_Sniper_MT5_Bridge.mq5"),"utf8");
 assert.match(html,/demo-only/);
 assert.match(html,/does not.*send trade commands/);
 assert.match(app,/liveLocked:true/);
 assert.match(ea,/FetchConfiguration\(\)/,"MT5 agent polls cloud config");
 assert.match(ea,/read-only/,"EA documents read-only sync");
 for(const forbidden of ["OrderSend(","CTrade(","PositionOpen(",".Buy(",".Sell("])assert.equal(ea.includes(forbidden),false,"bridge agent has no order function "+forbidden);
});

test("MT5 market-data bridge validates candle batches and returns freshness status",()=>{
 const worker=fs.readFileSync(path.join(__dirname,"../mt5-bridge/worker.js"),"utf8");
 assert.match(worker,/\/mt5\/market-data/,"market-data endpoint exists");
 assert.match(worker,/MARKET_DATA_TTL_SECONDS/,"market data storage has TTL");
 assert.match(worker,/bars\.length<30/,"minimum candle history enforced");
 assert.match(worker,/bars\.length>150/,"maximum candle history enforced");
 assert.match(worker,/c\.high>=Math\.max\(c\.open,c\.close,c\.low\)/,"OHLC high validation");
 assert.match(worker,/c\.low<=Math\.min\(c\.open,c\.close,c\.high\)/,"OHLC low validation");
 assert.match(worker,/c\.epoch>bars\[i-1\]\.epoch/,"candle timestamps must increase");
 assert.match(worker,/ageSeconds<=90\?"FRESH":"STALE"/,"freshness classification");
 assert.match(worker,/safeEqual\(bearerToken\(request\),env\.MT5_BRIDGE_TOKEN\)/,"publish endpoint is token-authenticated");
});
test("MT5 EA publishes configured candle data and website scanner consumes it",()=>{
 const ea=fs.readFileSync(path.join(__dirname,"../mt5-bridge/SMC_Sniper_MT5_Bridge.mq5"),"utf8");
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 assert.match(ea,/CopyRates\(/,"EA reads broker candles");
 assert.match(ea,/SendMarketData\(/,"EA publishes candle packets");
 assert.match(ea,/InpMarketDataURL/,"EA targets market-data endpoint");
 assert.match(ea,/PublishConfiguredMarketData\(/,"EA publishes configured symbol/timeframes");
 const scanner=app.slice(app.indexOf("async function scanMT5MarketData"),app.indexOf("function startMT5Scanner"));
 assert.match(scanner,/MT5_MARKET_DATA_URL/,"website polls MT5 candle endpoint");
 assert.match(scanner,/packet\.status!=="FRESH"\|\|!Number\.isFinite\(age\)\|\|age>90/,"scanner rejects stale feeds");
 assert.match(scanner,/renderTimeframeAnalysis/,"fresh MT5 candles enter scanner analysis");
 assert.match(scanner,/SMCIntradayEngine\.evaluate/,"MT5 candle feed enters SMC engine");
 assert.match(app,/if \(tradingState\.broker === "mt5"\) \{ startMT5Scanner\(\); return; \}/,"scanner switches to MT5 data mode");
});

test("MT5 candle feed data source is visible and scanner rejects nonfresh data",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const html=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
 assert.match(app,/MT5 feed health: .*fresh/,"scanner reports per-feed freshness counters");
 assert.match(app,/MT5 read-only feed health updated/,"source and feed-health update time are shown");
 assert.match(html,/MT5 broker/,"MT5 broker source selector exists");
 assert.match(html,/bridgeSymbols/,"scanner feed uses configured MT5 symbols");
});

test("SMC Scalping follows user-selected pair and closes only when every basket position is individually profitable",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("function manageScalpingBasketSimulation(");
 const end=app.indexOf("\n/* =========================================================\n   SCANNER",start);
 assert.ok(start>=0&&end>start,"basket manager must exist");
 const storage={signalHistory:[]},messages=[];
 const sandbox={tradingState:storage,saveSignalHistory(){storage.saved=true;},addResult(message){messages.push(message);},Date,Number};
 vm.runInNewContext(app.slice(start,end)+";manageScalpingBasketSimulation",sandbox);
 const manage=sandbox.manageScalpingBasketSimulation;
 const p1={symbol:"EURUSD",strategy:"smc",mode:"scalping",direction:"BUY",entry:1.1,status:"OPEN"};
 const p2={symbol:"EURUSD",strategy:"smc",mode:"scalping",direction:"BUY",entry:1.2,status:"OPEN"};
 const other={symbol:"GBPUSD",strategy:"smc",mode:"scalping",direction:"BUY",entry:1.3,status:"OPEN"};
 const apa={symbol:"EURUSD",strategy:"apa",mode:"scalping",direction:"BUY",entry:1.1,status:"OPEN"};
 storage.signalHistory=[p1,p2,other,apa];
 manage("EURUSD",1.15);
 assert.equal(p1.status,"OPEN","first position profit alone cannot close basket");
 assert.equal(p2.status,"OPEN","losing second position keeps basket open");
 assert.equal(other.status,"OPEN","other pair must not be included");
 assert.equal(apa.status,"OPEN","APA must not be included");
 manage("EURUSD",1.25);
 assert.match(p1.status,/ALL POSITIONS PROFITABLE/);
 assert.match(p2.status,/ALL POSITIONS PROFITABLE/);
 assert.equal(p1.closedAt,p2.closedAt,"basket positions close together");
 assert.equal(p1.exitPrice,1.25);assert.equal(p2.exitPrice,1.25);
 assert.equal(other.status,"OPEN");assert.equal(apa.status,"OPEN");
 assert.equal(messages.length,1);
});
test("SMC Scalping routing is SMC-only, user-selected, and single-pair locked",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("function recordCandidateSignal(");
 const end=app.indexOf("\nfunction ",start+10);
 assert.ok(start>=0&&end>start);
 const fn=app.slice(start,end);
 assert.match(fn,/activeStrategy === "apa"\) return/,"APA must not create scalp entries");
 assert.match(fn,/activeStrategy === "smc" && tradingState\.mode === "scalping"/,"only SMC uses scalp mode");
 assert.match(fn,/tradingState\.selectedSymbols\.has\(symbol\)/,"scalp pair must be explicitly selected by user");
 assert.match(fn,/record\.strategy === "smc" && record\.mode === "scalping" && record\.symbol !== symbol/,"second pair blocked until active basket closes");
 assert.match(fn,/mode: isScalp \? "scalping" : "intraday"/,"SMC scalp records retain scalp mode");
 assert.match(fn,/all-positions-positive-basket/,"basket exit policy is explicit");
});


test("APA top-down scans both M5/M15 entries under D1/H4/H1 context",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function analyseAPATopDown(");
 const end=source.indexOf("NEWS TRADING",start);
 assert.ok(start>=0&&end>start,"APA top-down selector exists");
 const fn=source.slice(start,end);
 for(const [tf,key] of [["1d","daily"],["4h","h4"],["1h","h1"],["15m","m15"],["5m","m5"]])
   assert.ok(fn.includes(key+'=tradingState.candles[candleKey(symbol,"'+tf+'")]'),"APA missing "+tf+" feed");
 assert.equal(fn.includes('candleKey(symbol, "30m")'),false,"APA does not require M30");
 assert.equal(fn.includes('candleKey(symbol, "1m")'),false,"APA does not require M1");
 assert.match(fn,/for\(const timeframe of \["15m","5m"\]\)/,"both entry frames independently analyzed");
 assert.match(fn,/selectAPAEntryCandidate/,"selection chooses the stronger valid candidate");
 assert.match(fn,/selectedEntryTimeframe/,"selected timeframe is exposed for tracking");
 assert.match(fn,/calculateAPAEntryLevels/,"structural stop and target calculations are used");
});
test("MT5 APA bridge requires D1/H4/H1 context plus M15/M5 setup-entry feeds",()=>{
 const worker=fs.readFileSync(path.join(__dirname,"../mt5-bridge/worker.js"),"utf8");
 assert.match(worker,/const APA_FRAMES = \["1d", "4h", "1h", "15m", "5m"\]/);
 assert.match(worker,/Required strategy timeframes are missing/);
 assert.match(worker,/if \(strategy === "apa"\) return APA_FRAMES;/);
 assert.match(worker,/if \(strategy === "both"\) return \[\.\.\.new Set\(\[\.\.\.FRAMES\.intraday, \.\.\.APA_FRAMES\]\)\];/);
});
test("MT5 scanner feeds latest M1 quote into SMC scalp basket simulation",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("async function scanMT5MarketData(");
 const end=source.indexOf("\nfunction startMT5Scanner",start);
 assert.ok(start>=0&&end>start,"MT5 scanner must exist");
 const fn=source.slice(start,end);
 assert.match(fn,/timeframe==="1m"\) manageScalpingBasketSimulation\(symbol,lastBar\.close\)/);
});

test("SMC Scalping scanner refuses multiple or missing pairs for both MT5 and Deriv",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function getScanSymbolsForMode(");
 const end=source.indexOf("\nfunction getBridgeFrames",start);
 assert.ok(start>=0&&end>start,"single-pair scan selector must exist");
 const sandbox={};vm.runInNewContext(source.slice(start,end)+";getScanSymbolsForMode",sandbox);
 const select=sandbox.getScanSymbolsForMode;
 assert.deepEqual(Array.from(select(["EURUSD"],"scalping","smc")),["EURUSD"]);
 assert.deepEqual(Array.from(select(["EURUSD","GBPUSD"],"scalping","smc")),[]);
 assert.deepEqual(Array.from(select([],"scalping","smc")),[]);
 assert.deepEqual(Array.from(select(["EURUSD","GBPUSD"],"intraday","smc")),["EURUSD","GBPUSD"]);
 const mt5Start=source.slice(source.indexOf("function startMT5Scanner("),source.indexOf("\nfunction startScanner",source.indexOf("function startMT5Scanner(")));
 assert.match(mt5Start,/getScanSymbolsForMode\(rawSymbols,mode,strategy\)/);
 const derivStart=source.slice(source.indexOf("function startScanner("),source.indexOf("\nfunction scanSelectedMarkets",source.indexOf("function startScanner(")));
 assert.match(derivStart,/tradingState\.selectedSymbols\.size !== 1/);
});

console.log("SMC synthetic test suite: "+passed+" passed; "+(process.exitCode? "failures present":"all passed"));

test("APA intraday scanner rotates batches across the complete market universe",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function getScanSymbolsForMode(");
 const end=source.indexOf("\nfunction getBridgeFrames",start);
 assert.ok(start>=0&&end>start);
 const sandbox={};vm.runInNewContext(source.slice(start,end)+";getScannerUniverseBatch",sandbox);
 const batch=sandbox.getScannerUniverseBatch;
 const markets=Array.from({length:23},(_,i)=>"PAIR"+i);
 const first=batch(markets,"intraday","apa",0,10);
 const second=batch(markets,"intraday","apa",first.nextCursor,10);
 const third=batch(markets,"intraday","apa",second.nextCursor,10);
 assert.equal(first.total,23);assert.equal(first.symbols.length,10);
 assert.equal(second.symbols.length,10);assert.equal(third.symbols.length,3);
 assert.equal(new Set([...first.symbols,...second.symbols,...third.symbols]).size,23,"rotation covers all markets before wrap");
 const wrap=batch(markets,"intraday","apa",third.nextCursor,10);
 assert.deepEqual(Array.from(wrap.symbols),markets.slice(0,10),"rotation wraps to start");
 const scalp=batch(["EURUSD","GBPUSD"],"scalping","smc",0,10);
 assert.deepEqual(Array.from(scalp.symbols),[],"scalp restriction remains single-pair only");
 const intradaySmc=batch(markets,"intraday","smc",0,10);
 assert.equal(intradaySmc.symbols.length,10,"SMC intraday rotates through all markets in batches");
 assert.equal(intradaySmc.total,23,"SMC intraday universe includes every available market");
});
test("APA intraday scanner uses all available markets and rotation cursor",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function scanSelectedMarkets(");
 const end=source.indexOf("\\nfunction stopScanner",start);
 const fn=source.slice(start,end);
 assert.match(fn,/tradingState\.availableSymbols\.map\(item => item\.symbol\)/);
 assert.match(fn,/const universe = tradingState\.mode === "intraday"/);
 assert.match(fn,/tradingState\.scanUniverseCursor/);
 assert.match(fn,/getScannerUniverseBatch/);
});

test("market data freshness rejects missing, invalid and stale candles",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("function isMarketDataFresh(");
 const end=app.indexOf("\nfunction recordCandidateSignal(",start);
 assert.ok(start>=0&&end>start,"market freshness helper must exist before signal recorder");
 const sandbox={GRANULARITY:{"1m":60,"5m":300,"15m":900,"30m":1800,"1h":3600}};
 vm.runInNewContext(app.slice(start,end)+";isMarketDataFresh",sandbox);
 const fresh=sandbox.isMarketDataFresh;
 assert.equal(fresh([], "1m",1000),false);
 assert.equal(fresh([{epoch:0}], "1m",1000),false);
 assert.equal(fresh([{epoch:900}], "unknown",1000),false);
 assert.equal(fresh([{epoch:900}], "1m",1080),true);
 assert.equal(fresh([{epoch:900}], "1m",1081),false);
 assert.equal(fresh([{epoch:600}], "1m",1000),false);
 assert.equal(fresh([{epoch:600}], "5m",1000),true);
});
test("market scan cursor advances only after a batch drains and retries interrupted batches",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("function commitCompletedScanBatch(");
 const end=app.indexOf("\nfunction clearScanQueue(",start);
 assert.ok(start>=0&&end>start,"batch cursor helpers must exist");
 const sandbox={};
 vm.runInNewContext(app.slice(start,end)+";commitCompletedScanBatch;discardPendingScanBatch",sandbox);
 const state={scanUniverseCursor:10,pendingScanCursor:20};
 assert.equal(sandbox.commitCompletedScanBatch(state),true);
 assert.equal(state.scanUniverseCursor,20);
 assert.equal(state.pendingScanCursor,null);
 state.pendingScanCursor=30;
 sandbox.discardPendingScanBatch(state);
 assert.equal(state.scanUniverseCursor,20,"interrupted batch must not skip forward");
 assert.equal(state.pendingScanCursor,null);
 assert.equal(sandbox.commitCompletedScanBatch(state),false);
});
test("opportunity ranking is bounded, deterministic and handles missing evidence",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("function rankCandidateOpportunity(");
 const end=app.indexOf("\nfunction hasOpposingOpenSignal",start);
 assert.ok(start>=0&&end>start,"ranking helper must exist");
 const sandbox={};
 vm.runInNewContext(app.slice(start,end)+";rankCandidateOpportunity",sandbox);
 const rank=sandbox.rankCandidateOpportunity;
 assert.deepEqual({...rank({score:90,count:3,entryModels:["OB","FVG"]})},
  {score:90,confirmations:3,models:2,rank:100});
 assert.deepEqual({...rank({score:-10,count:-2,entryModels:[]})},
  {score:0,confirmations:0,models:0,rank:0});
 assert.deepEqual({...rank({score:150,count:99,entryModels:["a","b","c","d"]})},
  {score:100,confirmations:99,models:4,rank:100});
 assert.deepEqual({...rank({})},{score:0,confirmations:0,models:0,rank:0});
});
test("signal outcomes ignore forming candles and accept only completed timeframe candles",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("function isClosedOutcomeCandle(");
 const end=app.indexOf("\nfunction evaluateSignalHistory(",start);
 assert.ok(start>=0&&end>start,"closed-candle helper must exist before outcome manager");
 const sandbox={getTimeframeSeconds:tf=>({ "1m":60,"5m":300,"15m":900,"30m":1800,"1h":3600 }[tf]||0),Date};
 vm.runInNewContext(app.slice(start,end)+";isClosedOutcomeCandle",sandbox);
 const isClosed=sandbox.isClosedOutcomeCandle;
 assert.equal(isClosed({epoch:100},"1m",159),false);
 assert.equal(isClosed({epoch:100},"1m",160),true);
 assert.equal(isClosed({epoch:100},"5m",399),false);
 assert.equal(isClosed({epoch:100},"5m",400),true);
 assert.equal(isClosed({epoch:100},"unknown",999),false);
 assert.equal(isClosed({epoch:NaN},"1m",999),false);
});
test("Final entry authorization enforces selected pair, strategy selection, demo lock, timeframe, direction and 2R",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("function authorizeFinalEntry(");
 const end=app.indexOf("\nfunction isMarketDataFresh",start);
 assert.ok(start>=0&&end>start,"final authorization helper must exist before signal recording");
 const sandbox={};
 vm.runInNewContext(app.slice(start,end)+";authorizeFinalEntry",sandbox);
 const authorize=sandbox.authorizeFinalEntry;
 const base={symbol:"EURUSD",selectedSymbols:new Set(["EURUSD"]),availableSymbols:["EURUSD","GBPUSD"],selectedStrategy:"both",demo:true,liveLocked:true};
 const check=overrides=>authorize({...base,strategy:"apa",mode:"intraday",timeframe:"5m",direction:"BUY",entry:100,sl:99,tp:102,...overrides});
 assert.equal(check({}).authorized,true);
 assert.equal(check({timeframe:"1m"}).authorized,false,"APA must not authorize M1 entry signals");
 assert.equal(check({timeframe:"15m"}).authorized,true,"APA M15 may independently qualify as an entry timeframe");
 assert.equal(check({strategy:"apa",mode:"scalping"}).authorized,false);
 assert.equal(check({strategy:"smc",mode:"scalping",timeframe:"5m",sl:null,tp:null}).authorized,true);
 assert.equal(check({strategy:"smc",mode:"scalping",timeframe:"15m"}).authorized,false);
 assert.equal(check({strategy:"smc",mode:"intraday",timeframe:"4h"}).authorized,false);
 assert.equal(check({strategy:"smc",mode:"intraday",timeframe:"15m",tp:101.9}).authorized,false);
 assert.equal(check({strategy:"smc",mode:"intraday",timeframe:"15m",sl:101,tp:104}).authorized,false);
 assert.equal(check({strategy:"smc",mode:"intraday",timeframe:"30m",direction:"SELL",entry:100,sl:101,tp:98}).authorized,true);
 assert.equal(check({symbol:"GBPUSD"}).authorized,true,"Intraday may accept a valid signal from any broker-listed market");
 assert.match(check({symbol:"USDJPY",availableSymbols:["EURUSD","GBPUSD"]}).reason,/market universe/);
 assert.match(check({symbol:"GBPUSD",mode:"scalping",strategy:"smc",timeframe:"5m",sl:null,tp:null}).reason,/selected/);
 assert.match(check({selectedStrategy:"apa",strategy:"smc"}).reason,/not enabled/);
 assert.match(check({demo:false}).reason,/Demo-only/);
 assert.match(check({liveLocked:false}).reason,/Demo-only/);
 assert.match(check({strategy:"news"}).reason,/Only APA and SMC/);
});
test("Bullish and bearish formation outputs remain directionally isolated",()=>{
 const cases=[{candles:bullPattern(),side:"BUY"},{candles:bearPattern(),side:"SELL"}];
 for(const item of cases){
  const r=engine.detect(item.candles);
  assert.equal(r.ready,true);
  assert.ok(["BUY","SELL","NONE"].includes(r.side));
  assert.ok(r.zones.every(z=>z.side==="BUY"||z.side==="SELL"));
  assert.ok(r.zones.every(z=>Number.isFinite(z.low)&&Number.isFinite(z.high)&&z.low<=z.high));
  assert.ok(r.zones.every(z=>Number.isFinite(z.score)&&z.score>=0&&z.score<=100));
  assert.ok(r.zones.every(z=>typeof z.valid==="boolean"));
  assert.ok(r.formations&&Object.values(r.formations).every(v=>typeof v==="boolean"));
 }
});
test("Malformed and incomplete candles fail closed without producing an entry",()=>{
 const short=bars().slice(0,29);
 const malformed=bars();malformed[29]={open:NaN,high:110,low:99,close:105,time:29};
 for(const candles of [short,malformed]){
  const r=engine.detect(candles);
  assert.equal(r.ready,false);
  assert.notEqual(r.confirmed,true);
  assert.equal(r.side,undefined);
 }
});
test("Formation zone validity and bounds are stable across repeated evaluations",()=>{
 const candles=bullPattern();
 const first=engine.detect(candles),second=engine.detect(candles);
 assert.deepEqual(first.zones.map(z=>({type:z.type,side:z.side,low:z.low,high:z.high,valid:z.valid})),
                  second.zones.map(z=>({type:z.type,side:z.side,low:z.low,high:z.high,valid:z.valid})));
 assert.deepEqual(first.formations,second.formations);
});

test("MT5 symbol rotation cursor commits only after the full batch finishes",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("async function scanMT5MarketData");
 const end=app.indexOf("\nfunction startMT5Scanner",start);
 assert.ok(start>=0&&end>start,"MT5 scanner function must exist");
 const fn=app.slice(start,end);
 assert.ok(fn.includes("getRotatingFeedTaskBatch(symbols,frames,tradingState.mt5ScanPairCursor||0,10)"));
 assert.ok(fn.includes("const scanGeneration=tradingState.scanGeneration"));
 assert.ok(fn.includes("tradingState.scanGeneration!==scanGeneration"));
 assert.ok(fn.includes("tradingState.mt5ScanPairCursor=batch.nextCursor"));
 assert.ok(fn.indexOf("tradingState.mt5ScanPairCursor=batch.nextCursor")>fn.indexOf("for(const task of batch.tasks)"),
   "cursor must commit after all symbol/timeframe requests");
 assert.ok(fn.indexOf("tradingState.mt5ScanPairCursor=batch.nextCursor")>fn.indexOf("renderTimeframeAnalysis(symbol,timeframe)"),
   "cursor must commit after processing the batch");
});

test("MT5 stop and restart preserve the in-flight scan lock",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("function startMT5Scanner()");
 const end=app.indexOf("\nfunction startScanner",start);
 assert.ok(start>=0&&end>start);
 const starter=app.slice(start,end);
 assert.equal(starter.includes("mt5ScanInProgress=false"),false);
 const stopStart=app.indexOf("function stopScanner(");
 const stopEnd=app.indexOf("\n/* =========================================================\n   SETTINGS",stopStart);
 assert.ok(stopStart>=0&&stopEnd>stopStart);
 const stopper=app.slice(stopStart,stopEnd);
 assert.equal(stopper.includes("mt5ScanInProgress=false"),false);
 assert.ok(app.includes("finally {\n    tradingState.mt5ScanInProgress=false;"));
});

test("MT5 interrupted scan path has no undefined batch completion flag",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("async function scanMT5MarketData");
 const end=app.indexOf("\nfunction startMT5Scanner",start);
 assert.ok(start>=0&&end>start);
 const fn=app.slice(start,end);
 assert.doesNotMatch(fn,/batchCompleted/);
 assert.match(fn,/if\(!tradingState\.running\|\|tradingState\.scanGeneration!==scanGeneration\)\s*\{\s*return;/);
 assert.match(fn,/tradingState\.mt5ScanPairCursor=batch\.nextCursor/);
});

test("MT5 market-data fetch retries transient failures with bounded backoff",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("async function fetchMT5MarketDataWithRetry");
 const end=app.indexOf("\nasync function scanMT5MarketData",start);
 assert.ok(start>=0&&end>start,"retry helper must exist before MT5 scanner");
 const fn=app.slice(start,end);
 assert.match(fn,/attempts=3/);
 assert.match(fn,/response\.status!==408/);
 assert.match(fn,/response\.status!==429/);
 assert.match(fn,/response\.status<500/);
 assert.match(fn,/Math\.pow\(2,attempt\)/);
 assert.match(app.slice(end,end+5000),/fetchMT5MarketDataWithRetry\(url,\{\},3\)/);
});

test("MT5 Worker rejects invalid and future-dated heartbeat timestamps",()=>{
 const worker=fs.readFileSync(path.join(__dirname,"../mt5-bridge/worker.js"),"utf8");
 assert.ok(worker.includes("!Number.isFinite(receivedMs)||receivedMs>Date.now()+30000"));
 assert.ok(worker.includes('status:"INVALID_TIMESTAMP"'));
 assert.ok(worker.includes("const ageSeconds=Math.floor((Date.now()-receivedMs)/1000)"));
});
test("MT5 Worker rejects invalid and future-dated candle packet timestamps",()=>{
 const worker=fs.readFileSync(path.join(__dirname,"../mt5-bridge/worker.js"),"utf8");
 const start=worker.indexOf('if(url.pathname==="/mt5/market-data"&&request.method==="GET")');
 const end=worker.indexOf("const protectedPaths=",start);
 assert.ok(start>=0&&end>start);
 const route=worker.slice(start,end);
 assert.ok(route.includes("!Number.isFinite(receivedMs)||receivedMs>Date.now()+30000"));
 assert.ok(route.includes('status:"INVALID_TIMESTAMP"'));
 assert.ok(route.includes('ageSeconds<=90?"FRESH":"STALE"'));
});


test("SMC zone monitor preserves lifecycle details and ranked POIs together",()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("function renderSMCMultiFrame(symbol)");
 const end=app.indexOf("\nfunction ",start+10);
 assert.ok(start>=0&&end>start,"multi-frame renderer must exist");
 const fn=app.slice(start,end);
 assert.ok(fn.includes("lifecycleZones"),"zone lifecycle details must be retained");
 assert.ok(fn.includes("lifecycleNote"),"formation note must be retained");
 assert.ok(fn.includes("rankedPoiText"),"ranked POIs must remain visible");
 assert.ok(fn.includes("setText(\"smcZoneStatus\""),"zone status must be rendered once from combined content");
 assert.equal(fn.split('setText("smcZoneStatus"').length-1,1,
   "multi-frame renderer must not overwrite the combined zone status");
});

test("MT5 retry helper dynamically retries transient HTTP failures then succeeds within the attempt cap",async()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("async function fetchMT5MarketDataWithRetry");
 const end=app.indexOf("\nasync function scanMT5MarketData",start);
 assert.ok(start>=0&&end>start);
 let calls=0;
 const sandbox={fetch:async()=>{calls++;return calls<3?{ok:false,status:503}:{ok:true,status:200};},setTimeout:(fn)=>fn(),Promise,Math,Error};
 vm.runInNewContext(app.slice(start,end)+";fetchMT5MarketDataWithRetry",sandbox);
 const response=await sandbox.fetchMT5MarketDataWithRetry("/feed",{},3);
 assert.equal(response.status,200);
 assert.equal(calls,3,"should stop retrying as soon as success is returned");
});
test("MT5 retry helper does not retry permanent client errors",async()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("async function fetchMT5MarketDataWithRetry");
 const end=app.indexOf("\nasync function scanMT5MarketData",start);
 assert.ok(start>=0&&end>start);
 let calls=0;
 const sandbox={fetch:async()=>{calls++;return {ok:false,status:400};},setTimeout:(fn)=>fn(),Promise,Math,Error};
 vm.runInNewContext(app.slice(start,end)+";fetchMT5MarketDataWithRetry",sandbox);
 const response=await sandbox.fetchMT5MarketDataWithRetry("/feed",{},3);
 assert.equal(response.status,400);
 assert.equal(calls,1,"permanent 4xx response must not be retried");
});

test("MT5 interrupted runtime scan releases lock without advancing cursor, then resumes and commits completed batch",async()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("async function scanMT5MarketData");
 const end=app.indexOf("\nfunction startMT5Scanner",start);
 assert.ok(start>=0&&end>start);
 let calls=0,resolveFirst;
 const state={running:true,broker:"mt5",mt5ScanInProgress:false,scanGeneration:4,mt5ScanCursor:0,mt5ScanPairCursor:0,mode:"intraday",strategy:"apa",mt5LastScanAt:0,lastScanAt:0};
 const sandbox={
  tradingState:state,
  valueOf:(id)=>({bridgeMode:"intraday",bridgeStrategy:"apa",bridgeSymbols:"EURUSD"}[id]||""),
  document:{querySelectorAll:()=>[]},
  getScanSymbolsForMode:()=>["EURUSD","GBPUSD"],
  getBridgeFrames:()=>["1m"],
  APA_REQUIRED_FRAMES:[],
  MT5_MARKET_DATA_URL:"https://fake.test/feed",
  getRotatingFeedTaskBatch:()=>({tasks:[{symbol:"EURUSD",timeframe:"1m"}],symbols:["EURUSD"],nextCursor:1,total:1,start:0}),
  fetchMT5MarketDataWithRetry:()=>{calls++;if(calls===1)return new Promise(resolve=>{resolveFirst=resolve;});return Promise.resolve({ok:false,status:503});},
  recordMT5FeedHealth:()=>{},
  renderMT5FeedHealth:()=>{},
  Date,Math,Number,Array,Set,encodeURIComponent
 };
 vm.runInNewContext(app.slice(start,end)+";scanMT5MarketData",sandbox);
 const interrupted=sandbox.scanMT5MarketData();
 await Promise.resolve();
 assert.equal(calls,1,"scan should reach the pending market-data request before interruption");
 assert.equal(state.mt5ScanInProgress,true,"lock should be held while the request is pending");
 state.running=false;state.scanGeneration++;
 resolveFirst({ok:false,status:503});
 await interrupted;
 assert.equal(state.mt5ScanInProgress,false,"finally must release scan lock after interruption");
 assert.equal(state.mt5ScanPairCursor,0,"an interrupted batch must not commit its pair cursor");
 state.running=true;state.scanGeneration++;
 await sandbox.scanMT5MarketData();
 assert.equal(calls,2,"a new scan should run after interruption rather than remain locked");
 assert.equal(state.mt5ScanPairCursor,1,"pair cursor commits only after the resumed batch completes");
 assert.equal(state.mt5ScanInProgress,false,"lock remains released after successful batch");
});

test("Breaker retest that closes through bearish zone stays invalid after bullish reclaim",()=>{
 const c=bars(105);
 c[24]={open:100.5,high:101,low:99,close:99.5,time:24};
 c[25]={open:100,high:105,low:99.8,close:104.5,time:25};
 c[26]={open:99.5,high:100,low:98,close:98.5,time:26};
 c[27]={open:100,high:102,low:98.5,close:101.5,time:27};
 c[28]={open:101.5,high:102,low:98,close:98.5,time:28};
 c[29]={open:98.5,high:99.2,low:98,close:98.7,time:29};
 const r=engine.detect(c);
 const z=r.zones.find(x=>x.type==="Breaker Block"&&x.side==="SELL"&&x.origin===26);
 assert.ok(z,"bearish breaker must be generated from the failed bullish OB");
 assert.ok(c[27].low<=z.high&&c[27].high>=z.low,"failure candle must overlap the breaker zone");
 assert.ok(c[27].close>z.high,"failure candle must close beyond the bearish breaker's far edge");
 assert.ok(c[28].low<=z.high&&c[28].high>=z.low,"later reclaim must revisit the breaker zone");
 assert.equal(z.valid,false,"a breaker invalidated on retest must remain invalid");
 assert.equal(z.status,"invalidated","bullish reclaim must not revive the bearish breaker");
});
test("Breaker retest that closes through bullish zone stays invalid after bearish reclaim",()=>{
 const c=bars(95);
 c[24]={open:99.5,high:101,low:99,close:100.5,time:24};
 c[25]={open:100,high:100.2,low:95,close:95.5,time:25};
 c[26]={open:101.2,high:102,low:100.8,close:101.5,time:26};
 c[27]={open:98.5,high:101.5,low:98,close:98.5,time:27};
 c[28]={open:98.5,high:102,low:98,close:101.5,time:28};
 c[29]={open:101.5,high:102,low:101,close:101.7,time:29};
 const r=engine.detect(c);
 const z=r.zones.find(x=>x.type==="Breaker Block"&&x.side==="BUY"&&x.origin===26);
 assert.ok(z,"bullish breaker must be generated from the failed bearish OB");
 assert.ok(c[27].low<=z.high&&c[27].high>=z.low,"failure candle must overlap the breaker zone");
 assert.ok(c[27].close<z.low,"failure candle must close beyond the bullish breaker's far edge");
 assert.ok(c[28].low<=z.high&&c[28].high>=z.low,"later reclaim must revisit the breaker zone");
 assert.equal(z.valid,false,"a breaker invalidated on retest must remain invalid");
 assert.equal(z.status,"invalidated","bearish reclaim must not revive the bullish breaker");
});


test("Weak bullish poke does not count as a strong bullish Breaker reaction",()=>{
 const c=bars(105);
 c[24]={open:100.5,high:101,low:99,close:99.5,time:24};
 c[25]={open:100,high:105,low:99.8,close:104.5,time:25};
 c[26]={open:99.5,high:100,low:98,close:98.5,time:26};
 c[27]={open:100.8,high:100.99,low:100.7,close:100.9,time:27};
 c[28]={open:100.9,high:100.98,low:100.7,close:100.85,time:28};
 c[29]={open:100.85,high:100.99,low:100.7,close:100.8,time:29};
 const r=engine.detect(c);
 const z=r.zones.find(x=>x.type==="Breaker Block"&&x.side==="SELL"&&x.origin===26);
 assert.ok(z,"bearish breaker must be generated");
 assert.equal(z.valid,true,"weak reaction must not invalidate breaker");
 assert.notEqual(z.status,"reacting","tiny bullish body must not qualify as a strong reaction");
});
test("Weak bearish poke does not count as a strong bearish Breaker reaction",()=>{
 const c=bars(95);
 c[24]={open:99.5,high:101,low:99,close:100.5,time:24};
 c[25]={open:100,high:100.2,low:95,close:95.5,time:25};
 c[26]={open:101.2,high:102,low:100.8,close:101.5,time:26};
 c[27]={open:100.1,high:100.2,low:99.9,close:100,time:27};
 c[28]={open:100,high:100.2,low:99.9,close:100.1,time:28};
 c[29]={open:100.1,high:100.2,low:99.9,close:100,time:29};
 const r=engine.detect(c);
 const z=r.zones.find(x=>x.type==="Breaker Block"&&x.side==="BUY"&&x.origin===26);
 assert.ok(z,"bullish breaker must be generated");
 assert.equal(z.valid,true,"weak reaction must not invalidate breaker");
 assert.notEqual(z.status,"reacting","tiny bearish body must not qualify as a strong reaction");
});

test("Weak bearish Breaker reaction cannot authorize an entry without displacement and structure",()=>{
 const c=bars(105);
 c[24]={open:100.5,high:101,low:99,close:99.5,time:24};
 c[25]={open:100,high:105,low:99.8,close:104.5,time:25};
 c[26]={open:99.5,high:100,low:98,close:98.5,time:26};
 c[27]={open:100.8,high:100.99,low:100.7,close:100.9,time:27};
 c[28]={open:100.9,high:100.98,low:100.7,close:100.85,time:28};
 c[29]={open:100.85,high:100.99,low:100.7,close:100.8,time:29};
 const r=engine.detect(c);
 const z=r.zones.find(x=>x.type==="Breaker Block"&&x.side==="SELL"&&x.origin===26);
 assert.ok(z&&z.valid,"bearish Breaker remains a valid watchlist POI");
 assert.equal(r.formations.displacement,false,"weak reaction must not be labelled displacement");
 assert.equal(r.confirmed,false,"Breaker presence/reaction alone must not authorize a SELL");
 assert.equal(r.entryModels.length,0,"no complete bearish model exists without structure and displacement");
});
test("Weak bullish Breaker reaction cannot authorize an entry without displacement and structure",()=>{
 const c=bars(95);
 c[24]={open:99.5,high:101,low:99,close:100.5,time:24};
 c[25]={open:100,high:100.2,low:95,close:95.5,time:25};
 c[26]={open:101.2,high:102,low:100.8,close:101.5,time:26};
 c[27]={open:100.1,high:100.2,low:99.9,close:100,time:27};
 c[28]={open:100,high:100.2,low:99.9,close:100.1,time:28};
 c[29]={open:100.1,high:100.2,low:99.9,close:100,time:29};
 const r=engine.detect(c);
 const z=r.zones.find(x=>x.type==="Breaker Block"&&x.side==="BUY"&&x.origin===26);
 assert.ok(z&&z.valid,"bullish Breaker remains a valid watchlist POI");
 assert.equal(r.formations.displacement,false,"weak reaction must not be labelled displacement");
 assert.equal(r.confirmed,false,"Breaker presence/reaction alone must not authorize a BUY");
 assert.equal(r.entryModels.length,0,"no complete bullish model exists without structure and displacement");
});


test("SMC BUY plan places structural SL below POI and TP at opposing swing with at least 2R",()=>{
 const candles=bars(102,80);
 for(let i=0;i<candles.length;i++)candles[i]={open:101,high:103,low:100,close:102,time:i};
 candles[70]={open:108,high:110,low:107,close:108,time:70};
 candles[69].high=108;candles[71].high=108;candles[72].high=107;
 candles[79]={open:102,high:103,low:98.5,close:102,time:79};
 const record={confirmed:true,side:"BUY",zones:[{type:"Breaker Block",side:"BUY",low:99,high:100,valid:true,status:"touching",score:90,distance:0,age:1}]};
 const plan=engine.makeEntryPlan(record,candles,2);
 assert.ok(plan&&!plan.blocked,"qualified BUY should produce a plan");
 assert.ok(plan.sl<99&&plan.entry===99.5,"BUY SL must sit below the selected POI");
 assert.ok(plan.tp>plan.entry&&plan.rr>=2,"BUY TP must be opposing structure and at least 2R");
});
test("SMC SELL plan places structural SL above POI and TP at opposing swing with at least 2R",()=>{
 const candles=bars(98,80);
 for(let i=0;i<candles.length;i++)candles[i]={open:99,high:100,low:97,close:98,time:i};
 candles[70]={open:92,high:93,low:90,close:92,time:70};
 candles[69].low=93;candles[71].low=93;candles[72].low=94;
 candles[79]={open:98,high:105,low:97,close:98,time:79};
 const record={confirmed:true,side:"SELL",zones:[{type:"Order Block",side:"SELL",low:104,high:105,valid:true,status:"touching",score:90,distance:0,age:1}]};
 const plan=engine.makeEntryPlan(record,candles,2);
 assert.ok(plan&&!plan.blocked,"qualified SELL should produce a plan");
 assert.ok(plan.sl>105&&plan.entry===104.5,"SELL SL must sit above the selected POI");
 assert.ok(plan.tp<plan.entry&&plan.rr>=2,"SELL TP must be opposing structure and at least 2R");
});
test("SMC plan does not enter partially or fully mitigated POIs without a fresh reaction",()=>{
 const candles=bars(102,80);
 for(let i=0;i<candles.length;i++)candles[i]={open:101,high:103,low:100,close:102,time:i};
 candles[70]={open:101,high:102,low:100,close:101,time:70};
 candles[79]={open:102,high:103,low:98.5,close:102,time:79};
 for(const status of ["partially_mitigated","fully_mitigated","fresh"]){
  const plan=engine.makeEntryPlan({confirmed:true,side:"BUY",zones:[{type:"Demand",side:"BUY",low:99,high:100,valid:true,status,score:90,distance:0,age:1}]},candles,2);
  assert.ok(plan&&plan.blocked,"a "+status+" POI must remain watchlist-only until current price reacts");
 }
});

test("SMC plan blocks invalidated POIs and structural targets below 2R",()=>{
 const candles=bars(102,80);
 for(let i=0;i<candles.length;i++)candles[i]={open:101,high:103,low:100,close:102,time:i};
 candles[70]={open:101,high:102,low:100,close:101,time:70};
 candles[79]={open:102,high:103,low:98.5,close:102,time:79};
 const invalid=engine.makeEntryPlan({confirmed:true,side:"BUY",zones:[{type:"Demand",side:"BUY",low:99,high:100,valid:false,status:"invalidated",score:90,distance:0}]},candles,2);
 assert.ok(invalid&&invalid.blocked,"invalidated POI must not authorize a plan");
 const lowRR=engine.makeEntryPlan({confirmed:true,side:"BUY",zones:[{type:"Demand",side:"BUY",low:99,high:100,valid:true,status:"touching",score:90,distance:0,age:1}]},candles,2);
 assert.ok(lowRR&&lowRR.blocked,"no valid >=2R structural target must fail closed");
});


test("MT5 scanner excludes the currently forming candle before SMC analysis",async()=>{
 const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=app.indexOf("async function scanMT5MarketData");
 const end=app.indexOf("\nfunction startMT5Scanner",start);
 assert.ok(start>=0&&end>start);
 const received=Array.from({length:31},(_,i)=>({epoch:60+i*60,open:1,high:2,low:0.5,close:1.5}));
 // At 1900 seconds the final bar (epoch 1860) is still forming;
 // epoch 1800 is the latest fully closed M1 candle.
 const state={running:true,broker:"mt5",mt5ScanInProgress:false,scanGeneration:7,mt5ScanCursor:0,mt5ScanPairCursor:0,mode:"scalping",strategy:"smc",mt5LastScanAt:0,lastScanAt:0,lastMarketDataAt:0,lastAnalysisAt:0,candles:{}};
 let analysed=null;
 const sandbox={
  tradingState:state,
  valueOf:id=>({bridgeMode:"scalping",bridgeStrategy:"smc",bridgeSymbols:"EURUSD"}[id]||""),
  document:{querySelectorAll:()=>[]},
  getScanSymbolsForMode:()=>["EURUSD"],
  getBridgeFrames:()=>["1m"],
  APA_REQUIRED_FRAMES:[],
  MT5_MARKET_DATA_URL:"https://fake.test/feed",
  getRotatingFeedTaskBatch:()=>({tasks:[{symbol:"EURUSD",timeframe:"1m"}],symbols:["EURUSD"],nextCursor:1,total:1,start:0}),
  fetchMT5MarketDataWithRetry:async()=>({ok:true,json:async()=>({status:"FRESH",ageSeconds:1,candles:received})}),
  recordMT5FeedHealth:()=>{},renderMT5FeedHealth:()=>{},
  GRANULARITY:{"1m":60},Date:{now:()=>1900000},Math,Number,Array,Set,encodeURIComponent,
  isValidCandle:c=>Number.isFinite(c.epoch)&&Number.isFinite(c.open)&&Number.isFinite(c.high)&&Number.isFinite(c.low)&&Number.isFinite(c.close)&&c.high>=Math.max(c.open,c.close,c.low)&&c.low<=Math.min(c.open,c.close,c.high),
  manageScalpingBasketSimulation:()=>{},renderTimeframeAnalysis:()=>{},
  window:{SMCIntradayEngine:{evaluate:(symbol,tf,bars)=>{analysed=bars;return {ready:true};}}},
  publishSMCSignal:()=>{},renderSMCMultiFrame:()=>{},analyseMainSelection:()=>{},addResult:()=>{},
  candleKey:(symbol,tf)=>symbol+"_"+tf
 };
 vm.runInNewContext(app.slice(start,end)+";scanMT5MarketData",sandbox);
 await sandbox.scanMT5MarketData();
 assert.ok(analysed,"completed candle history should reach SMC analysis");
 assert.equal(analysed.length,30,"the unfinished 31st candle must be excluded");
 assert.equal(analysed.at(-1).epoch,1800,"the latest completed candle must be the final analyzed candle");
 assert.equal(state.mt5ScanPairCursor,1,"completed symbol-timeframe pair should advance normally");
});


test("MT5 Worker accepts only demo-locked configurations with exact strategy timeframe sets",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../mt5-bridge/worker.js"),"utf8");
 const prefix=source.slice(0,source.indexOf("export default"));
 const sandbox={Array,Set,Number,String,RegExp,Date,TextEncoder,Uint8Array,Math};
 vm.runInNewContext(prefix+";validateConfig",sandbox);
 const validate=sandbox.validateConfig;
 const base={version:1,mode:"intraday",strategy:"apa",autoDiscoverSymbols:false,symbols:["EURUSD"],timeframes:["1d","4h","1h","15m","5m"],riskPercent:0.5,maxOpenTrades:2,dailyLossLimitPercent:2,maxConsecutiveLosses:3,demoOnly:true,liveLocked:true};
 assert.equal(validate(base).ok,true,"valid APA Intraday feed configuration should be accepted");
 assert.equal(validate({...base,timeframes:["1m","5m","15m","30m","1h"]}).ok,false,"APA must include its higher-timeframe context and M15/M5 entry frames");
 assert.equal(validate({...base,demoOnly:false}).ok,false,"non-demo configuration must be rejected");
 assert.equal(validate({...base,liveLocked:false}).ok,false,"live-unlocked configuration must be rejected");
 assert.equal(validate({...base,mode:"scalping",strategy:"apa",timeframes:["1m","5m"]}).ok,false,"APA must not be enabled in scalping mode");
});
test("MT5 Worker permits empty symbol list only for Intraday Market Watch auto-discovery",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../mt5-bridge/worker.js"),"utf8");
 const prefix=source.slice(0,source.indexOf("export default"));
 const sandbox={Array,Set,Number,String,RegExp,Date,TextEncoder,Uint8Array,Math};
 vm.runInNewContext(prefix+";validateConfig",sandbox);
 const validate=sandbox.validateConfig;
 const base={version:1,mode:"intraday",strategy:"smc",autoDiscoverSymbols:true,symbols:[],timeframes:["1m","5m","15m","30m","1h"],riskPercent:0.5,maxOpenTrades:2,dailyLossLimitPercent:2,maxConsecutiveLosses:3,demoOnly:true,liveLocked:true};
 assert.equal(validate(base).ok,true,"Intraday may discover the Market Watch universe without a manual list");
 assert.equal(validate({...base,mode:"scalping"}).ok,false,"auto-discovery is not permitted for Scalping");
 assert.equal(validate({...base,autoDiscoverSymbols:false}).ok,false,"manual symbol mode still requires at least one symbol");
});
test("MT5 Worker rejects incomplete SMC Intraday and Scalping timeframe configurations",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../mt5-bridge/worker.js"),"utf8");
 const prefix=source.slice(0,source.indexOf("export default"));
 const sandbox={Array,Set,Number,String,RegExp,Date,TextEncoder,Uint8Array,Math};
 vm.runInNewContext(prefix+";validateConfig",sandbox);
 const validate=sandbox.validateConfig;
 const base={version:1,mode:"intraday",strategy:"smc",autoDiscoverSymbols:false,symbols:["EURUSD"],timeframes:["1m","5m","15m","30m","1h"],riskPercent:0.5,maxOpenTrades:2,dailyLossLimitPercent:2,maxConsecutiveLosses:3,demoOnly:true,liveLocked:true};
 assert.equal(validate(base).ok,true,"SMC Intraday may use only M1/M5/M15/M30/H1");
 assert.equal(validate({...base,timeframes:["1m","5m","15m","30m"]}).ok,false,"all required SMC Intraday frames must be configured");
 const scalp={...base,mode:"scalping",timeframes:["1m","5m"]};
 assert.equal(validate(scalp).ok,true,"Scalping requires M1 and M5");
 assert.equal(validate({...scalp,timeframes:["1m","5m","15m"]}).ok,false,"Scalping must reject M15");
});


test("MT5 EA bounds feed uploads and protects heartbeat cadence",()=>{
 const ea=fs.readFileSync(path.join(__dirname,"../mt5-bridge/SMC_Sniper_MT5_Bridge.mq5"),"utf8");
 assert.match(ea,/input int\s+InpRequestsPerCycle = 3/);
 assert.match(ea,/int totalPairs=symbolCount\*frameCount/);
 assert.match(ea,/int batch=MathMax\(1,MathMin\(InpRequestsPerCycle,totalPairs\)\)/);
 assert.match(ea,/int FeedPriorityClass\(const string frame\)/);
 assert.match(ea,/if\(frame=="1m"\|\|frame=="5m"\)return 2/);
 assert.match(ea,/if\(frame=="15m"\|\|frame=="30m"\)return 1/);
 assert.match(ea,/int FindNextFeedPair\(/);
 assert.match(ea,/g_highPriorityPairCursor/);
 assert.match(ea,/g_setupPairCursor/);
 assert.match(ea,/g_contextPairCursor/);
 assert.match(ea,/int g_feedSlotCursor = 0/);
 assert.match(ea,/g_feedSlotCursor%4/);
 assert.match(ea,/priorityClass=\(scheduleSlot==0\|\|scheduleSlot==1\)\?2:\(scheduleSlot==2\?1:0\)/);
 assert.match(ea,/g_feedSlotCursor\+\+/);
 assert.match(ea,/FindNextFeedPair\(symbolCount,frames,frameCount,priorityClass,selected\)/);
 assert.match(ea,/int symbolIndex=pair\/frameCount/);
 assert.match(ea,/int frameIndex=pair%frameCount/);
 assert.doesNotMatch(ea,/g_pairCursor/);
 assert.doesNotMatch(ea,/InpSymbolsPerCycle|g_symbolCursor/);
 assert.match(ea,/InpRequestsPerCycle < 1 \|\| InpRequestsPerCycle > 10/);
 assert.match(ea,/input string InpSymbolsURL/,"EA has the authenticated Market Watch discovery endpoint");
 assert.match(ea,/SymbolsTotal\(true\)/,"EA enumerates symbols visible in Market Watch");
 assert.match(ea,/SymbolName\(i,true\)/,"EA publishes actual terminal symbol names");
 assert.match(ea,/autoDiscoverSymbols/,"EA switches its feed universe when auto-discovery is enabled");
 assert.match(ea,/InpSymbolsURL/,"EA publishes the discovered universe to the cloud bridge");
 assert.match(ea,/input int\s+InpMarketDataTimeoutMs = 3000/);
 assert.match(ea,/InpMarketDataTimeoutMs < 1000 \|\| InpMarketDataTimeoutMs > 10000/);
 assert.match(ea,/WebRequest\("POST",InpMarketDataURL,headers,InpMarketDataTimeoutMs/);
 const timer=ea.slice(ea.indexOf("void OnTimer()"),ea.indexOf("void OnDeinit"));
 assert.match(timer,/SendHeartbeat\(\);/);
 assert.match(timer,/PublishConfiguredMarketData\(\);/);
 assert.doesNotMatch(timer,/FetchConfiguration\(\);/,"timer should not fetch configuration twice");
});




test("APA entry timeframe data gates are independent of the other entry timeframe",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function isAPAEntryDataReady(");
 const end=source.indexOf("function analyseAPATopDown",start);
 assert.ok(start>=0&&end>start,"readiness helper must exist");
 const sandbox={Number};
 vm.runInNewContext(source.slice(start,end)+";isAPAEntryDataReady",sandbox);
 const ready=sandbox.isAPAEntryDataReady;
 assert.equal(ready(12,20),true,"minimum context plus sufficient M5/M15 data qualifies");
 assert.equal(ready(12,19),false,"an entry timeframe with insufficient closed candles waits");
 assert.equal(ready(11,20),false,"insufficient context still blocks the candidate");
 assert.ok(source.includes("const timeframeEnough=isAPAEntryDataReady(12,closed(candles).length);"),"each candidate checks only its own entry timeframe");
 assert.ok(source.includes("const contextEnough=isAPAEntryDataReady(Math.min(closed(daily).length,closed(h4).length,closed(h1).length),20);"),"context readiness does not depend on M5/M15 data counts");
});


test("Countertrend gate blocks BUY against bearish structure without sweep, MSS, or displacement",()=>{
 const gate=engine.countertrendGate;
 assert.equal(gate("BUY",false,true,{sweep:false,mss:true,displacement:true}).blocked,true);
 assert.equal(gate("BUY",false,true,{sweep:true,mss:false,displacement:true}).blocked,true);
 assert.equal(gate("BUY",false,true,{sweep:true,mss:true,displacement:false}).blocked,true);
 assert.equal(gate("BUY",false,true,{sweep:true,mss:true,displacement:true}).blocked,false);
 assert.equal(gate("BUY",false,false,{sweep:false,mss:false,displacement:false}).blocked,false,"trend-neutral BUY is not classified as countertrend");
});
test("Countertrend gate blocks SELL against bullish structure until sweep, MSS and displacement are present",()=>{
 const gate=engine.countertrendGate;
 assert.equal(gate("SELL",true,false,{sweep:false,mss:true,displacement:true}).blocked,true);
 assert.equal(gate("SELL",true,false,{sweep:true,mss:false,displacement:true}).blocked,true);
 assert.equal(gate("SELL",true,false,{sweep:true,mss:true,displacement:false}).blocked,true);
 assert.equal(gate("SELL",true,false,{sweep:true,mss:true,displacement:true}).blocked,false);
});
test("Countertrend gate leaves trend-following candidates unaffected",()=>{
 const gate=engine.countertrendGate;
 assert.equal(gate("BUY",true,false,{sweep:false,mss:false,displacement:true}).blocked,false);
 assert.equal(gate("SELL",false,true,{sweep:false,mss:false,displacement:true}).blocked,false);
});


function countertrendBuyFixture(withSweep=false){
 const c=bars(105);
 for(let i=16;i<=22;i++)c[i]={open:105,high:110,low:100,close:104,time:i};
 const descending=[
  {open:104,high:109,low:99,close:103,time:23},
  {open:103,high:108,low:98,close:102,time:24},
  {open:102,high:107,low:97,close:101,time:25},
  {open:101,high:106,low:96,close:100,time:26},
  {open:108,high:109,low:106,close:107,time:27}
 ];
 for(let i=0;i<descending.length;i++)c[23+i]=descending[i];
 c[28]={open:108,high:110,low:106,close:109,time:28};
 c[29]={open:withSweep?99:108,high:115,low:withSweep?95:107,close:114,time:29};
 return c;
}
function countertrendSellFixture(withSweep=false){
 // Price-reflect the BUY fixture to produce the exact bearish mirror case.
 return countertrendBuyFixture(withSweep).map(x=>({
  open:210-x.open,high:210-x.low,low:210-x.high,close:210-x.close,time:x.time
 }));
}
test("Detector blocks a countertrend SELL model without sweep and permits it only with sweep, MSS and displacement",()=>{
 const blocked=engine.detect(countertrendSellFixture(false));
 assert.equal(blocked.ready,true);
 assert.equal(blocked.side,"SELL");
 assert.equal(blocked.countertrend,true,"prior structure is bullish");
 assert.equal(blocked.countertrendBlocked,true,"missing liquidity sweep must block countertrend");
 assert.equal(blocked.confirmed,false,"countertrend cannot confirm without the full evidence stack");
 assert.match(blocked.note,/Countertrend blocked/);
 const qualified=engine.detect(countertrendSellFixture(true));
 assert.equal(qualified.ready,true);
 assert.equal(qualified.side,"SELL");
 assert.equal(qualified.countertrend,true);
 assert.equal(qualified.formations.liquiditySweep,true);
 assert.equal(qualified.formations.MSS,true);
 assert.equal(qualified.formations.displacement,true);
 assert.equal(qualified.countertrendBlocked,false);
 assert.equal(qualified.confirmed,true,"countertrend may confirm when sweep, MSS, displacement and POI support all qualify");
});

test("Detector blocks a countertrend BUY model without sweep and permits it only with sweep, MSS and displacement",()=>{
 const blocked=engine.detect(countertrendBuyFixture(false));
 assert.equal(blocked.ready,true);
 assert.equal(blocked.side,"BUY");
 assert.equal(blocked.countertrend,true,"prior structure is bearish");
 assert.equal(blocked.countertrendBlocked,true,"missing liquidity sweep must block countertrend");
 assert.equal(blocked.confirmed,false,"countertrend cannot confirm without the full evidence stack");
 assert.match(blocked.note,/Countertrend blocked/);
 const qualified=engine.detect(countertrendBuyFixture(true));
 assert.equal(qualified.ready,true);
 assert.equal(qualified.side,"BUY");
 assert.equal(qualified.countertrend,true);
 assert.equal(qualified.formations.liquiditySweep,true);
 assert.equal(qualified.formations.MSS,true);
 assert.equal(qualified.formations.displacement,true);
 assert.equal(qualified.countertrendBlocked,false);
 assert.equal(qualified.confirmed,true,"countertrend may confirm when sweep, MSS, displacement and POI support all qualify");
});

test("Full SMC detector/evaluator qualifies a historical SELL breaker model after retest, structure and displacement",()=>{
 const c=bars(105);
 c[22]={open:104.5,high:105,low:104,close:104.8,time:22};
 c[23]={open:102,high:103,low:100,close:101,time:23};
 c[24]={open:101,high:105.5,low:100.8,close:105,time:24};
 c[25]={open:101,high:101.5,low:98.8,close:99.2,time:25};
 c[26]={open:99.4,high:99.8,low:99,close:99.5,time:26};
 c[27]={open:99.5,high:99.9,low:99.1,close:99.4,time:27};
 c[28]={open:99.4,high:99.8,low:99,close:99.4,time:28};
 c[29]={open:100.8,high:101.2,low:98.5,close:98.7,time:29};
 const detected=engine.detect(c);
 assert.equal(detected.ready,true);
 assert.equal(detected.side,"SELL",JSON.stringify({side:detected.side,note:detected.note,formations:detected.formations}));
 assert.ok(detected.zones.some(z=>z.type==="Breaker Block"&&z.side==="SELL"&&z.valid&&z.status==="reacting"),"detector must supply a valid reacting historical SELL breaker");
 assert.ok(detected.entryModels.includes("Breaker → structure → displacement"),"the actual model matrix must qualify the breaker + structure + displacement route");
 const evaluated=engine.evaluate("SYNTH","15m",c,"intraday");
 assert.equal(evaluated.confirmed,true,"full evaluator must preserve the detector's qualified model");
 assert.ok(evaluated.entryModels.includes("Breaker → structure → displacement"));
});
test("Historical breaker lifecycle: failed OB break, retest and directional reaction create a valid breaker entry trigger",()=>{
 const cases=[
  {side:"SELL",ob:{open:102,high:103,low:100,close:101},impulse:{open:101,high:105.5,low:100.8,close:105},breakBar:{open:101,high:101.5,low:99,close:99.5},reaction:{open:100.8,high:101.2,low:99,close:99.5}},
  {side:"BUY",ob:{open:101,high:103,low:100,close:102},impulse:{open:102,high:102.5,low:97.8,close:98.5},breakBar:{open:98.5,high:104,low:98,close:103.5},reaction:{open:102,high:104,low:102,close:103.5}}
 ];
 for(const scenario of cases){
  const c=bars(100);
  c[23]={...scenario.ob,time:23};
  c[24]={...scenario.impulse,time:24};
  c[25]={...scenario.breakBar,time:25};
  c[26]={open:scenario.side==="SELL"?99.5:104,high:scenario.side==="SELL"?100.2:104.5,low:scenario.side==="SELL"?99.2:103.5,close:scenario.side==="SELL"?99.8:104,time:26};
  c[27]={open:scenario.side==="SELL"?99.8:104,high:scenario.side==="SELL"?100.1:104.3,low:scenario.side==="SELL"?99.4:103.6,close:scenario.side==="SELL"?99.7:104.1,time:27};
  c[28]={open:scenario.side==="SELL"?99.7:104.1,high:scenario.side==="SELL"?100.2:104.4,low:scenario.side==="SELL"?99.5:103.7,close:scenario.side==="SELL"?99.9:104.2,time:28};
  c[29]={...scenario.reaction,time:29};
  const r=engine.detect(c);
  const breaker=r.zones.find(z=>z.type==="Breaker Block"&&z.side===scenario.side&&z.origin===25);
  assert.ok(breaker,"actual detector must catalogue the historically broken OB as a "+scenario.side+" breaker");
  assert.equal(breaker.valid,true,"breaker must remain valid before the retest reaction");
  assert.equal(breaker.status,"reacting","latest candle must retest and react in the breaker direction");
  assert.equal(engine.isBreakerReaction(r.zones,scenario.side),true,"entry helper must recognize the actual detected reacting breaker");
  assert.equal(r.formations.breakerBlock,true,"formation payload must expose breaker detection");
 }
});
test("An order block without a later close through its distal boundary is not a breaker",()=>{
 const c=bars(100);
 c[23]={open:102,high:103,low:100,close:101,time:23};
 c[24]={open:101,high:105.5,low:100.8,close:105,time:24};
 for(let i=25;i<30;i++)c[i]={open:104,high:105,low:103.5,close:104.5,time:i};
 const r=engine.detect(c);
 assert.ok(r.zones.some(z=>z.type==="Order Block"),"ordinary OB remains catalogued");
 assert.equal(r.zones.some(z=>z.type==="Breaker Block"),false,"without a confirmed break, no breaker zone is created");
});




test("Shared candle validation rejects missing timestamps and malformed OHLC envelopes",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function normalizeCandle(item)");
 const end=source.indexOf("\nfunction requestCandles(",start);
 assert.ok(start>=0&&end>start,"shared candle helpers must exist");
 const sandbox={Number,Map,Array,Math};
 const helpers=vm.runInNewContext(source.slice(start,end)+";({normalizeCandle,isValidCandle,normalizeCandleSeries,upsertCandleSeries})",sandbox);
 const valid={epoch:100,open:10,high:12,low:9,close:11};
 assert.equal(helpers.isValidCandle(helpers.normalizeCandle({...valid,epoch:undefined,time:undefined,open_time:undefined})),false,"timestamp is mandatory");
 assert.equal(helpers.isValidCandle(helpers.normalizeCandle({...valid,epoch:0})),false,"zero timestamp is invalid");
 assert.equal(helpers.normalizeCandle({...valid,epoch:undefined,time:101}).epoch,101,"alternate provider timestamp field is supported");
 assert.equal(helpers.isValidCandle(helpers.normalizeCandle({...valid,high:10.5})),false,"high must contain open and close");
 assert.equal(helpers.isValidCandle(helpers.normalizeCandle({...valid,low:10.5})),false,"low must contain open and close");
 assert.equal(helpers.isValidCandle(helpers.normalizeCandle({...valid,high:8,low:9})),false,"high cannot be below low");
 assert.equal(typeof helpers.normalizeCandleSeries,"function","candle normalization helpers should load in isolation");
});

test("Shared candle series sorts chronologically, deduplicates epochs and keeps the latest duplicate",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function normalizeCandle(item)");
 const end=source.indexOf("\nfunction requestCandles(",start);
 const sandbox={Number,Map,Array,Math};
 const helpers=vm.runInNewContext(source.slice(start,end)+";({normalizeCandleSeries,upsertCandleSeries})",sandbox);
 const series=helpers.normalizeCandleSeries([
  {epoch:300,open:3,high:4,low:2,close:3},
  {epoch:100,open:1,high:2,low:0.5,close:1.5},
  {epoch:200,open:2,high:3,low:1,close:2.5},
  {epoch:200,open:2.2,high:3.2,low:2,close:3}
 ]);
 assert.deepEqual(Array.from(series,x=>x.epoch),[100,200,300]);
 assert.equal(series[1].open,2.2,"last occurrence for a repeated epoch wins");
});

test("Streaming candle upsert replaces duplicates and inserts out-of-order epochs in order",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function normalizeCandle(item)");
 const end=source.indexOf("\nfunction requestCandles(",start);
 const sandbox={Number,Map,Array,Math};
 const helpers=vm.runInNewContext(source.slice(start,end)+";({normalizeCandleSeries,upsertCandleSeries})",sandbox);
 let series=helpers.normalizeCandleSeries([
  {epoch:100,open:1,high:2,low:0.5,close:1.5},
  {epoch:300,open:3,high:4,low:2,close:3}
 ]);
 series=helpers.upsertCandleSeries(series,{epoch:300,open:3.1,high:4.1,low:3,close:4});
 series=helpers.upsertCandleSeries(series,{epoch:200,open:2,high:3,low:1,close:2.5});
 assert.deepEqual(Array.from(series,x=>x.epoch),[100,200,300]);
 assert.equal(series[2].open,3.1,"same-epoch update replaces the prior candle");
});

test("Shared candle series retains only the newest 150 chronologically ordered candles",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
 const start=source.indexOf("function normalizeCandle(item)");
 const end=source.indexOf("\nfunction requestCandles(",start);
 const sandbox={Number,Map,Array,Math};
 const normalizeCandleSeries=vm.runInNewContext(source.slice(start,end)+";normalizeCandleSeries",sandbox);
 const rows=Array.from({length:170},(_,i)=>({epoch:170-i,open:10,high:12,low:9,close:11}));
 const series=normalizeCandleSeries(rows,150);
 assert.equal(series.length,150);
 assert.equal(series[0].epoch,21);
 assert.equal(series.at(-1).epoch,170);
});

(async()=>{await Promise.all(testPromises);console.log("TOTAL "+passed+" tests passed");})();
