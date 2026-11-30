import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { detectCRTSequence, detectCRTLtfEvidence } = require("../crt-market-adapter.js");
const { classifySweep } = require("../crt-engine.js");
const ARCHIVE_URL = "https://raw.githubusercontent.com/sepaulresearch/market-datasets/main/data/xauusd/xauusd_raw_spread_multitf.zip";
const FROM = Date.UTC(2025, 0, 1), TO = Date.UTC(2026, 0, 1), WINDOW = 16;

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  const header = lines.shift().split(",");
  const ix = Object.fromEntries(header.map((x,i)=>[x.trim(),i]));
  for (const key of ["time","open","high","low","close"]) assert.ok(ix[key] !== undefined, "CSV missing " + key);
  const candles = lines.map((line,i) => {
    const cells = line.split(",");
    const timestamp = Date.parse(cells[ix.time].trim().replace(" ", "T") + "Z");
    const open=Number(cells[ix.open]), high=Number(cells[ix.high]), low=Number(cells[ix.low]), close=Number(cells[ix.close]);
    assert.ok(Number.isFinite(timestamp) && [open,high,low,close].every(Number.isFinite), "Invalid CSV candle row " + (i+2));
    assert.ok(high >= Math.max(open,close,low) && low <= Math.min(open,close,high), "Invalid OHLC row " + (i+2));
    return {timestamp,open,high,low,close,completed:true};
  }).filter(c=>c.timestamp>=FROM&&c.timestamp<TO).sort((a,b)=>a.timestamp-b.timestamp);
  for(let i=1;i<candles.length;i++) assert.ok(candles[i].timestamp>candles[i-1].timestamp,"Duplicate timestamps");
  assert.ok(candles.length>100,"Insufficient 2025 candles");
  return candles;
}
function scan(candles,model,mode,htf,ltf,ltfBars) {
  const counts={referencesChecked:0,detectedSequences:0,ltfEvidenceReady:0,ltfReasons:{},reasons:{}};
  for(let i=0;i<candles.length-WINDOW;i++){
    const window=candles.slice(i,i+WINDOW);
    const result=detectCRTSequence({model,mode,htfTimeframe:htf,ltfTimeframe:ltf,reference:window[0],htfCandles:window});
    counts.referencesChecked++;
    if(result.valid) { counts.detectedSequences++;
      const anchor = model==="CLASSIC_3_CANDLE" ? result.input.distributionCandle.timestamp : model==="MULTIPLE_CANDLE" ? result.input.distributionCandles.at(-1).timestamp : result.input.sweep.timestamp;
      const side=classifySweep(result.input.reference,result.input.sweep).direction;
      const anchorMs=typeof anchor==="number"?(Math.abs(anchor)<1e12?anchor*1000:anchor):anchor instanceof Date?anchor.getTime():Date.parse(anchor);
      if(!Number.isFinite(anchorMs)) throw new Error("Invalid anchor timestamp: "+String(anchor));
      const horizon=mode==="SCALPING"?2*3600000:6*3600000;
      // Compare normalized milliseconds throughout; source bars are UTC epoch-ms.
      const selected=ltfBars.filter(b=>{
        const barMs=typeof b.timestamp==="number"?(Math.abs(b.timestamp)<1e12?b.timestamp*1000:b.timestamp):Date.parse(b.timestamp);
        return Number.isFinite(barMs)&&barMs>anchorMs&&barMs<=anchorMs+horizon;
      });
      const ev=detectCRTLtfEvidence({candles:selected,side,anchorTimestamp:anchor,options:{pivotLeft:2,pivotRight:2,minimumDisplacementBodyRatio:0.60}});
      if(ev.valid) counts.ltfEvidenceReady++;
      const er=ev.reason||"READY"; counts.ltfReasons[er]=(counts.ltfReasons[er]||0)+1;
    }
    const reason=result.reason||"UNSPECIFIED";
    counts.reasons[reason]=(counts.reasons[reason]||0)+1;
  }
  return counts;
}
const temp=await mkdtemp(join(tmpdir(),"xauusd-crt-"));
try {
  const archive=join(temp,"xauusd.zip");
  console.log("Downloading XAUUSD multi-timeframe historical archive.");
  const response=await fetch(ARCHIVE_URL);
  assert.ok(response.ok,"Archive HTTP "+response.status);
  const bytes=Buffer.from(await response.arrayBuffer());
  assert.ok(bytes.length>1000000,"Archive unexpectedly small");
  await writeFile(archive,bytes);
  const entries=execFileSync("unzip",["-Z1",archive],{encoding:"utf8"}).trim().split(/\r?\n/);
  console.log("Archive size "+bytes.length+" bytes; CSV entries: "+entries.filter(x=>x.endsWith(".csv")).join(", "));
  function load(tf) {
    const entry=entries.find(x=>x.toLowerCase().endsWith("xauusd_"+tf+".csv"));
    assert.ok(entry,"Archive missing XAUUSD "+tf+" CSV");
    const csv=execFileSync("unzip",["-p",archive,entry],{encoding:"utf8",maxBuffer:256*1024*1024});
    return parseCsv(csv);
  }
  const m1=load("m1"),m15=load("m15"),h1=load("h1");
  const groups=new Map();
  for(const c of h1){const t=Math.floor(c.timestamp/14400000)*14400000;if(!groups.has(t))groups.set(t,[]);groups.get(t).push(c);}
  const h4=[];
  for(const [timestamp,bars] of groups){
    if(bars.length!==4)continue;
    if(![0,1,2,3].every(i=>bars[i].timestamp===timestamp+i*3600000))continue;
    h4.push({timestamp,open:bars[0].open,high:Math.max(...bars.map(x=>x.high)),low:Math.min(...bars.map(x=>x.low)),close:bars[3].close,completed:true});
  }
  assert.ok(h4.length>500,"Not enough complete H4 bars");
  for(const [tf,bars] of [["M1",m1],["M15",m15],["H1",h1],["H4 derived from H1",h4]])
    console.log(tf+": "+bars.length+" candles; "+new Date(bars[0].timestamp).toISOString()+" to "+new Date(bars.at(-1).timestamp).toISOString());
  const cases=[];
  for(const model of ["CLASSIC_3_CANDLE","TWO_CANDLE","INSIDE_BAR","MULTIPLE_INSIDE_CANDLES","MULTIPLE_CANDLE"]){
    cases.push({model,mode:"INTRADAY",htf:"H4",ltf:"M15",bars:h4});
    cases.push({model,mode:"SCALPING",htf:"M15",ltf:"M1",bars:m15});
  }
  for(const c of cases) console.log(JSON.stringify({instrument:"XAUUSD",model:c.model,mode:c.mode,htf:c.htf,ltf:c.ltf,...scan(c.bars,c.model,c.mode,c.htf,c.ltf,c.mode==="SCALPING"?m1:m15)}));
  console.log("SCOPE LIMIT: HTF structures plus exploratory LTF evidence detection only. LTF evidence-ready counts mean the detector found MSS, qualifying displacement, and an FVG/OB retest in sequence; they are not trade entries or executed signals. No entry execution, SL/TP outcome, spread/slippage-adjusted P&L, or profitability is tested. LTF exploratory parameters: pivot left/right 2/2 and displacement body/range 0.60; these are not permanent CRT strategy rules.");
} finally { await rm(temp,{recursive:true,force:true}); }
