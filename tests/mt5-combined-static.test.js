// Static integration checks for the combined MT5 APA + SMC source.
// These checks do not replace compilation in MetaEditor or MT5 demo testing.
const assert = require("node:assert/strict");
const fs = require("node:fs");

const ea = fs.readFileSync("mt5-bridge/SMC_Sniper_Combined_EA.mq5", "utf8");
const apa = fs.readFileSync("mt5-bridge/SMC_Sniper_APA_Module.mqh", "utf8");
const smc = fs.readFileSync("mt5-bridge/SMC_Sniper_SMC_Engine.mqh", "utf8");

function codeOnly(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "")
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}
const eaCode = codeOnly(ea);
const apaCode = codeOnly(apa);
const smcCode = codeOnly(smc);
let passed = 0;
function check(name, condition) {
  assert.ok(condition, name);
  passed++;
  console.log("PASS " + name);
}
function count(source, pattern) {
  return (source.match(pattern) || []).length;
}

check("combined EA includes both independent analysis modules",
  ea.includes('#include "SMC_Sniper_APA_Module.mqh"') &&
  ea.includes('#include "SMC_Sniper_SMC_Engine.mqh"'));
check("combined EA exposes APA, SMC and BOTH strategy choices",
  /STRATEGY_APA/.test(ea) && /STRATEGY_SMC/.test(ea) && /STRATEGY_BOTH/.test(ea));
