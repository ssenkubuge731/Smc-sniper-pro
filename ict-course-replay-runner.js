/**
 * Course-sequence ICT historical replay. Requires an explicit JSON config;
 * unresolved thresholds/session windows are never guessed. Research only.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs = require("node:fs");
const { importHistoricalCSV } = require("./ict-csv-loader");
const { aggregateM1Candles } = require("./ict-timeframe-aggregation");
const { detectICTCourseCandles } = require("./ict-course-candle-detector");
const { selectNonOverlappingCandidates } = require("./ict-course-replay-core");

const file = process.argv[2], configFile = process.argv[3];
if (!file || !fs.existsSync(file) || !configFile || !fs.existsSync(configFile)) {
  console.error("USAGE: node ict-course-replay-runner.js <XAUUSD_M1.csv> <explicit-ict-config.json>");
  process.exit(2);
}
const cfg = JSON.parse(fs.readFileSync(configFile, "utf8"));
const required = ["swingLookback","liquidityTolerance","displacementBodyRatio","minimumDisplacementRange",
  "stopBuffer","maximumSetupAgeBars","sessionTimezone","killZoneWindows","htfPivotLookback","minimumRiskReward"];
const missing = required.filter(k => cfg[k] === undefined || cfg[k] === null);
if (missing.length) { console.error(JSON.stringify({ok:false,reason:"EXPLICIT_CONFIG_REQUIRED",missing})); process.exit(2); }
if (cfg.sessionTimezone !== "America/New_York" || !Array.isArray(cfg.killZoneWindows) ||
    !cfg.killZoneWindows.length || cfg.killZoneWindows.some(w => !w || !w.start || !w.end)) {
  console.error(JSON.stringify({ok:false,reason:"INVALID_OR_MISSING_NEW_YORK_KILL_ZONE_CONFIG"})); process.exit(2);
}
const parsed = importHistoricalCSV(fs.readFileSync(file,"utf8"), {instrument:"XAUUSD",timeframe:"M1"});
if (!parsed.ok) { console.error(JSON.stringify({ok:false,reason:parsed.reason,errors:parsed.errors})); process.exit(1); }
const source = parsed.candles;
const specs = {M1:{entry:"M1",context:"M15"},M5:{entry:"M5",context:"H1"},
  M15:{entry:"M15",context:"H4"},M30:{entry:"M30",context:"H4"},H1:{entry:"H1",context:"H4"}};
const timeframes = {};
/**
 * Course-sequence ICT historical replay. Requires an explicit JSON config;
 * unresolved thresholds/session windows are never guessed. Research only.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs = require("node:fs");
const { importHistoricalCSV } = require("./ict-csv-loader");
const { aggregateM1Candles } = require("./ict-timeframe-aggregation");
const { detectICTCourseCandles } = require("./ict-course-candle-detector");
const { selectNonOverlappingCandidates } = require("./ict-course-replay-core");

const file = process.argv[2], configFile = process.argv[3];
if (!file || !fs.existsSync(file) || !configFile || !fs.existsSync(configFile)) {
  console.error("USAGE: node ict-course-replay-runner.js <XAUUSD_M1.csv> <explicit-ict-config.json>");
  process.exit(2);
}
const cfg = JSON.parse(fs.readFileSync(configFile, "utf8"));
const required = ["swingLookback","liquidityTolerance","displacementBodyRatio","minimumDisplacementRange",
  "stopBuffer","maximumSetupAgeBars","sessionTimezone","killZoneWindows","htfPivotLookback","minimumRiskReward"];
const missing = required.filter(k => cfg[k] === undefined || cfg[k] === null);
if (missing.length) { console.error(JSON.stringify({ok:false,reason:"EXPLICIT_CONFIG_REQUIRED",missing})); process.exit(2); }
if (cfg.sessionTimezone !== "America/New_York" || !Array.isArray(cfg.killZoneWindows) ||
    !cfg.killZoneWindows.length || cfg.killZoneWindows.some(w => !w || !w.start || !w.end)) {
  console.error(JSON.stringify({ok:false,reason:"INVALID_OR_MISSING_NEW_YORK_KILL_ZONE_CONFIG"})); process.exit(2);
}
const parsed = importHistoricalCSV(fs.readFileSync(file,"utf8"), {instrument:"XAUUSD",timeframe:"M1"});
if (!parsed.ok) { console.error(JSON.stringify({ok:false,reason:parsed.reason,errors:parsed.errors})); process.exit(1); }
const source = parsed.candles;
const specs = {M1:{entry:"M1",context:"M15"},M5:{entry:"M5",context:"H1"},
  M15:{entry:"M15",context:"H4"},M30:{entry:"M30",context:"H4"},H1:{entry:"H1",context:"H4"}};
const timeframes = {};
function score(candles, candidate, maxBars) {
  const v = candidate.validation, direction = candidate.sweep.direction;
  let ambiguous = 0, result = "TIMEOUT", exitIndex = null, exitPrice = null;
  for (let i=candidate.entryIndex+1; i<candles.length && i<=candidate.entryIndex+maxBars; i++) {
    const c=candles[i], stop=direction==="BUY"?c.low<=v.stopPrice:c.high>=v.stopPrice;
    const target=direction==="BUY"?c.high>=v.targetPrice:c.low<=v.targetPrice;
    if (stop && target) { ambiguous++; result="AMBIGUOUS"; exitIndex=i; break; }
    if (stop) { result="LOSS"; exitIndex=i; exitPrice=v.stopPrice; break; }
    if (target) { result="WIN"; exitIndex=i; exitPrice=v.targetPrice; break; }
  }
  return {result,ambiguous,exitIndex,exitPrice};
}
for (const [tf,spec] of Object.entries(specs)) {
  const entryAgg=aggregateM1Candles(source,spec.entry);
  const contextAgg=aggregateM1Candles(source,spec.context);
  if (!entryAgg.ok || !contextAgg.ok) throw new Error("AGGREGATION_FAILED_"+tf);
  const detectorConfig = Object.fromEntries(required.filter(k=>k!=="htfPivotLookback" && k!=="minimumRiskReward").map(k=>[k,cfg[k]]));
  detectorConfig.minimumRiskReward=cfg.minimumRiskReward;
  const detected=detectICTCourseCandles({instrument:"XAUUSD",mode:"intraday",timeframe:tf,
    candles:entryAgg.candles,htfContext:{sourceTimeframe:spec.context,candles:contextAgg.candles,
      pivotLookback:cfg.htfPivotLookback},config:detectorConfig});
  const candidates=detected.observations?.candidates || [];
  const qualified=candidates.filter(c=>c.status==="CONFIRMED_RETEST" && c.validation?.qualified);
  const trades=[]; let nextFreeIndex=-1;
  for (const c of qualified.sort((a,b)=>a.entryIndex-b.entryIndex)) {
    if (c.entryIndex<=nextFreeIndex) continue;
    const outcome=score(entryAgg.candles,c, cfg.maximumHoldBars ?? cfg.maximumSetupAgeBars);
    if (outcome.exitIndex!==null) nextFreeIndex=outcome.exitIndex;
    trades.push({direction:c.sweep.direction,entryTimestamp:c.entry.timestamp,
      entryPrice:c.validation.entryPrice,stopPrice:c.validation.stopPrice,targetPrice:c.validation.targetPrice,
      riskReward:c.validation.riskReward,...outcome});
  }
  const wins=trades.filter(t=>t.result==="WIN").length, losses=trades.filter(t=>t.result==="LOSS").length;
  const scored=wins+losses;
  timeframes[tf]={entryCandles:entryAgg.outputCount,contextTimeframe:spec.context,
    contextCandles:contextAgg.outputCount,detectorReason:detected.reason,
    candidates:candidates.length,qualified:qualified.length,scored,wins,losses,
    ambiguous:trades.filter(t=>t.result==="AMBIGUOUS").length,
    timeouts:trades.filter(t=>t.result==="TIMEOUT").length,
    winRatePct:scored?+(wins/scored*100).toFixed(2):null,trades};
}
console.log(JSON.stringify({ok:true,mode:"intraday",instrument:"XAUUSD",
  source:"CSV supplied by caller; BID/ASK provenance must be independently verified",
  methodology:"Course detector -> HTF context from completed bars -> confirmed retest -> stop/target forward replay. Ambiguous same-bar stop/target outcomes excluded from win-rate denominator.",
  config:cfg,timeframes,
  limitations:["No broker-calibrated spread, commission or slippage model.","Results depend on the explicitly supplied thresholds and kill-zone windows.",
    "HTF structure derivation is a deterministic proxy, not a fully authenticated transcription of every course rule.",
    "No signals or orders are executed; this runner is research only."]},null,2));
