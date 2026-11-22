// Daily source-level health checks for SMC Sniper Pro.
// These checks validate repository invariants; they do not claim live broker connectivity.
const assert = require("node:assert/strict");
const fs = require("node:fs");

const app = fs.readFileSync("app.js", "utf8");
const smc = fs.readFileSync("smc-intraday.js", "utf8");
const worker = fs.readFileSync("mt5-bridge/worker.js", "utf8");
const mt5EA = fs.readFileSync("mt5-bridge/SMC_Sniper_APA_EA.mq5", "utf8");
const bridgeEA = fs.readFileSync("mt5-bridge/SMC_Sniper_MT5_Bridge.mq5", "utf8");
const combinedEA = fs.readFileSync("mt5-bridge/SMC_Sniper_Combined_EA.mq5", "utf8");
const apaModule = fs.readFileSync("mt5-bridge/SMC_Sniper_APA_Module.mqh", "utf8");
const html = fs.readFileSync("index.html", "utf8");

const checks = [
  ["Scalping is restricted to M1 and M5", /scalping:\s*\["1m",\s*"5m"\]/.test(app)],
  ["Intraday is restricted to M1, M5, M15, M30 and H1", /intraday:\s*\["1m",\s*"5m",\s*"15m",\s*"30m",\s*"1h"\]/.test(app)],
  ["APA uses weighted D1/H4/H1 context with independent M5 and M15 entry candidates", /APA_REQUIRED_FRAMES\s*=\s*\["1d",\s*"4h",\s*"1h",\s*"15m",\s*"5m"\]/.test(app) && /double contextScore=\(0\.40\*d1\)\+\(0\.35\*h4\)\+\(0\.25\*h1\)/.test(mt5EA) && /EvaluateAPACandidate\(PERIOD_M5,contextDirection,m5\)/.test(mt5EA) && /EvaluateAPACandidate\(PERIOD_M15,contextDirection,m15\)/.test(mt5EA) && /if\(!validM5 && !validM15\)/.test(mt5EA)],
  ["Application starts in demo mode with live trading locked", /demo:\s*true,\s*liveLocked:\s*true/.test(app)],
  ["Runtime health monitor reports broker, data, scanner and safety state", /function updateRuntimeHealth\(\)/.test(app) && /runtimeBrokerHealth/.test(app) && /runtimeDataHealth/.test(app) && /runtimeScannerHealth/.test(app)],
  ["Scanner stall detection uses completed cycles, not scan-start timestamps", /SCANNER STALLED/.test(app) && /no completed scan cycle/.test(app) && /scanAge > 180/.test(app) && /if \(!job\)\s*\{[\s\S]*?commitCompletedScanBatch\(tradingState\)[\s\S]*?tradingState\.lastScanAt = Date\.now\(\)/.test(app)],
  ["Market-data freshness updates only after valid candle data", /lastAnalysisAt=tradingState.lastMarketDataAt/.test(app) && !/lastMarketDataAt=tradingState\.mt5LastScanAt/.test(app)],
  ["Dashboard contains the runtime health monitor", /id="runtimeHealthPanel"/.test(fs.readFileSync("index.html", "utf8"))],
  ["SMC engine exposes its public analysis interface", /SMCIntradayEngine/.test(smc)],
  ["MT5 Worker source contains heartbeat handling", /heartbeat/i.test(worker)],
  ["Worker command acknowledgement requires fresh heartbeat after command", worker.includes("acknowledged") && worker.includes("heartbeat.commandRunning===control.running") && worker.includes("receivedMs>=commandMs")],
  ["Bridge EA polls dedicated control endpoint and reports running state", bridgeEA.includes('WebRequest("GET",InpControlURL') && bridgeEA.includes("commandRunning")],
  ["Dashboard waits for EA acknowledgement before displaying status", /EA ACKNOWLEDGED/.test(app) && /Waiting for EA acknowledgement/.test(app)],
  ["Legacy MT5 EA is demo-only and permanently signal-only", /IsDemoAccount\(\)/.test(mt5EA) && /ORDER EXECUTION DISABLED/.test(mt5EA) && !/InpEnableTrading/.test(mt5EA)],
  ["Legacy MT5 EA has no order execution or position-close API calls", !/\btrade\.(Buy|Sell|PositionClose|PositionModify|PositionOpen)\s*\(/.test(mt5EA) && !/#include\s*<Trade\/Trade\.mqh>/.test(mt5EA)],
  ["MT5 scanner health has a matching DOM display target", /id="mt5FeedHealthStatus"/.test(html) && /setText\("mt5FeedHealthStatus"/.test(app)],
  ["MT5 bridge heartbeat commandRunning JSON string is properly closed", bridgeEA.split("\n").some(line => line.includes("commandRunning") && line.trimEnd().endsWith('+ ","'))],
  ["News calendar currency filter follows full intraday scanner universe", app.includes("tradingState.availableSymbols.map(item => item.symbol)") && app.includes("[...tradingState.selectedSymbols]")],
  ["MT5 BOTH intraday feed includes both SMC and APA timeframe sets", /strategy===\"both\"\) return \[\.\.\.new Set\(\[\.\.\.BRIDGE_ALLOWED_FRAMES\.intraday,\.\.\.APA_REQUIRED_FRAMES\]\)\]/.test(app) && /strategy === \"both\"\) return \[\.\.\.new Set\(\[\.\.\.FRAMES\.intraday, \.\.\.APA_FRAMES\]\)\]/.test(worker)],
  ["Combined EA checks opposing positions and pending orders before SMC signal acceptance", /bool SMCHasOpposingExposure\(const string symbol,const int direction\)/.test(combinedEA) && /PositionsTotal\(\)/.test(combinedEA) && /OrdersTotal\(\)/.test(combinedEA) && /SharedValidateCandidate\(symbol,"SMC"/.test(combinedEA) && /SMCHasOpposingExposure\(symbol,direction\)/.test(combinedEA)],
  ["APA returns independent candidates to the shared pipeline", /bool APAProcessTick\(APACandidate &chosen\)/.test(apaModule) && /if\(APAProcessTick\(candidate\)\)/.test(combinedEA)],
  ["APA and SMC use the same candidate validation gate", /SharedValidateCandidate\(symbol,"SMC"/.test(combinedEA) && /SharedValidateCandidate\(_Symbol,"APA"/.test(combinedEA)],
  ["Shared pipeline preserves SMC-only M1/M5 scalping and APA M5/M15 intraday entries", /Scalping accepts SMC M1\/M5 only/.test(combinedEA) && /APA entry timeframe must be M5 or M15/.test(combinedEA)],
  ["Shared pipeline validates intraday SL/TP direction and minimum 2R", /Intraday candidate requires SL and TP/.test(combinedEA) && /reward\/risk below 2R/.test(combinedEA) && /reward\/risk/.test(combinedEA)],
  ["Shared pipeline retains demo-only and opposing-exposure protections", /if\(!SMCIsDemo\(\)\)/.test(combinedEA) && /SMCHasOpposingExposure\(symbol,direction\)/.test(combinedEA) && /APA and SMC remain independent engines in BOTH mode/.test(combinedEA)],
  ["Combined EA forwards validated candidates through authenticated demo-only Worker POST", /SharedSendCommand\(symbol,strategy,timeframe,direction,entry,sl,tp,candleTime\)/.test(combinedEA) && /WebRequest\("POST",InpCommandURL/.test(combinedEA) && /InpBridgeToken/.test(combinedEA) && /demo-only safeguard/.test(combinedEA) && /signalKey/.test(combinedEA)],
  ["Command producer preserves scalp null SL/TP", /mode==\"scalping\"\?\"null\"/.test(combinedEA) && /slJson/.test(combinedEA) && /tpJson/.test(combinedEA)],
  ["Command queue POST is disabled unless transport test is explicitly enabled", /input bool InpEnableQueueTransportTest=false/.test(combinedEA) && /if\(!InpEnableQueueTransportTest\)[\s\S]*?signal remains local only/.test(combinedEA)]
];

let failed = 0;
for (const [name, passed] of checks) {
  console.log(`${passed ? "PASS" : "FAIL"} ${name}`);
  if (!passed) failed++;
}
console.log(`Daily source health: ${checks.length - failed}/${checks.length} checks passed`);
if (failed) process.exitCode = 1;