check("combined EA has exactly one OnInit", count(eaCode, /\bint\s+OnInit\s*\(/g) === 1);
check("combined EA has exactly one OnTick", count(eaCode, /\bvoid\s+OnTick\s*\(/g) === 1);
check("combined EA has exactly one OnTimer", count(eaCode, /\bvoid\s+OnTimer\s*\(/g) === 1);
check("combined EA has exactly one OnDeinit", count(eaCode, /\bvoid\s+OnDeinit\s*\(/g) === 1);
check("APA module owns no MT5 event handlers",
  !/\b(OnInit|OnTick|OnTimer|OnDeinit)\s*\(/.test(apaCode));
check("APA module exposes controller lifecycle functions",
  /bool\s+APAInitialize\s*\(/.test(apaCode) &&
  /bool\s+APAProcessTick\s*\(/.test(apaCode) &&
  /void\s+APADeinitialize\s*\(/.test(apaCode));
check("APA M5 and M15 candidates are independently evaluated",
  /EvaluateAPACandidate\(PERIOD_M5/.test(apa) &&
  /EvaluateAPACandidate\(PERIOD_M15/.test(apa));
check("APA top-down context uses D1, H4 and H1",
  /PERIOD_D1/.test(apa) && /PERIOD_H4/.test(apa) && /PERIOD_H1/.test(apa));
check("APA weighted context replaces strict unanimity",
  /0\.40\s*\*\s*d1/.test(apa) &&
  /0\.35\s*\*\s*h4/.test(apa) &&
  /0\.25\s*\*\s*h1/.test(apa));
check("SMC scalping uses M1 and M5 only",
  /HasConfigFrame\("1m"\)/.test(ea) && /HasConfigFrame\("5m"\)/.test(ea));
check("SMC intraday uses M1, M5, M15, M30 and H1",
  /PERIOD_M15/.test(ea) && /PERIOD_M30/.test(ea) && /PERIOD_H1/.test(ea));
check("scalping is restricted to the selected chart symbol",
  /scalpSymbol=.*g_configSymbols\[0\].*_Symbol/.test(ea));
check("intraday Market Watch refresh preserves signal guards",
  /SMCRefreshIntradaySymbols/.test(ea) &&
  /lastClosedBar=\(oldIndex>=0\?g_states\[oldIndex\]\.lastClosedBar:0\)/.test(ea) &&
  /lastSignalBar=\(oldIndex>=0\?g_states\[oldIndex\]\.lastSignalBar:0\)/.test(ea));
check("APA is enabled for Intraday and paused for Scalping in BOTH mode",
  /g_strategy==STRATEGY_BOTH && g_mode==SMC_SCALPING/.test(ea) &&
  /g_apaInitialized/.test(ea));
check("combined EA unconditionally blocks non-demo accounts",
  /if\(!SMCIsDemo\(\)\)[\s\S]*?DEMO account required/.test(ea) &&
  !/InpRequireDemoAccount/.test(ea));
check("APA independently enforces demo-only initialization",
  /if\(!IsDemoAccount\(\)\)/.test(apa));
check("combined sources contain no order execution API calls",
  !/\bOrderSend\s*\(|\bCTrade\b|\bPositionOpen\s*\(|\btrade\s*\.\s*(Buy|Sell)\s*\(/i.test(eaCode+apaCode+smcCode));
check("combined EA polls the authenticated Worker config endpoint",
  /WebRequest\("GET",InpConfigURL/.test(ea) && /Authorization: Bearer /.test(ea));
check("cloud config requires demoOnly and liveLocked flags",
  /!demoOnly\|\|!liveLocked/.test(ea));
check("cloud config rejects unsupported News strategy and APA Scalping",
  /News is not supported by this EA/.test(ea) && /APA is intraday-only/.test(ea));
check("cloud config applies selected strategy and mode to runtime state",
  /g_strategy=\(strategy==/.test(ea) && /g_mode=\(mode==/.test(ea));
check("cloud config applies selected symbol and timeframes to scanner",
  /g_configSymbols/.test(ea) && /HasConfigFrame/.test(ea));
check("cloud config validates manual risk controls",
  /risk<0\.01\|\|risk>5/.test(ea) && /maxTrades<1/.test(ea));
check("cloud config polling avoids reapplying unchanged settings",
  /updatedAt==g_configUpdatedAt/.test(ea));
check("signal-only status is explicit",
  /SIGNAL ONLY|Signal-only/.test(ea) && /ORDER EXECUTION DISABLED/.test(apa));

const app = fs.readFileSync("app.js", "utf8");
check("dashboard mode selection synchronizes bridge mode",
  /tradingState\.mode = mode;\s*syncDashboardToBridge\(\);/.test(app));
check("dashboard strategy selection synchronizes bridge strategy",
  /tradingState\.strategy = value;\s*syncDashboardToBridge\(\);/.test(app));
check("bridge config posts the selected mode and strategy",
  /const payload=\{version:1,mode,strategy,autoDiscoverSymbols,symbols,timeframes/.test(app));
check("SMC Scalping bridge configuration requires exactly one symbol",
  /mode==="scalping"&&\(strategy==="smc"\|\|strategy==="both"\)&&symbols\.length!==1/.test(app));
check("APA-only Scalping bridge configuration is blocked",
  /mode==="scalping"&&strategy==="apa"/.test(app));
check("separate News strategy is not silently mapped to an APA/SMC MT5 strategy",
  /tradingState\.strategy==="news"/.test(app) &&
  /News Trading is a separate website strategy/.test(app));
const bridge = fs.readFileSync("mt5-bridge/SMC_Sniper_MT5_Bridge.mq5", "utf8");
check("MT5 bridge extracts the nested Worker configuration object",
  /GetJsonObject\(response,"configuration"\)/.test(bridge));
check("MT5 bridge reads configured symbols and timeframes from nested configuration",
  /GetJsonArray\(config,"symbols"\)/.test(bridge) &&
  /GetJsonArray\(config,"timeframes"\)/.test(bridge));
check("MT5 bridge reads auto-discovery setting from nested configuration",
  /GetJsonBoolean\(config,"autoDiscoverSymbols"\)/.test(bridge));
const workerConfig = fs.readFileSync("mt5-bridge/wrangler.toml", "utf8");
check("Cloudflare config preserves the existing MT5_HEARTBEATS KV binding and namespace ID",
  /binding\s*=\s*"MT5_HEARTBEATS"/.test(workerConfig) &&
  /id\s*=\s*"468589c7c09b4efb820f7da8c0d649e9"/.test(workerConfig));
check("Cloudflare config binds MT5_COMMANDS to MT5CommandQueue",
  /name\s*=\s*"MT5_COMMANDS"/.test(workerConfig) &&
  /class_name\s*=\s*"MT5CommandQueue"/.test(workerConfig));
check("Cloudflare config declares MT5CommandQueue as a SQLite Durable Object export",
  /\[exports\.MT5CommandQueue\][\s\S]*?type\s*=\s*"durable-object"[\s\S]*?storage\s*=\s*"sqlite"/.test(workerConfig));

check("combined EA has opt-in command queue polling disabled by default",
  /input\s+bool\s+InpEnableQueueTransportTest=false/.test(ea));
check("combined EA polls the authenticated Worker command-next route",
  /WebRequest\("GET",InpCommandNextURL/.test(ea) &&
  /Authorization: Bearer /.test(ea));
check("combined EA extracts command objects with balanced JSON braces",
  /string\s+SharedJsonObject\s*\(/.test(ea) &&
  /SharedJsonObject\(response,"command"\)/.test(ea));
check("combined EA validates command demoOnly and liveLocked flags",
  /ConfigBool\(command,"demoOnly",demoOnly\)/.test(ea) &&
  /ConfigBool\(command,"liveLocked",liveLocked\)/.test(ea));
check("combined EA rejects commands until execution is separately approved",
  /order execution is not enabled in this EA build/.test(ea) &&
  /SharedAcknowledgeCommand\(commandId,"REJECTED"/.test(ea));
check("combined EA posts authenticated command acknowledgements",
  /WebRequest\("POST",InpCommandAckURL/.test(ea) &&
  /status!="REJECTED" && status!="FAILED"/.test(ea));
check("combined EA command polling runs from the timer only when explicitly enabled",
  /SharedPollAndRejectCommand\(\);/.test(ea) &&
  /if\(!InpEnableQueueTransportTest \|\|/.test(ea));
const worker = fs.readFileSync("mt5-bridge/worker.js", "utf8");
check("Worker expires pending and dispatched commands before queue delivery",
  /for\(const item of commands\)if\(\["PENDING","DISPATCHED"\]\.includes\(item\.status\)&&Date\.parse\(item\.expiresAt\)<=now\)item\.status="EXPIRED"/.test(worker));
check("Worker only leases pending commands or dispatched commands whose lease elapsed",
  /x\.status==="PENDING"\|\|\(x\.status==="DISPATCHED"&&x\.leaseUntil<=now\)/.test(worker));
check("Worker validates demo-only, live-locked and bounded future expiry before enqueue",
  /command\.demoOnly!==true/.test(worker) &&
  /command\.liveLocked!==true/.test(worker) &&
  /Number\.isFinite\(expiresMs\)/.test(worker) &&
  /expiresMs<=now/.test(worker) &&
  /expiresMs>now\+120000/.test(worker));
check("Worker acknowledgement endpoint accepts only terminal acknowledgement statuses",
  /\["EXECUTED","REJECTED","FAILED"\]\.includes\(body\?\.status\)/.test(worker));
check("Worker duplicate terminal acknowledgements are idempotent",
  /\["EXECUTED","REJECTED","FAILED"\]\.includes\(item\.status\)[\s\S]*?duplicate:true/.test(worker));
check("Worker queue rejects malformed, unsafe and excessively long-lived commands",
  /command\.type!=="OPEN_MARKET"/.test(worker) &&
  /expiresMs>now\+120000/.test(worker) &&
  /command\.demoOnly!==true/.test(worker) &&
  /command\.liveLocked!==true/.test(worker));
check("Worker only blocks opposing active commands within the same strategy",
  /x\.strategy===command\.strategy/.test(worker) &&
  /APA and SMC remain independent signal engines in BOTH mode/.test(worker));
check("Worker rejects acknowledgements for expired commands",
  /item\.status==="EXPIRED"[\s\S]*?Expired commands cannot be acknowledged/.test(worker));
check("Worker stores expired commands as EXPIRED and does not dispatch them",
  /item\.status="EXPIRED"/.test(worker) &&
  /const item=commands\.find\(x=>x\.status==="PENDING"\|\|\(x\.status==="DISPATCHED"&&x\.leaseUntil<=now\)\)/.test(worker));
check("command polling and acknowledgement use valid HTTP CRLF header separators",
  ea.includes(String.raw`headers="Authorization: Bearer "+InpBridgeToken+"\r\n";`) &&
  !ea.includes(String.raw`headers="Authorization: Bearer "+InpBridgeToken+"\\r\\n";`));
check("command acknowledgement payload uses JSON escaped quotes correctly",
  ea.includes(String.raw`string payload="{\"commandId\":\""+SharedJsonEscape(commandId)+"\",\"status\":\""+status+"\",\"message\":\""+SharedJsonEscape(message)+"\"}";`));
check("SMC engine only requires a target when called for Intraday",
  /const bool requireIntradayTarget/.test(smc) &&
  /if\(requireIntradayTarget\)/.test(smc) &&
  /SMCEvaluate\(symbol,tf,InpSMCLookback,g_mode==SMC_INTRADAY,signal\)/.test(ea));
check("SMC Scalping leaves target unset without rejecting a valid signal",
  /out\.target=0\.0;[\s\S]*?if\(requireIntradayTarget\)/.test(smc));
check("SMC engine calculates a minimum-2R Intraday target from structural invalidation",
  /riskDistance=\(direction>0 \? out\.entry-out\.invalidation/.test(smc) &&
  /out\.entry\+\(2\.0\*riskDistance\)/.test(smc) &&
  /out\.entry-\(2\.0\*riskDistance\)/.test(smc));
check("SMC engine rejects invalid Intraday risk distance and target",
  /!MathIsValidNumber\(riskDistance\) \|\| riskDistance<=0\.0/.test(smc) &&
  /!MathIsValidNumber\(out\.target\) \|\| out\.target<=0\.0/.test(smc));
check("SMC engine normalizes the Intraday target",
  /out\.target=NormalizeDouble/.test(smc));
check("APA and SMC opposing candidates are not cross-blocked in BOTH mode",
  /APA and SMC remain independent engines in BOTH mode/.test(ea) &&
  !/prior\.direction!=direction/.test(ea));
check("same-engine duplicate candidate guard remains active",
  /if\(prior\.strategy==strategy\)[\s\S]*?duplicate candidate/.test(ea));
check("Worker rejects future-dated heartbeat timestamps as invalid",
  /if\(ageSeconds<0\)return json\(\{status:"INVALID_TIMESTAMP"/.test(worker));
check("Worker rejects future-dated market-data timestamps as invalid",
  /if\(ageSeconds<0\)return json\(\{status:"INVALID_TIMESTAMP",ageSeconds:null,symbol,timeframe/.test(worker));
check("MT5 bridge requests candles starting at shift 1 to exclude the forming candle",
  bridge.includes("CopyRates(symbol,tf,1,count,rates)"));
check("MT5 bridge keeps candle array oldest-to-newest after CopyRates",
  bridge.includes("ArraySetAsSeries(rates,false)") && bridge.includes("CopyRates(symbol,tf,1,count,rates)"));
check("MT5 bridge emits closeTimestamp for every completed candle",
  /closeTimestamp/.test(bridge) &&
  /datetime closeBoundary=\(i\+1<copied\)\?rates\[i\+1\]\.time:iTime\(symbol,tf,0\)/.test(bridge));
check("MT5 close boundaries use next broker bar open and latest forming bar open, not fixed timeframe durations",
  /rates\[i\+1\]\.time/.test(bridge) && /iTime\(symbol,tf,0\)/.test(bridge) &&
  !/PERIOD_D1[\s\S]{0,100}86400/.test(bridge));
check("MT5 bridge refuses to publish candles with missing or non-forward close boundaries",
  /if\(closeBoundary<=rates\[i\]\.time\)[\s\S]*?return false;/.test(bridge));
check("Worker requires D1 closeTimestamp and validates every supplied boundary",
  /timeframe!=="1d"\|\|\(Number\.isInteger\(c\.closeTimestamp\)&&c\.closeTimestamp>c\.epoch\)/.test(worker) &&
  /c\.closeTimestamp===undefined\|\|Number\.isInteger\(c\.closeTimestamp\)&&c\.closeTimestamp>c\.epoch/.test(worker));
check("Worker requires each prior candle close boundary to equal the next candle open",
  /bars\[i-1\]\.closeTimestamp===c\.epoch/.test(worker));
check("Worker stores candle metadata unchanged for the public market-data feed",
  /candles:bars\.slice\(-150\)/.test(worker));
check("Worker rejects out-of-order or duplicate candle epochs",
  /i===0\|\|c\.epoch>bars\[i-1\]\.epoch/.test(worker));
check("Worker market-data cache expires within three minutes and marks data stale after 90 seconds",
  worker.includes("MARKET_DATA_TTL_SECONDS = 180") && worker.includes('ageSeconds<=90?"FRESH":"STALE"'));
check("MT5 feed rotation has independent cursors for fast, setup and context frames",
  ["g_highPriorityPairCursor","g_setupPairCursor","g_contextPairCursor"].every(name=>bridge.includes(name)));
check("MT5 feed rotation schedules two fast slots, one setup slot and one context slot",
  bridge.includes("scheduleSlot==0||scheduleSlot==1") && bridge.includes("scheduleSlot==2?1:0"));
check("Worker timestamps heartbeats on receipt instead of trusting an EA-supplied timestamp",
  /const receivedAt=new Date\(\)\.toISOString\(\)/.test(worker) &&
  /terminalBuild:body\.terminalBuild,receivedAt/.test(worker));
check("Public bridge status requires a fresh heartbeat and a connected terminal",
  /ageSeconds<=90&&latest\.terminalConnected\?"ONLINE":"OFFLINE"/.test(worker));
check("Bridge heartbeat is sent at startup and on the configured timer",
  /EventSetTimer\(InpHeartbeatSeconds\)/.test(bridge) && /SendHeartbeat\(\);/.test(bridge) && /void OnTimer\(\)[\s\S]*?SendHeartbeat\(\)/.test(bridge));
check("Heartbeat reports demo, real, contest or unknown account mode without exposing credentials",
  /\\"accountMode\\":/.test(bridge) && !/InpBridgeToken.*payload/.test(bridge));
check("MT5 read-only market-data publishing runs on startup while analysis is stopped",
  /if\(TerminalInfoInteger\(TERMINAL_CONNECTED\)\) PublishConfiguredMarketData\(\);/.test(bridge) &&
  /SendHeartbeat\(\);[\s\S]*?if\(TerminalInfoInteger\(TERMINAL_CONNECTED\)\) PublishConfiguredMarketData\(\);/.test(bridge));
check("Website STOP pauses analysis state but does not gate the read-only market-data publisher",
  /g_lastCommandRunning=requested/.test(bridge) &&
  !/if\(g_lastCommandRunning\) PublishConfiguredMarketData\(\)/.test(bridge));

check("Heartbeat reports recovery after a previously failed WebRequest",
  bridge.includes("g_heartbeatUnavailable = true;") &&
  bridge.includes("if(g_heartbeatUnavailable) Print(\"SMC bridge heartbeat recovered. HTTP \",status);") &&
  bridge.includes("g_heartbeatUnavailable = false;"));
check("Market-data publisher reports recovery after a previously failed request",
  bridge.includes("g_marketDataUnavailable=true;") &&
  bridge.includes("if(g_marketDataUnavailable) Print(\"MT5 market-data publishing recovered for \",symbol,\" \",timeframe);") &&
  bridge.includes("g_marketDataUnavailable=false;"));
check("Heartbeat failure is not treated as success and is retried by the recurring timer",
  /if\(status == -1\)[\s\S]*?g_heartbeatUnavailable = true;[\s\S]*?return false;/.test(bridge) &&
  /void OnTimer\(\)[\s\S]*?SendHeartbeat\(\);/.test(bridge));
check("Market-data HTTP failures remain failures and future timer cycles can retry",
  /if\(status==-1\)\{g_marketDataUnavailable=true;[\s\S]*?return false;\}/.test(bridge) &&
  /void OnTimer\(\)[\s\S]*?PublishConfiguredMarketData\(\);/.test(bridge));

check("Public bridge status reports when no MT5 heartbeat has ever arrived",
  /if\(!latest\)return json\(\{status:"NO_HEARTBEAT_RECEIVED"\}\)/.test(worker));
check("Public bridge status rejects invalid and future-dated heartbeat receipts",
  /if\(!Number\.isFinite\(receivedMs\)\|\|receivedMs>Date\.now\(\)\+30000\)/.test(worker) &&
  /if\(ageSeconds<0\)return json\(\{status:"INVALID_TIMESTAMP"/.test(worker));
check("Public bridge status marks a disconnected terminal OFFLINE even with a recent heartbeat",
  /ageSeconds<=90&&latest\.terminalConnected\?"ONLINE":"OFFLINE"/.test(worker));
check("Public bridge status uses a 90-second freshness boundary for ONLINE state",
  /ageSeconds<=90&&latest\.terminalConnected\?"ONLINE":"OFFLINE"/.test(worker));

console.log("Combined MT5 static integration checks: " + passed + "/" + passed + " passed.");
