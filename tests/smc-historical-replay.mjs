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
const window={dispatchEvent(){}};vm.runInNewContext(fs.readFileSync("smc-intraday.js","utf8"),{window,console,Date,Map,Set,Math,Number,Array,Object,String,JSON});
const engine=window.SMCIntradayEngine;if(!engine)throw new Error("SMC engine did not initialize.");
const seconds={"1m":60,"5m":300,"15m":900,"30m":1800,"1h":3600},series={"1m":m1};for(const [tf,s] of Object.entries(seconds))if(tf!=="1m")series[tf]=aggregate(m1,s);
const report={dataset:"XAUUSD BID M1 historical data",rows:m1.length,from:new Date(m1[0].time*1000).toISOString(),to:new Date(m1.at(-1).time*1000).toISOString(),modes:{}};
function scalp(candles,tf){const hs=[5,10,20],out={};for(const n of hs)out[n]={observations:0,positive:0,negative:0,flat:0,sum:0};const step=tf==="1m"?3:1;for(let i=80;i<candles.length-20;i+=step){const history=candles.slice(Math.max(0,i-119),i+1);const r=engine.detect(history);if(!r.ready||!r.confirmed||!["BUY","SELL"].includes(r.side))continue;const entry=candles[i].close;for(const n of hs){const f=candles[i+n];if(!f)continue;const move=(f.close-entry)*(r.side==="BUY"?1:-1),o=out[n];o.observations++;if(move>0)o.positive++;else if(move<0)o.negative++;else o.flat++;o.sum+=move;}}for(const n of hs){const o=out[n];o.meanPriceMove=o.observations?Number((o.sum/o.observations).toFixed(5)):null;delete o.sum;}return {timeframe:tf,horizons:out,note:"Directional follow-through diagnostic only, not trade win rate: scalping has no fixed SL/TP and the basket-close rule requires simultaneous open-position quotes."};}
report.modes.scalping={frames:{"1m":scalp(series["1m"],"1m"),"5m":scalp(series["5m"],"5m")}};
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
