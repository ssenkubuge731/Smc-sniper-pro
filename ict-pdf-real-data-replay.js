"use strict";
/**
 * Real-data runner for the PDF-aligned ICT replay.
 * Reads raw timestamped XAUUSD BID M1 CSV and explicit research config JSON.
 * Resampling uses only complete, contiguous UTC bars; raw flat candles remain.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
const fs=require("node:fs");
const {importHistoricalCSV}=require("./ict-csv-loader");
const {buildICTHTFContextSnapshots}=require("./ict-htf-context-builder");
const {runICTPdfHistoricalReplay}=require("./ict-pdf-historical-replay");
const {gapSummary}=require("./ict-data-quality");

const TIMEFRAME_MINUTES=Object.freeze({M1:1,M5:5,M15:15,M30:30,H1:60,M15_CTX:15,H1_CTX:60,H4:240,D1:1440});
const REPLAY_PLAN=Object.freeze([
  {entry:"M1",context:"M15"},
  {entry:"M5",context:"H1"},
  {entry:"M15",context:"H4"},
  {entry:"M30",context:"H4"},
  {entry:"H1",context:"D1"}
]);

function aggregateM1Candles(rawCandles,minutes){
  if(!Array.isArray(rawCandles)||!Number.isInteger(minutes)||minutes<1)throw new Error("INVALID_RESAMPLE_INPUT");
  const width=minutes*60000, buckets=new Map();
  for(const candle of rawCandles){
    const bucketStart=Math.floor(candle.timestamp/width)*width;
    if(!buckets.has(bucketStart))buckets.set(bucketStart,[]);
    buckets.get(bucketStart).push(candle);
  }
  const output=[];
  for(const [start,rows] of [...buckets.entries()].sort((a,b)=>a[0]-b[0])){
    if(rows.length!==minutes)continue;
    let contiguous=true;
    for(let i=0;i<rows.length;i++){
      if(rows[i].timestamp!==start+i*60000){contiguous=false;break;}
    }
    if(!contiguous)continue;
    const closeTimestamp=start+width;
    output.push({
      timestamp:closeTimestamp,closeTimestamp,
      open:rows[0].open,high:Math.max(...rows.map(x=>x.high)),
      low:Math.min(...rows.map(x=>x.low)),close:rows[rows.length-1].close
    });
  }
  return output;
}

function auditICTRawData(csvText){
  const imported=importHistoricalCSV(csvText,{instrument:"XAUUSD",timeframe:"M1"});
  if(!imported.ok)return {ok:false,reason:imported.reason,errors:imported.errors||[]};
  const raw=imported.candles;
  const timeframes=["M1","M5","M15","M30","H1","H4","D1"];
  return {ok:true,source:"PUBLIC_MIRRORED_XAUUSD_BID_M1_CSV",
    limitations:["BID-only data; ask and spread are not present in the file.",
      "Public mirror provenance is not independently authenticated."],
    raw:{candles:raw.length,startTimestamp:raw[0].timestamp,endTimestamp:raw[raw.length-1].timestamp,
      flatCandles:raw.filter(c=>c.open===c.high&&c.high===c.low&&c.low===c.close).length,
      gaps:gapSummary(raw),flatCandlesRetained:true},
    resampled:timeframes.map(timeframe=>({timeframe,minutes:TIMEFRAME_MINUTES[timeframe],
      completeCandles:aggregateM1Candles(raw,TIMEFRAME_MINUTES[timeframe]).length}))};
}

function resolveEvaluationInterval(config,timeframe){
  const override=config?.evaluationIntervalByTimeframe?.[timeframe];
  return override===undefined ? config?.evaluationInterval : override;
}

function validateResearchConfig(config){
  if(!config||config.approvalStatus!=="PROVISIONAL_RESEARCH_ONLY")return "CONFIG_MUST_BE_MARKED_PROVISIONAL_RESEARCH_ONLY";
  if(config.mode!=="intraday")return "INTRADAY_MODE_REQUIRED";
  if(!config.model||!config.htfContext||!config.costs)return "MODEL_CONTEXT_AND_COSTS_REQUIRED";
  const required=["swingLookback","liquidityTolerance","displacementBodyRatio","minimumDisplacementRange",
    "fvgInvalidationRule","setupInvalidationRule","maximumSetupAgeBars","sessionTimezone",
    "killZoneWindows","minimumRiskReward","orderBlockBounds","stopBuffer"];
  if(required.some(k=>config.model[k]===undefined||config.model[k]===null))return "MODEL_CONFIGURATION_INCOMPLETE";
  if(!Number.isInteger(config.evaluationInterval)||config.evaluationInterval<1)return "EVALUATION_INTERVAL_REQUIRED";
  if(config.evaluationIntervalByTimeframe!==undefined){
    const overrides=config.evaluationIntervalByTimeframe;
    if(!overrides||typeof overrides!=="object"||Array.isArray(overrides)||
      Object.entries(overrides).some(([timeframe,value])=>
        !["M1","M5","M15","M30","H1"].includes(timeframe)||!Number.isInteger(value)||value<1))
      return "TIMEFRAME_EVALUATION_INTERVALS_INVALID";
  }
  if(!Number.isInteger(config.htfContext.lookback)||config.htfContext.lookback<1||
    !Number.isFinite(config.htfContext.liquidityTolerance)||config.htfContext.liquidityTolerance<0||
    !Number.isInteger(config.htfContext.maximumContextAgeBars)||config.htfContext.maximumContextAgeBars<1)return "HTF_CONTEXT_CONFIGURATION_INVALID";
  if(["spreadPrice","slippagePrice","commissionPrice"].some(k=>!Number.isFinite(config.costs[k])||config.costs[k]<0))return "EXPLICIT_NONNEGATIVE_COSTS_REQUIRED";
  return null;
}

function runICTJanuaryRealDataReplay(csvText,config){
  const configError=validateResearchConfig(config);
  if(configError)return {ok:false,reason:configError};
  const imported=importHistoricalCSV(csvText,{instrument:"XAUUSD",timeframe:"M1"});
  if(!imported.ok)return {ok:false,reason:imported.reason,errors:imported.errors||[]};
  const raw=imported.candles;
  const reports=[];
  for(const plan of REPLAY_PLAN){
    const entryMinutes=TIMEFRAME_MINUTES[plan.entry];
    const contextMinutes=TIMEFRAME_MINUTES[plan.context];
    const entryCandles=aggregateM1Candles(raw,entryMinutes);
    const htfCandles=aggregateM1Candles(raw,contextMinutes);
    if(entryCandles.length<9){reports.push({entryTimeframe:plan.entry,contextTimeframe:plan.context,ok:false,reason:"INSUFFICIENT_ENTRY_CANDLES",count:entryCandles.length});continue;}
    const snapshots=buildICTHTFContextSnapshots({
      candles:htfCandles,lookback:config.htfContext.lookback,
      liquidityTolerance:config.htfContext.liquidityTolerance,
      maximumContextAgeBars:config.htfContext.maximumContextAgeBars,timeframe:plan.context
    });
    if(!snapshots.ok||!snapshots.snapshots.length){
      reports.push({entryTimeframe:plan.entry,contextTimeframe:plan.context,ok:false,
        reason:snapshots.reason||"NO_CAUSAL_HTF_CONTEXT_SNAPSHOTS",entryCandles:entryCandles.length,
        htfCandles:htfCandles.length,contextSnapshots:snapshots.snapshotCount||0});
      continue;
    }
    const replay=runICTPdfHistoricalReplay({
      instrument:"XAUUSD",mode:config.mode,timeframe:plan.entry,candles:entryCandles,
      contextSnapshots:snapshots.snapshots,
      htfTimeframe:plan.context,
      config:config.model,costs:config.costs,evaluationInterval:resolveEvaluationInterval(config,plan.entry),
      // Keep the full per-sweep audit focused on the blocked M5/H1 combination.
      includeSetupTrace:plan.entry==="M5" && plan.context==="H1"
    });
    reports.push({entryTimeframe:plan.entry,contextTimeframe:plan.context,...replay});
  }
  return {
    ok:true,source:"PUBLIC_MIRRORED_XAUUSD_BID_M1_CSV",
    sourceLimitations:["BID-only data: ask-side prices are unavailable.",
      "Spread/slippage/commission are explicit research assumptions, not authenticated broker costs.",
      "Public mirror provenance is not independently authenticated."],
    dataQuality:{rawM1Candles:raw.length,flatCandles:raw.filter(c=>c.open===c.high&&c.high===c.low&&c.low===c.close).length,
      flatCandlesRetained:true,rawStartTimestamp:raw[0].timestamp,rawEndTimestamp:raw[raw.length-1].timestamp},
    configuration:{approvalStatus:config.approvalStatus,performanceStatus:"PROVISIONAL_RESEARCH_ONLY",
      costs:config.costs,evaluationInterval:config.evaluationInterval,evaluationIntervalByTimeframe:config.evaluationIntervalByTimeframe||{}},
    replayPlan:REPLAY_PLAN,reports
  };
}

if(require.main===module){
  const csvPath=process.argv[2],configPath=process.argv[3],outPath=process.argv[4];
  if(csvPath&&configPath==="--audit"&&fs.existsSync(csvPath)){
    const audit=auditICTRawData(fs.readFileSync(csvPath,"utf8"));
    const json=JSON.stringify(audit,null,2);
    if(outPath)fs.writeFileSync(outPath,json+"\n");
    console.log(json);
    if(!audit.ok)process.exitCode=1;
  }else if(!csvPath||!configPath||!fs.existsSync(csvPath)||!fs.existsSync(configPath)){
    console.error("USAGE: node ict-pdf-real-data-replay.js <m1.csv> <research-config.json> [report.json] OR <m1.csv> --audit [report.json]");
    process.exit(2);
  }else{
  let config;
  try{config=JSON.parse(fs.readFileSync(configPath,"utf8"));}
  catch(error){console.error("CONFIG_JSON_INVALID:"+error.message);process.exit(2);}
  const report=runICTJanuaryRealDataReplay(fs.readFileSync(csvPath,"utf8"),config);
  const json=JSON.stringify(report,null,2);
  if(outPath)fs.writeFileSync(outPath,json);
  console.log(json);
  if(!report.ok)process.exitCode=1;
  }
}

module.exports={TIMEFRAME_MINUTES,REPLAY_PLAN,aggregateM1Candles,auditICTRawData,resolveEvaluationInterval,validateResearchConfig,runICTJanuaryRealDataReplay};
