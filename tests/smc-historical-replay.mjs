import fs from "node:fs";
import vm from "node:vm";
// Research replay v3: bounded detector windows and de-duplicated workflow execution.
const input=process.argv[2]; if(!input) throw new Error("Usage: node tests/smc-historical-replay.mjs <csv>");
const raw=fs.readFileSync(input,"utf8").trim().split(/\r?\n/); if(raw.length<1000) throw new Error("CSV too small");
function split(line){const a=[];let v="",q=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'&&line[i+1]==='"'&&q){v+='"';i++;}else if(c==='"')q=!q;else if(c===","&&!q){a.push(v);v="";}else v+=c;}a.push(v);return a;}
const h=split(raw[0]).map(x=>x.trim().toLowerCase().replace(/^\uFEFF/,""));
const ix=(names)=>names.map(n=>h.indexOf(n)).find(i=>i>=0);
const ti=ix(["time","timestamp","datetime","date","gmt time","date time"]),oi=ix(["open","<open>"]),hi=ix(["high","<high>"]),li=ix(["low","<low>"]),ci=ix(["close","<close>"]);
if([ti,oi,hi,li,ci].some(x=>x===undefined))throw new Error("Unsupported CSV header: "+h.join(","));
function epoch(v){const n=Number(v);if(Number.isFinite(n)&&n>0)return n>1e12?Math.floor(n/1000):Math.floor(n);const t=Date.parse(v);return Number.isFinite(t)?Math.floor(t/1000):NaN;}
const m1=[];for(let i=1;i<raw.length;i++){const a=split(raw[i]),time=epoch(a[ti]),b={time,open:Number(a[oi]),high:Number(a[hi]),low:Number(a[li]),close:Number(a[ci])};if(Number.isFinite(time)&&[b.open,b.high,b.low,b.close].every(Number.isFinite)&&b.high>=b.low)m1.push(b);}
m1.sort((a,b)=>a.time-b.time);if(m1.length<1000)throw new Error("Too few valid OHLC rows: "+m1.length);
function aggregate(bars,secs){const out=[];let cur=null,key=null;for(const b of bars){const k=Math.floor(b.time/secs)*secs;if(k!==key){if(cur)out.push(cur);key=k;cur={time:k,open:b.open,high:b.high,low:b.low,close:b.close};}else{cur.high=Math.max(cur.high,b.high);cur.low=Math.min(cur.low,b.low);cur.close=b.close;}}if(cur)out.push(cur);return out;}
const window={dispatchEvent(){}};class CustomEvent{constructor(type,options={}){this.type=type;this.detail=options.detail;}}vm.runInNewContext(fs.readFileSync("smc-intraday.js","utf8"),{window,CustomEvent,console,Date,Map,Set,Math,Number,Array,Object,String,JSON});
const engine=window.SMCIntradayEngine;if(!engine)throw new Error("SMC engine did not initialize.");
const seconds={"1m":60,"5m":300,"15m":900,"30m":1800,"1h":3600},series={"1m":m1};for(const [tf,s] of Object.entries(seconds))if(tf!=="1m")series[tf]=aggregate(m1,s);
const report={dataset:"XAUUSD BID M1 historical data",rows:m1.length,from:new Date(m1[0].time*1000).toISOString(),to:new Date(m1.at(-1).time*1000).toISOString(),modes:{}};
function scalp(candles,tf){const hs=[5,10,20],out={};for(const n of hs)out[n]={observations:0,positive:0,negative:0,flat:0,sum:0};engine.state.lastPublished.clear();const step=tf==="1m"?3:1;for(let i=80;i<candles.length-20;i+=step){const history=candles.slice(Math.max(0,i-119),i+1),key="XAUUSD|"+tf,before=engine.state.lastPublished.get(key),r=engine.evaluate("XAUUSD",tf,history,"scalping"),after=engine.state.lastPublished.get(key);if(!r||!r.tradeReady||before===after||!["BUY","SELL"].includes(r.side))continue;const entry=candles[i].close;for(const n of hs){const f=candles[i+n];if(!f)continue;const move=(f.close-entry)*(r.side==="BUY"?1:-1),o=out[n];o.observations++;if(move>0)o.positive++;else if(move<0)o.negative++;else o.flat++;o.sum+=move;}}for(const n of hs){const o=out[n];o.meanPriceMove=o.observations?Number((o.sum/o.observations).toFixed(5)):null;delete o.sum;}return {timeframe:tf,horizons:out,note:"Follow-through measured only on newly emitted setup fingerprints (M1 sampled every 3 candles; M5 every candle). Not trade win rate; no fixed SL/TP and basket close requires simultaneous quote profitability."};}

report.modes.scalping={frames:{"1m":scalp(series["1m"],"1m"),"5m":scalp(series["5m"],"5m")}};

// Research-only direction filter. Uses only completed H1 candles available
// at the signal close; it does not alter the production SMC engine.
function higherTimeframeBias(h1,signalCloseTime){
  let left=0,right=h1.length-1,index=-1;
  while(left<=right){
    const mid=(left+right)>>1;
    if(h1[mid].time+3600<=signalCloseTime){index=mid;left=mid+1;}
    else right=mid-1;
  }
  if(index<11)return "NEUTRAL";
  const prior=h1.slice(index-11,index-5),recent=h1.slice(index-5,index+1);
  const avg=(bars,key)=>bars.reduce((sum,b)=>sum+Number(b[key]),0)/bars.length;
  const priorHigh=avg(prior,"high"),recentHigh=avg(recent,"high");
  const priorLow=avg(prior,"low"),recentLow=avg(recent,"low");
  if(recentHigh>priorHigh&&recentLow>priorLow)return "BULLISH";
  if(recentHigh<priorHigh&&recentLow<priorLow)return "BEARISH";
  return "NEUTRAL";
}

// Exact SMC scalp basket rule, replayed on completed M1 close quotes.
// Defaults mirror index.html: multipleEntries checked and maxTrades=2.
// Entry price is the confirmed timeframe candle close, as recordCandidateSignal stores.
// Basket exits are evaluated once per completed M1 close (MT5-style approximation).
// Build the completed-candle signal stream once; all basket experiments reuse it.
function buildScalpSignalCache(m1,m5){
  engine.state.lastPublished.clear();
  const events=new Map(),invalidations=new Map(),lastConfirmedSide=new Map(),m5IndexByTime=new Map(m5.map((bar,index)=>[bar.time,index]));
  const add=(i,timeframe,label,history,bar)=>{
    if(history.length<80)return;
    const key="XAUUSD|"+timeframe,before=engine.state.lastPublished.get(key);
    const record=engine.evaluate("XAUUSD",timeframe,history,"scalping");
    const after=engine.state.lastPublished.get(key);
    // Opposite confirmed direction on the same entry timeframe invalidates
    // existing positions from that timeframe. This is an exceptional exit.
    if(record?.confirmed&&["BUY","SELL"].includes(record.side)){
      const priorSide=lastConfirmedSide.get(timeframe);
      if(priorSide&&priorSide!==record.side){
        if(!invalidations.has(i))invalidations.set(i,[]);
        invalidations.get(i).push({timeframe:label,side:record.side});
      }
      lastConfirmedSide.set(timeframe,record.side);
    }
    if(!record||!record.tradeReady||before===after||!["BUY","SELL"].includes(record.side))return;
    if(!events.has(i))events.set(i,[]);
    events.get(i).push({timeframe,label,record,bar});
  };
  for(let i=79;i<m1.length;i++){
    add(i,"1m","m1",m1.slice(Math.max(0,i-119),i+1),m1[i]);
    if((m1[i].time+60)%300===0){
      const m5OpenTime=Math.floor(m1[i].time/300)*300;
      const m5Index=m5IndexByTime.get(m5OpenTime);
      if(m5Index!==undefined)add(i,"5m","m5",m5.slice(Math.max(0,m5Index-119),m5Index+1),m5[m5Index]);
    }
    if(i>79&&i%50000===0)console.error("Scalp signal cache:",i,"/",m1.length);
  }
  console.error("Scalp signal cache complete:",events.size,"M1 close timestamps with qualified events");
  events.invalidations=invalidations;
  return events;
}

function scalpBasketReplay(m1,h1,signalCache,useDirectionFilter=false,options={}){
  const maxEntries=2,open=[],closed=[],seen=new Set();
  let blockedOpposing=0,blockedCapacity=0,blockedByH1Trend=0,blockedBySweep=0,blockedAddOnConfirmation=0,signals={m1:0,m5:0};
  let structurallyInvalidatedPositions=0,structuralExitGross=0;
  const structuralExits=[];
  let maxOpen=0;
  for(let i=79;i<m1.length;i++){
    const quote=m1[i].close,bar=m1[i];
    // Only the position's originating timeframe can invalidate it.
    for(const reversal of signalCache.invalidations?.get(i)||[]){
      const keep=[];
      for(const position of open){
        if(position.tf===reversal.timeframe&&position.side!==reversal.side){
          const pnl=position.side==="BUY"?quote-position.entry:position.entry-quote;
          structuralExits.push({opened:position.time,closed:bar.time,side:position.side,timeframe:position.tf,
            grossPriceUnits:Number(pnl.toFixed(5)),reason:"Opposite confirmed SMC direction on originating timeframe"});
          structurallyInvalidatedPositions++;
          structuralExitGross+=pnl;
        }else keep.push(position);
      }
      open.splice(0,open.length,...keep);
    }
    if(open.length&&open.every(p=>p.side==="BUY"?quote>p.entry:quote<p.entry)){
      const positions=open.splice(0);
      const gross=positions.reduce((sum,p)=>sum+(p.side==="BUY"?quote-p.entry:p.entry-quote),0);
      const minPerPosition=Math.min(...positions.map(p=>p.side==="BUY"?quote-p.entry:p.entry-quote));
      closed.push({opened:positions[0].time,closed:bar.time,side:positions[0].side,positions:positions.length,
        grossPriceUnits:Number(gross.toFixed(5)),holdMinutes:Number(((bar.time-positions[0].time)/60).toFixed(1)),
        breakEvenAdverseCostPerPosition:Number(minPerPosition.toFixed(5))});
    }
    for(const event of signalCache.get(i)||[]){
      const {timeframe,label,record}=event;
      const key=timeframe+"|"+String(event.bar.time);
      if(seen.has(key))continue;
      seen.add(key);signals[label]++;
      const signalCloseTime=Number(event.bar.time)+(timeframe==="1m"?60:300);
      const h1Bias=higherTimeframeBias(h1,signalCloseTime);
      const sweepQualified=(record.entryModels||[]).some(name=>name.includes("Sweep")||name.includes("Liquidity reclaim"));
      if(options.requireSweep&&!sweepQualified){blockedBySweep++;continue;}
      const h1Opposes=(h1Bias==="BULLISH"&&record.side==="SELL")||(h1Bias==="BEARISH"&&record.side==="BUY");
      if((useDirectionFilter&&h1Opposes)||(options.requireDirectionalH1&&(h1Bias==="NEUTRAL"||h1Opposes))){blockedByH1Trend++;continue;}
      if(open.length&&options.requireFreshSweepForAdd&&!sweepQualified){blockedAddOnConfirmation++;continue;}
      if(open.length&&open[0].side!==record.side){blockedOpposing++;continue;}
      if(open.length>=maxEntries){blockedCapacity++;continue;}
      open.push({time:event.bar.time,side:record.side,entry:record.tradePlan.entry,tf:label,h1Bias});
      maxOpen=Math.max(maxOpen,open.length);
    }
    if(i>79&&i%50000===0)console.error("Basket replay:",i,"/",m1.length);
  }
  const unresolvedPositions=open.length,lastQuote=m1.at(-1).close;
  const unresolvedMarkToMarket=open.reduce((sum,p)=>sum+(p.side==="BUY"?lastQuote-p.entry:p.entry-lastQuote),0);
  const unresolvedDetails=open.map(p=>({opened:p.time,side:p.side,timeframe:p.tf,entry:Number(p.entry.toFixed(5)),
    lastQuote:Number(lastQuote.toFixed(5)),grossUnrealized:Number((p.side==="BUY"?lastQuote-p.entry:p.entry-lastQuote).toFixed(5)),
    ageMinutes:Number(((m1.at(-1).time-p.time)/60).toFixed(1))}));
  const grossTotal=closed.reduce((sum,b)=>sum+b.grossPriceUnits,0);
  return {rule:"Normal close: close the entire selected-symbol SMC basket only when every open position is individually profitable at the same M1 close quote. Exception: a confirmed opposite direction on the originating timeframe closes that position.",
    assumptions:{entry:"confirmed M1/M5 signal candle close",quote:"completed M1 close only",multipleEntries:true,maxSimultaneousEntries:maxEntries,
      opposingSignals:"blocked while a basket is open",
      higherTimeframeDirectionFilter:useDirectionFilter?"completed H1 rolling six-vs-six average highs and lows; neutral H1 allows both directions":"disabled baseline",
      fixedSLTP:false,structuralInvalidationExit:"confirmed opposite SMC direction on originating timeframe",feesIncluded:false,spreadIncluded:false,slippageIncluded:false},
    signals,closedBaskets:closed.length,closedPositions:closed.reduce((n,b)=>n+b.positions,0)+structurallyInvalidatedPositions,
    structurallyInvalidatedPositions,structuralExitGrossPriceUnits:Number(structuralExitGross.toFixed(5)),structuralExits,
    grossRealizedAllExitsPriceUnits:Number((grossTotal+structuralExitGross).toFixed(5)),
    unresolvedPositions,unresolvedMarkToMarketPriceUnits:Number(unresolvedMarkToMarket.toFixed(5)),unresolvedDetails,
    blockedOpposingSignals:blockedOpposing,blockedByCapacity:blockedCapacity,blockedByH1Trend,blockedBySweep,blockedAddOnConfirmation,maxOpenPositions:maxOpen,
    grossBasketPriceUnits:Number(grossTotal.toFixed(5)),
    averagePositionsPerClosedBasket:closed.length?Number((closed.reduce((n,b)=>n+b.positions,0)/closed.length).toFixed(2)):0,
    averageHoldMinutes:closed.length?Number((closed.reduce((n,b)=>n+b.holdMinutes,0)/closed.length).toFixed(2)):null,
    minimumBreakEvenAdverseCostPerPosition:closed.length?Number(Math.min(...closed.map(b=>b.breakEvenAdverseCostPerPosition)).toFixed(5)):null,
    sampleClosedBaskets:closed.slice(0,10),
    caveat:"Research approximation, not a tick-accurate broker replay. Structural exits require an opposite confirmed signal on the originating timeframe. BID-only data cannot establish ASK-side spread, commissions or slippage. Gross price-unit totals are not account-currency profit or a verified win rate."};
}

const scalpSignalCache=buildScalpSignalCache(series["1m"],series["5m"]);
report.modes.scalping.basketReplay=scalpBasketReplay(series["1m"],series["1h"],scalpSignalCache);
report.modes.scalping.directionFilterExperiment={definition:"Block SELL only when completed H1 structure proxy is bullish; block BUY only when completed H1 structure proxy is bearish; neutral H1 allows both. H1 bias compares mean highs and mean lows of the latest six completed candles against the preceding six completed candles.",basketReplay:scalpBasketReplay(series["1m"],series["1h"],scalpSignalCache,true)};
report.modes.scalping.entryFilterExperiments={
  strictSweep:{definition:"Allow an entry only when at least one qualified SMC entry model explicitly includes a liquidity sweep; applies to first entries and add-ons.",basketReplay:scalpBasketReplay(series["1m"],series["1h"],scalpSignalCache,false,{requireSweep:true})},
  directionalH1Only:{definition:"Require completed H1 bias to be bullish for BUY or bearish for SELL; neutral H1 blocks both directions.",basketReplay:scalpBasketReplay(series["1m"],series["1h"],scalpSignalCache,false,{requireDirectionalH1:true})},
  sweepPlusDirectionalH1:{definition:"Require both a sweep-qualified entry model and aligned non-neutral completed H1 bias.",basketReplay:scalpBasketReplay(series["1m"],series["1h"],scalpSignalCache,false,{requireSweep:true,requireDirectionalH1:true})},
  freshSweepForAddOn:{definition:"Keep baseline first entries; when a basket is already open, require a new sweep-qualified model before adding the second same-direction position.",basketReplay:scalpBasketReplay(series["1m"],series["1h"],scalpSignalCache,false,{requireFreshSweepForAdd:true})}
};
function intradayReplay(candles){
  const warmup=80,horizon=30,trades=[];let wins=0,losses=0,ambiguous=0;
  for(let i=warmup;i<candles.length-horizon;i++){
    const history=candles.slice(Math.max(0,i-119),i+1),record=engine.detect(history);
    if(!record.ready||!record.confirmed)continue;
    const plan=engine.makeEntryPlan(record,history,2);if(!plan||plan.blocked)continue;
    const entry=Number(plan.entry),sl=Number(plan.sl),tp=Number(plan.tp);let outcome="OPEN",exitPrice=null,bars=0;
    for(let j=i+1;j<=Math.min(candles.length-1,i+horizon);j++){
      const b=candles[j],hitSL=record.side==="BUY"?Number(b.low)<=sl:Number(b.high)>=sl,hitTP=record.side==="BUY"?Number(b.high)>=tp:Number(b.low)<=tp;bars++;
      if(hitSL&&hitTP){outcome="AMBIGUOUS_SL_FIRST";exitPrice=sl;ambiguous++;break;}
      if(hitSL){outcome="SL";exitPrice=sl;break;}
      if(hitTP){outcome="TP";exitPrice=tp;break;}
    }
    const r=exitPrice===null?null:(record.side==="BUY"?(exitPrice-entry)/Math.abs(entry-sl):(entry-exitPrice)/Math.abs(entry-sl));
    if(outcome==="TP")wins++;else if(outcome==="SL"||outcome==="AMBIGUOUS_SL_FIRST")losses++;
    trades.push({index:i,side:record.side,outcome,r});
    i+=Math.max(0,bars-1);
  }
  const resolved=wins+losses,rs=trades.filter(t=>t.r!==null).map(t=>t.r);
  return {total:trades.length,wins,losses,ambiguous,open:trades.filter(t=>t.outcome==="OPEN").length,winRateResolvedPct:resolved?Number((100*wins/resolved).toFixed(2)):0,avgR:rs.length?Number((rs.reduce((a,b)=>a+b,0)/rs.length).toFixed(4)):0,note:"Rolling 120-bar detector history; 30-bar outcome horizon; minimum 2R structural target; same-bar SL/TP counted stop-first. No spread/slippage/commission."};
}
report.modes.intraday={frames:{}};
for(const tf of ["1m","5m","15m","30m","1h"]){report.modes.intraday.frames[tf]={timeframe:tf,...intradayReplay(series[tf])};}
report.caveats=["Third-party BID feed, not the user's broker feed.","No spread, commission or slippage included.","Intraday replay uses the engine's candle approximation and treats same-bar SL/TP as stop-first ambiguity.","Scalping output is follow-through, not win rate or a full basket-exit simulation.","Only completed candles are passed to the detector; no orders are executed."];
console.log(JSON.stringify(report,null,2));
