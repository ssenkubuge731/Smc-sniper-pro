import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { evaluateCRTTbsModel1 } = require("../crt-tbs-model1.js");
const ARCHIVE_URL = "https://raw.githubusercontent.com/sepaulresearch/market-datasets/main/data/xauusd/xauusd_raw_spread_multitf.zip";
const FROM = Date.parse(process.env.CRT_BACKTEST_FROM || "2025-01-01T00:00:00Z");
const TO = Date.parse(process.env.CRT_BACKTEST_TO || "2026-01-01T00:00:00Z");
assert.ok(Number.isFinite(FROM) && Number.isFinite(TO) && TO > FROM);

function parseCsv(csv) {
  const lines=csv.trim().split(/\r?\n/), h=lines.shift().split(",").map(x=>x.trim().toLowerCase());
  const ix=Object.fromEntries(h.map((x,i)=>[x,i]));
  for(const k of ["time","open","high","low","close"]) assert.ok(ix[k]!==undefined,"CSV missing "+k);
  const out=lines.map((line,i)=>{
    const c=line.split(","), raw=c[ix.time].trim();
    const timestamp=Date.parse(raw.includes("T")?raw:raw.replace(" ","T")+"Z");
    const open=Number(c[ix.open]),high=Number(c[ix.high]),low=Number(c[ix.low]),close=Number(c[ix.close]);
    assert.ok(Number.isFinite(timestamp)&&[open,high,low,close].every(Number.isFinite),"Bad candle "+(i+2));
    assert.ok(high>=Math.max(open,close,low)&&low<=Math.min(open,close,high),"Bad OHLC "+(i+2));
    return {timestamp,open,high,low,close,completed:true};
  }).filter(c=>c.timestamp>=FROM-30*86400000&&c.timestamp<TO+5*86400000).sort((a,b)=>a.timestamp-b.timestamp);
  for(let i=1;i<out.length;i++) assert.ok(out[i].timestamp>out[i-1].timestamp,"Duplicate timestamps");
  return out;
}
function aggregate(bars, hours) {
  const ms=hours*3600000, groups=new Map();
  for(const b of bars){const t=Math.floor(b.timestamp/ms)*ms;if(!groups.has(t))groups.set(t,[]);groups.get(t).push(b);}
  const out=[];
  for(const [timestamp,a] of groups){
    if(hours===24 ? a.length<20 : a.length!==hours) continue;
    if(hours!==24&&!a.every((b,i)=>b.timestamp===timestamp+i*3600000)) continue;
    out.push({timestamp,open:a[0].open,high:Math.max(...a.map(x=>x.high)),low:Math.min(...a.map(x=>x.low)),close:a.at(-1).close,completed:true});
  }
  return out;
}
const TF={M1:60000,M5:300000,M15:900000,H1:3600000,H4:14400000,D1:86400000};
function closeTime(c,tf){return c.timestamp+TF[tf];}
function dominant(c){const body=Math.abs(c.close-c.open);return body>c.high-Math.max(c.open,c.close)&&body>Math.min(c.open,c.close)-c.low;}
function summarize(trades){
  const resolved=trades.filter(t=>t.resultR!==null);
  const wins=resolved.filter(t=>t.resultR>0).length, losses=resolved.filter(t=>t.resultR<=0).length;
  const rs=resolved.map(t=>t.resultR), net=rs.reduce((a,b)=>a+b,0);
  let peak=0,curve=0,dd=0;for(const r of rs){curve+=r;peak=Math.max(peak,curve);dd=Math.max(dd,peak-curve);}
  const grossWin=rs.filter(x=>x>0).reduce((a,b)=>a+b,0),grossLoss=Math.abs(rs.filter(x=>x<0).reduce((a,b)=>a+b,0));
  const openTrades=trades.filter(t=>t.resultR===null);
  const openPartialR=openTrades.reduce((a,t)=>a+(t.partialRealizedR||0),0);
  const sortedRisk=trades.map(t=>t.riskPriceUnits).filter(Number.isFinite).sort((a,b)=>a-b);
  const sortedRR=trades.map(t=>t.rr).filter(Number.isFinite).sort((a,b)=>a-b);
  const median=a=>a.length?(a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2):null;
  const riskAudit={minPriceUnits:sortedRisk.length?Number(sortedRisk[0].toFixed(5)):null,
    medianPriceUnits:median(sortedRisk)===null?null:Number(median(sortedRisk).toFixed(5)),
    maxPriceUnits:sortedRisk.length?Number(sortedRisk.at(-1).toFixed(5)):null,
    medianRR:median(sortedRR)===null?null:Number(median(sortedRR).toFixed(3)),
    maxRR:sortedRR.length?Number(sortedRR.at(-1).toFixed(3)):null,
    above10R:sortedRR.filter(x=>x>10).length};
  return {signals:trades.length,resolved:wins+losses,open:openTrades.length,wins,losses,riskAudit,
    winRatePct:resolved.length?Number((wins/resolved.length*100).toFixed(2)):null,
    expectancyR:resolved.length?Number((net/resolved.length).toFixed(4)):null,
    profitFactor:grossLoss?Number((grossWin/grossLoss).toFixed(4)):grossWin?null:0,
    netR:Number(net.toFixed(3)),openTradePartialRealizedR:Number(openPartialR.toFixed(3)),
    totalBookedRIncludingOpenPartials:Number((net+openPartialR).toFixed(3)),
    maxDrawdownR:Number(dd.toFixed(3))};
}
function runPair({mode,htf,ltf,htfBars,ltfBars}){
  const trades=[],waits={};let refs=0,htfSweeps=0,tbsCount=0,modelCount=0,triggerCount=0;
  const used=new Set(), start=htfBars.findIndex(c=>c.timestamp>=FROM);
  const end=htfBars.findIndex(c=>c.timestamp>=TO);
  const last=end<0?htfBars.length:end;
  for(let i=Math.max(0,start);i<Math.min(last,htfBars.length-1);i++){
    const ref=htfBars[i];refs++;
    // Strict CRT sequence: Candle 2 is the immediately following completed HTF candle.
    // Do not search later bars for a substitute sweep.
    const sweep=htfBars[i+1];
    if(!sweep)continue;
    const buy=sweep.low<ref.low&&sweep.close>ref.low&&sweep.close<ref.high;
    const sell=sweep.high>ref.high&&sweep.close<ref.high&&sweep.close>ref.low;
    // A single Candle 2 cannot qualify as both directions.
    if(buy===sell) { waits[buy?"BOTH_SIDES_SWEPT":"CANDLE2_NOT_VALID_SWEEP"]=(waits[buy?"BOTH_SIDES_SWEPT":"CANDLE2_NOT_VALID_SWEEP"]||0)+1; continue; }
    const side=buy?"BUY":"SELL";htfSweeps++;
    const after=ltfBars.filter(c=>c.timestamp>=closeTime(sweep,htf)&&c.timestamp<closeTime(sweep,htf)+ (mode==="SCALPING"?2:6)*3600000);
    const tbs=after.find(c=>side==="BUY"?c.low<ref.low&&c.close>ref.low&&c.close<ref.high:c.high>ref.high&&c.close<ref.high&&c.close>ref.low);
    if(!tbs){waits.TBS_NOT_FOUND=(waits.TBS_NOT_FOUND||0)+1;continue;}tbsCount++;
    const model=after.find(c=>c.timestamp>tbs.timestamp&&dominant(c)&&(side==="BUY"?c.close>c.open:c.close<c.open));
    if(!model){waits.MODEL1_NOT_FOUND=(waits.MODEL1_NOT_FOUND||0)+1;continue;}modelCount++;
    const trigger=after.find(c=>c.timestamp>model.timestamp&&(side==="BUY"?c.close>model.high:c.close<model.low));
    if(!trigger){waits.MODEL1_BREAK_CLOSE_NOT_FOUND=(waits.MODEL1_BREAK_CLOSE_NOT_FOUND||0)+1;continue;}triggerCount++;
    const key=String(sweep.timestamp)+"|"+side;if(used.has(key))continue;used.add(key);
    const result=evaluateCRTTbsModel1({reference:ref,sweep,tbs,model1:model,triggerCandle:trigger,
      direction:side,higherTimeframeDirection:side,referenceCandleSelected:true,
      pullbackConfirmed:true,pointOfInterestConfirmed:true,mssConfirmed:true,keyLevelType:"FVG",
      mode,htfTimeframe:htf,ltfTimeframe:ltf,ltfCandles:after,
      options:{minimumRR:2.0}});
    if(!["BUY","SELL"].includes(result.signal)){waits[result.reason]=(waits[result.reason]||0)+1;continue;}
    const entry=result.entry,stop=result.stopLoss,tp1=result.targets.tp1,tp2=result.targets.tp2,target=tp2,risk=Math.abs(entry-stop);
    let outcome="OPEN",resultR=null,exit=null,exitTime=null,tp1Hit=false;
    const tp1R=0.5*Math.abs(tp1-entry)/risk, tp2R=0.5*Math.abs(tp2-entry)/risk;
    const future=ltfBars.filter(c=>c.timestamp>=closeTime(trigger,ltf)&&c.timestamp<closeTime(trigger,ltf)+(mode==="SCALPING"?24:120)*3600000);
    for(const c of future){
      const initialStopHit=side==="BUY"?c.low<=stop:c.high>=stop;
      const tp1Touched=side==="BUY"?c.high>=tp1:c.low<=tp1;
      const breakevenHit=side==="BUY"?c.low<=entry:c.high>=entry;
      const tp2Touched=side==="BUY"?c.high>=tp2:c.low<=tp2;
      if(!tp1Hit){
        // Conservative intrabar ordering: if the original stop and TP1 are both
        // inside one candle, count the original stop first.
        if(initialStopHit){outcome="LOSS";resultR=-1;exit=stop;exitTime=c.timestamp;break;}
        if(tp1Touched){
          tp1Hit=true;
          // If price also crosses entry in this same candle, runner is treated
          // as breakeven-stopped; do not assume TP2 was reached first.
          if(breakevenHit){outcome="TP1_BE";resultR=tp1R;exit=entry;exitTime=c.timestamp;break;}
        }
      } else {
        // After TP1, 50% is banked and the remaining stop is at breakeven.
        // When BE and TP2 occur in the same candle, conservatively count BE first.
        if(breakevenHit){outcome="TP1_BE";resultR=tp1R;exit=entry;exitTime=c.timestamp;break;}
        if(tp2Touched){outcome="TP1_TP2";resultR=tp1R+tp2R;exit=tp2;exitTime=c.timestamp;break;}
      }
    }
    // An open runner is NOT a completed trade. Record the TP1 partial separately,
    // leave resultR null, and exclude it from resolved-trade win-rate/expectancy.
    const partialRealizedR=tp1Hit?Number(tp1R.toFixed(3)):0;
    if(outcome==="OPEN"&&tp1Hit){outcome="TP1_RUNNER_OPEN";resultR=null;}
    if(!used.has(key))continue;
    trades.push({side,referenceTimestamp:ref.timestamp,sweepTimestamp:sweep.timestamp,tbsTimestamp:tbs.timestamp,
      model1Timestamp:model.timestamp,triggerTimestamp:trigger.timestamp,entry,stopLoss:stop,target,
      riskPriceUnits:Number(risk.toFixed(4)),rr:Number((Math.abs(target-entry)/risk).toFixed(3)),
      outcome,resultR:resultR===null?null:Number(resultR.toFixed(3)),partialRealizedR,exit,exitTime});
  }
  return {mode,timeframePair:htf+"->"+ltf,referencesChecked:refs,htfSweeps,tbsConfirmed:tbsCount,
    model1Confirmed:modelCount,breakCloseConfirmed:triggerCount,summary:summarize(trades),waitReasons:waits,
    sampleTrades:trades.slice(0,10),trades};
}
const temp=await mkdtemp(join(tmpdir(),"crt-tbs-model1-"));
try{
  const archive=join(temp,"xauusd.zip");
  console.log("Downloading XAUUSD historical raw-spread archive.");
  const response=await fetch(ARCHIVE_URL);assert.ok(response.ok,"Archive HTTP "+response.status);
  const bytes=Buffer.from(await response.arrayBuffer());assert.ok(bytes.length>1000000,"Archive unexpectedly small");
  await writeFile(archive,bytes);
  const entries=execFileSync("unzip",["-Z1",archive],{encoding:"utf8"}).trim().split(/\r?\n/);
  function load(tf){const name=entries.find(x=>x.toLowerCase().endsWith("xauusd_"+tf+".csv"));assert.ok(name,"Missing "+tf);
    return parseCsv(execFileSync("unzip",["-p",archive,name],{encoding:"utf8",maxBuffer:256*1024*1024}));}
  const m1=load("m1"),m5=load("m5"),m15=load("m15"),h1=load("h1"),h4=aggregate(h1,4),d1=aggregate(h1,24);
  for(const [name,bars] of [["M1",m1],["M5",m5],["M15",m15],["H1",h1],["H4",h4],["D1",d1]])
    console.log(JSON.stringify({dataset:name,candles:bars.length,from:bars[0]?new Date(bars[0].timestamp).toISOString():null,to:bars.at(-1)?new Date(bars.at(-1).timestamp).toISOString():null}));
  const pairs=[
    {mode:"INTRADAY",htf:"D1",ltf:"H1",htfBars:d1,ltfBars:h1},
    {mode:"INTRADAY",htf:"D1",ltf:"H4",htfBars:d1,ltfBars:h4},
    {mode:"INTRADAY",htf:"H4",ltf:"M15",htfBars:h4,ltfBars:m15},
    {mode:"INTRADAY",htf:"H4",ltf:"H1",htfBars:h4,ltfBars:h1},
    // Match the current CRT engine validator: H1→M5 is SCALPING; M15→M1 is SCALPING.
    {mode:"SCALPING",htf:"H1",ltf:"M5",htfBars:h1,ltfBars:m5},
    {mode:"SCALPING",htf:"M15",ltf:"M1",htfBars:m15,ltfBars:m1}
  ];
  const results=pairs.map(runPair);
  const report={report:"CRT PDF TBS Model #1 XAUUSD historical replay",period:{from:new Date(FROM).toISOString(),to:new Date(TO).toISOString()},
    dataset:"sepaulresearch XAUUSD raw-spread multi-timeframe archive",source:ARCHIVE_URL,
    caveats:["External OTC history, not user's broker feed.","Historical spread is not applied to fills; no commission, slippage, swap or latency. The archive filename mentions raw spread, but this replay does not parse or apply it.",
      "POI, pullback and MSS are still passed as assumed true to isolate the entry sequence; this is not a complete end-to-end strategy test.","A same-candle stop and target is conservatively a stop-first loss.","Open runners remain unresolved; TP1 partials on those trades are reported separately and excluded from resolved-trade win rate and expectancy.","HTF Candle 2 is now strictly the immediately following completed HTF candle; later candles cannot substitute as Candle 2.","No historical POI or MSS detector is currently wired into this replay.","No live trading or broker execution."],
    assumptions:{tbs:"First lower-timeframe candle after HTF sweep close that trades through CRT boundary and closes back inside.",model1:"First later directional candle whose body exceeds each wick.",entry:"First later completed candle close beyond Model #1 high/low.",stop:"TBS extreme.",tp1:"Close 50% at CRT equilibrium.",tp2:"Close remaining 50% at opposite CRT boundary after moving runner stop to breakeven.",outcomeModel:"TP1 partial then breakeven runner; conservative stop-first for same-candle ambiguity.",minimumRR:"2.0R minimum to TP2.",maxHold:"24h for SCALPING, 5 days for INTRADAY."},
    results:results.map(({trades,...r})=>r)};
  await writeFile(join(process.cwd(),"crt-tbs-model1-report.json"),JSON.stringify(report,null,2)+String.fromCharCode(10));
  console.log("CRT_TBS_MODEL1_REPORT "+JSON.stringify(report));
}finally{await rm(temp,{recursive:true,force:true});}
