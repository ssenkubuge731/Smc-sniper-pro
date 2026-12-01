/**
 * SMC Sniper Pro APA — authenticated MT5 bridge with demo-only command queue.
 * Order commands are queued only; an MT5 EA execution path is not yet deployed.
 */
const MAX_BODY_BYTES = 32768;
const MARKET_DATA_TTL_SECONDS = 180;
const HEARTBEAT_TTL_SECONDS = 7 * 24 * 60 * 60;
const CONFIG_TTL_SECONDS = 30 * 24 * 60 * 60;
const SITE_ORIGIN = "https://ssenkubuge731.github.io";
const FRAMES = {
  scalping: ["1m", "5m"],
  intraday: ["1m", "5m", "15m", "30m", "1h"]
};
const APA_FRAMES = ["1d", "4h", "1h", "15m", "5m"];
const ALL_MARKET_FRAMES = [...new Set([...Object.values(FRAMES).flat(), ...APA_FRAMES])];
function allowedConfigFrames(mode, strategy) {
  if (mode === "scalping") return FRAMES.scalping;
  if (strategy === "apa") return APA_FRAMES;
  if (strategy === "both") return [...new Set([...FRAMES.intraday, ...APA_FRAMES])];
  return FRAMES.intraday;
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {status,headers:{
    "Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",
    "X-Content-Type-Options":"nosniff","Access-Control-Allow-Origin":SITE_ORIGIN,"Vary":"Origin"
  }});
}
function safeEqual(a,b) {
  if(typeof a!=="string"||typeof b!=="string")return false;
  let diff=a.length^b.length;const max=Math.max(a.length,b.length);
  for(let i=0;i<max;i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
  return diff===0;
}
function validText(v,max){return typeof v==="string"&&v.length>0&&v.length<=max&&!/[\u0000-\u001F\u007F]/.test(v);}
function bearerToken(request){const m=/^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(request.headers.get("Authorization")||"");return m?m[1]:"";}
async function terminalKey(company,server){
  const bytes=new TextEncoder().encode(company+"\n"+server);
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  const hex=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  return "terminal:"+hex;
}
function validateConfig(body){
  if(!body||body.version!==1||!FRAMES[body.mode]||
    !["apa","smc","both"].includes(body.strategy)||(body.strategy==="apa"&&body.mode!=="intraday")||
    typeof body.autoDiscoverSymbols!=="boolean"||(body.autoDiscoverSymbols&&body.mode!=="intraday")||
    !Array.isArray(body.symbols)||body.symbols.length>50||(!body.autoDiscoverSymbols&&body.symbols.length<1)||
    !body.symbols.every(s=>validText(s,32)&&/^[A-Za-z0-9._/ -]+$/.test(s))||
    !Array.isArray(body.timeframes)||body.timeframes.length<1||
    !body.timeframes.every(tf=>ALL_MARKET_FRAMES.includes(tf))||
    !Number.isFinite(body.riskPercent)||body.riskPercent<0.01||body.riskPercent>5||
    !Number.isInteger(body.maxOpenTrades)||body.maxOpenTrades<1||body.maxOpenTrades>10||
    !Number.isFinite(body.dailyLossLimitPercent)||body.dailyLossLimitPercent<0.1||body.dailyLossLimitPercent>10||
    !Number.isInteger(body.maxConsecutiveLosses)||body.maxConsecutiveLosses<1||body.maxConsecutiveLosses>10||
    body.demoOnly!==true||body.liveLocked!==true){
    return {ok:false,error:"Invalid or unsafe configuration. Demo-only/live-lock and valid style settings are required."};
  }
  const expected=allowedConfigFrames(body.mode,body.strategy);
  if(body.timeframes.some(tf=>!expected.includes(tf)))return {ok:false,error:"Timeframe is not permitted for the selected style."};
  if(expected.some(tf=>!body.timeframes.includes(tf)))return {ok:false,error:"Required strategy timeframes are missing from the MT5 feed configuration."};
  return {ok:true,value:{
    version:1,mode:body.mode,strategy:body.strategy,autoDiscoverSymbols:body.autoDiscoverSymbols,symbols:Array.from(new Set(body.symbols)),
    timeframes:Array.from(new Set(body.timeframes)),riskPercent:body.riskPercent,
    maxOpenTrades:body.maxOpenTrades,dailyLossLimitPercent:body.dailyLossLimitPercent,
    maxConsecutiveLosses:body.maxConsecutiveLosses,demoOnly:true,liveLocked:true,
    updatedAt:new Date().toISOString()
  }};
}
export default {
 async fetch(request,env){
  const url=new URL(request.url);
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers:{
    "Access-Control-Allow-Origin":SITE_ORIGIN,"Access-Control-Allow-Methods":"GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":"Authorization, Content-Type","Access-Control-Max-Age":"86400","Vary":"Origin"
  }});
  if(url.pathname==="/mt5/public-status"&&request.method==="GET"){
    if(!env.MT5_HEARTBEATS)return json({error:"Bridge storage is not configured"},503);
    const latest=await env.MT5_HEARTBEATS.get("latest","json");
    if(!latest)return json({status:"NO_HEARTBEAT_RECEIVED"});
    const receivedMs=Date.parse(latest.receivedAt);
    if(!Number.isFinite(receivedMs)||receivedMs>Date.now()+30000){
      return json({status:"INVALID_TIMESTAMP",receivedAt:latest.receivedAt,ageSeconds:null});
    }
    const ageSeconds=Math.floor((Date.now()-receivedMs)/1000);
    if(ageSeconds<0)return json({status:"INVALID_TIMESTAMP",receivedAt:latest.receivedAt,ageSeconds:null});
    return json({status:ageSeconds<=90&&latest.terminalConnected?"ONLINE":"OFFLINE",receivedAt:latest.receivedAt,ageSeconds});
  }
  if(url.pathname==="/mt5/public-config"&&request.method==="GET"){
    if(!env.MT5_HEARTBEATS)return json({error:"Bridge storage is not configured"},503);
    const config=await env.MT5_HEARTBEATS.get("configuration","json");
    return json({status:config?"CONFIGURED":"NO_CONFIGURATION",updatedAt:config?.updatedAt||null,mode:config?.mode||null,strategy:config?.strategy||null});
  }
  if(url.pathname==="/mt5/market-data"&&request.method==="GET"){
    if(!env.MT5_HEARTBEATS)return json({error:"Bridge storage is not configured"},503);
    const symbol=url.searchParams.get("symbol")||"",timeframe=url.searchParams.get("timeframe")||"";
    if(!validText(symbol,32)||!/^[A-Za-z0-9._/ -]+$/.test(symbol)||!ALL_MARKET_FRAMES.includes(timeframe))
      return json({error:"Invalid symbol or timeframe"},400);
    const key="market:"+encodeURIComponent(symbol)+"|"+timeframe;
    const packet=await env.MT5_HEARTBEATS.get(key,"json");
    if(!packet)return json({status:"NO_DATA",symbol,timeframe},404);
    const receivedMs=Date.parse(packet.receivedAt);
    if(!Number.isFinite(receivedMs)||receivedMs>Date.now()+30000){
      return json({status:"INVALID_TIMESTAMP",ageSeconds:null,symbol,timeframe,receivedAt:packet.receivedAt});
    }
    const ageSeconds=Math.floor((Date.now()-receivedMs)/1000);
    if(ageSeconds<0)return json({status:"INVALID_TIMESTAMP",ageSeconds:null,symbol,timeframe,receivedAt:packet.receivedAt});
    return json({status:ageSeconds<=90?"FRESH":"STALE",ageSeconds,...packet});
  }
  const commandStatusPath=url.pathname.startsWith("/mt5/commands/")&&!["/mt5/commands/next","/mt5/commands/ack"].includes(url.pathname);
  const protectedPaths=["/mt5/heartbeat","/mt5/status","/mt5/config","/mt5/market-data","/mt5/control","/mt5/symbols","/mt5/commands","/mt5/commands/next","/mt5/commands/ack"];
  if(!protectedPaths.includes(url.pathname)&&!commandStatusPath)return json({error:"Not found"},404);
  if(request.method!=="POST"&&request.method!=="GET")return json({error:"Method not allowed"},405);
  if(!env.MT5_BRIDGE_TOKEN||env.MT5_BRIDGE_TOKEN.length<24||!env.MT5_HEARTBEATS)return json({error:"Bridge server is not configured"},503);
  if(!safeEqual(bearerToken(request),env.MT5_BRIDGE_TOKEN))return json({error:"Unauthorized"},401);
  if(url.pathname==="/mt5/status"||url.pathname==="/mt5/config"){
    if(request.method!=="GET")return json({error:"Method not allowed"},405);
    if(url.pathname==="/mt5/status"){
      const latest=await env.MT5_HEARTBEATS.get("latest","json");
      return latest?json({status:"OK",heartbeat:latest}):json({status:"NO_HEARTBEAT_RECEIVED"},404);
    }
    const config=await env.MT5_HEARTBEATS.get("configuration","json");
    const control=await env.MT5_HEARTBEATS.get("bot-control","json");
    return json({status:config?"CONFIGURED":"NO_CONFIGURATION",configuration:config?{...config,running:control?.running===true}:null});
  }
  if(url.pathname==="/mt5/symbols"&&request.method==="GET"){
    const universe=await env.MT5_HEARTBEATS.get("market-universe","json");
    const receivedMs=universe?Date.parse(universe.receivedAt):NaN;
    const ageSeconds=Number.isFinite(receivedMs)?Math.floor((Date.now()-receivedMs)/1000):null;
    const fresh=ageSeconds!==null&&ageSeconds>=0&&ageSeconds<=180;
    return json({status:fresh?"FRESH":"STALE",symbols:fresh?universe.symbols:[],receivedAt:universe?.receivedAt||null,ageSeconds});
  }
  if(url.pathname==="/mt5/control"&&request.method==="GET"){
    const control=await env.MT5_HEARTBEATS.get("bot-control","json");
    const heartbeat=await env.MT5_HEARTBEATS.get("latest","json");
    const receivedMs=heartbeat?Date.parse(heartbeat.receivedAt):NaN;
    const commandMs=control?Date.parse(control.updatedAt):NaN;
    const fresh=Number.isFinite(receivedMs)&&receivedMs<=Date.now()+30000&&(Date.now()-receivedMs)<=90000;
    const acknowledged=!!control&&fresh&&Number.isFinite(commandMs)&&receivedMs>=commandMs&&
      typeof heartbeat.commandRunning==="boolean"&&heartbeat.commandRunning===control.running;
    return json({status:"OK",running:control?.running===true,updatedAt:control?.updatedAt||null,
      eaRunning:typeof heartbeat?.commandRunning==="boolean"?heartbeat.commandRunning:null,
      acknowledged,heartbeatReceivedAt:heartbeat?.receivedAt||null,accountMode:heartbeat?.accountMode||"UNKNOWN",
      terminalConnected:heartbeat?.terminalConnected===true});
  }

  if(url.pathname==="/mt5/commands/next"&&request.method==="GET"){
    if(!env.MT5_COMMANDS)return json({error:"Atomic command queue is not configured"},503);
    const stub=env.MT5_COMMANDS.get(env.MT5_COMMANDS.idFromName("active-terminal"));
    return stub.fetch("https://queue/next");
  }
  if(url.pathname==="/mt5/commands/ack"&&request.method==="POST"){
    if(!env.MT5_COMMANDS)return json({error:"Atomic command queue is not configured"},503);
    const raw=await request.text();if(new TextEncoder().encode(raw).length>4096)return json({error:"Payload too large"},413);
    let body;try{body=JSON.parse(raw);}catch{return json({error:"Invalid JSON"},400);}
    if(!validText(body?.commandId,80)||!["EXECUTED","REJECTED","FAILED"].includes(body?.status)||
      (body.message!==undefined&&!validText(body.message,300))||
      (body.ticket!==undefined&&!validText(String(body.ticket),40))||
      (body.retcode!==undefined&&!Number.isInteger(body.retcode)))return json({error:"Invalid command acknowledgement"},400);
    const stub=env.MT5_COMMANDS.get(env.MT5_COMMANDS.idFromName("active-terminal"));
    return stub.fetch("https://queue/ack",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  }
  if(url.pathname.startsWith("/mt5/commands/")&&request.method==="GET"){
    if(!env.MT5_COMMANDS)return json({error:"Atomic command queue is not configured"},503);
    const commandId=decodeURIComponent(url.pathname.slice("/mt5/commands/".length));
    if(!validText(commandId,80)||commandId==="next"||commandId==="ack")return json({error:"Invalid command ID"},400);
    const stub=env.MT5_COMMANDS.get(env.MT5_COMMANDS.idFromName("active-terminal"));
    return stub.fetch("https://queue/status/"+encodeURIComponent(commandId));
  }
  if(url.pathname==="/mt5/commands"&&request.method==="POST"){
    if(!env.MT5_COMMANDS)return json({error:"Atomic command queue is not configured"},503);
    const raw=await request.text();if(new TextEncoder().encode(raw).length>8192)return json({error:"Payload too large"},413);
    let body;try{body=JSON.parse(raw);}catch{return json({error:"Invalid JSON"},400);}
    const config=await env.MT5_HEARTBEATS.get("configuration","json");
    const control=await env.MT5_HEARTBEATS.get("bot-control","json");
    const heartbeat=await env.MT5_HEARTBEATS.get("latest","json");
    const age=heartbeat?Math.floor((Date.now()-Date.parse(heartbeat.receivedAt))/1000):Infinity;
    if(!config||control?.running!==true)return json({error:"Bot is not configured and running"},409);
    if(!heartbeat||!heartbeat.terminalConnected||heartbeat.accountMode!=="DEMO"||
      !Number.isFinite(age)||age<0||age>90)return json({error:"Fresh DEMO terminal heartbeat required"},403);
    const signal=body?.signal;
    const strategy=signal?.strategy,mode=signal?.mode,tf=signal?.timeframe,symbol=signal?.symbol,side=signal?.side;
    const aliases={"1m":"1m","m1":"1m","5m":"5m","m5":"5m","15m":"15m","m15":"15m","30m":"30m","m30":"30m","1h":"1h","h1":"1h"};
    const timeframe=aliases[String(tf||"").toLowerCase()];
    const allowedStrategy=config.strategy==="both"?["apa","smc"]:[config.strategy];
    const allowedFrames=allowedConfigFrames(config.mode,strategy);
    const universe=config.autoDiscoverSymbols?(await env.MT5_HEARTBEATS.get("market-universe","json"))?.symbols||[]:config.symbols;
    const entry=Number(signal?.entry),sl=signal?.sl===null?null:Number(signal?.sl),tp=signal?.tp===null?null:Number(signal?.tp);
    const scalp=config.mode==="scalping"&&strategy==="smc",buy=side==="BUY",sell=side==="SELL";
    if(!allowedStrategy.includes(strategy)||mode!==config.mode||!timeframe||!allowedFrames.includes(timeframe)||
      !Array.isArray(universe)||!universe.includes(symbol)||!["BUY","SELL"].includes(side)||
      !Number.isFinite(entry)||entry<=0||
      (strategy==="apa"&&(mode!=="intraday"||!["5m","15m"].includes(timeframe)))||
      (scalp?(sl!==null||tp!==null):(!Number.isFinite(sl)||!Number.isFinite(tp)||sl<=0||tp<=0||
        (buy&&!(sl<entry&&tp>entry))||(sell&&!(tp<entry&&sl>entry))||
        Math.abs(tp-entry)/Math.abs(entry-sl)<2))){
      return json({error:"Signal does not match the saved strategy, timeframe, symbol or risk rules"},400);
    }
    if(!validText(signal?.signalKey,240))return json({error:"A stable signal key is required for duplicate protection"},400);
    const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(signal.signalKey));
    const commandId="sig-"+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("").slice(0,48);
    const command={commandId,signalKey:signal.signalKey,type:"OPEN_MARKET",symbol,side,strategy,mode,
      timeframe,entry,sl,tp,riskPercent:config.riskPercent,maxOpenTrades:config.maxOpenTrades,
      dailyLossLimitPercent:config.dailyLossLimitPercent,maxConsecutiveLosses:config.maxConsecutiveLosses,
      demoOnly:true,liveLocked:true,createdAt:new Date().toISOString(),
      expiresAt:new Date(Date.now()+(scalp?15000:60000)).toISOString()};
    const stub=env.MT5_COMMANDS.get(env.MT5_COMMANDS.idFromName("active-terminal"));
    return stub.fetch("https://queue/enqueue",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(command)});
  }

  const declaredLength=Number(request.headers.get("Content-Length")||0);
  if(declaredLength>MAX_BODY_BYTES)return json({error:"Payload too large"},413);
  let raw;try{raw=await request.text();}catch{return json({error:"Could not read request body"},400);}
  if(new TextEncoder().encode(raw).length>MAX_BODY_BYTES)return json({error:"Payload too large"},413);
  let body;try{body=JSON.parse(raw);}catch{return json({error:"Invalid JSON"},400);}
  if(url.pathname==="/mt5/control"){
    if(typeof body?.running!=="boolean")return json({error:"A boolean running value is required."},400);
    if(body.running){
      const config=await env.MT5_HEARTBEATS.get("configuration","json");
      const heartbeat=await env.MT5_HEARTBEATS.get("latest","json");
      const age=heartbeat?Math.floor((Date.now()-Date.parse(heartbeat.receivedAt))/1000):Infinity;
      if(!config)return json({error:"Save a valid trading configuration before starting."},409);
      if(!heartbeat||!heartbeat.terminalConnected||!Number.isFinite(age)||age<0||age>90)
        return json({error:"MT5 terminal is not freshly connected. Start is blocked."},409);
      if(heartbeat.accountMode!=="DEMO")
        return json({error:"Demo account not positively confirmed. Start is blocked; live trading remains locked."},403);
    }
    const control={running:body.running,updatedAt:new Date().toISOString(),source:"website",demoOnly:true,liveLocked:true};
    await env.MT5_HEARTBEATS.put("bot-control",JSON.stringify(control),{expirationTtl:CONFIG_TTL_SECONDS});
    return json({accepted:true,status:body.running?"START_REQUESTED":"STOP_REQUESTED",control});
  }
  if(url.pathname==="/mt5/market-data"){
    const symbol=body?.symbol,timeframe=body?.timeframe,bars=body?.candles;
    if(!validText(symbol,32)||!/^[A-Za-z0-9._/ -]+$/.test(symbol)||
      !ALL_MARKET_FRAMES.includes(timeframe)||!Array.isArray(bars)||bars.length<30||bars.length>150||
      !bars.every((c,i)=>c&&Number.isInteger(c.epoch)&&c.epoch>0&&
        Number.isFinite(c.open)&&Number.isFinite(c.high)&&Number.isFinite(c.low)&&Number.isFinite(c.close)&&
        c.high>=Math.max(c.open,c.close,c.low)&&c.low<=Math.min(c.open,c.close,c.high)&&
        (timeframe!=="1d"||(Number.isInteger(c.closeTimestamp)&&c.closeTimestamp>c.epoch))&&
        (c.closeTimestamp===undefined||Number.isInteger(c.closeTimestamp)&&c.closeTimestamp>c.epoch)&&
        (i===0||c.epoch>bars[i-1].epoch)&&
        (i===0||bars[i-1].closeTimestamp===undefined||bars[i-1].closeTimestamp===c.epoch))){
      return json({error:"Invalid market-data packet. Need 30–150 ordered OHLC candles; D1 requires valid closeTimestamp metadata and supplied boundaries must meet the next candle open."},400);
    }
    const packet={symbol,timeframe,candles:bars.slice(-150),receivedAt:new Date().toISOString(),source:"MT5"};
    await env.MT5_HEARTBEATS.put("market:"+encodeURIComponent(symbol)+"|"+timeframe,JSON.stringify(packet),{expirationTtl:MARKET_DATA_TTL_SECONDS});
    return json({accepted:true,status:"MARKET_DATA_SAVED",symbol,timeframe,candleCount:packet.candles.length,receivedAt:packet.receivedAt});
  }
  if(url.pathname==="/mt5/symbols"){
    const symbols=body?.symbols;
    if(!Array.isArray(symbols)||symbols.length<1||symbols.length>500||
      !symbols.every(s=>validText(s,32)&&/^[A-Za-z0-9._/ -]+$/.test(s)))
      return json({error:"Invalid Market Watch universe. Send 1–500 valid MT5 symbols."},400);
    const universe={symbols:Array.from(new Set(symbols)),receivedAt:new Date().toISOString(),source:"MT5_MARKET_WATCH"};
    await env.MT5_HEARTBEATS.put("market-universe",JSON.stringify(universe),{expirationTtl:300});
    return json({accepted:true,status:"SYMBOL_UNIVERSE_SAVED",symbolCount:universe.symbols.length,receivedAt:universe.receivedAt});
  }
  if(url.pathname==="/mt5/config"){
    const validated=validateConfig(body);
    if(!validated.ok)return json({error:validated.error},400);
    await env.MT5_HEARTBEATS.put("configuration",JSON.stringify(validated.value),{expirationTtl:CONFIG_TTL_SECONDS});
    return json({accepted:true,status:"CONFIG_SAVED",configuration:validated.value});
  }
  if(!body||body.service!=="SMC Sniper Pro APA"||!validText(body.agentVersion,20)||
    typeof body.terminalConnected!=="boolean"||typeof body.tradeAllowed!=="boolean"||
    typeof body.commandRunning!=="boolean"||
    !validText(body.brokerCompany,120)||!validText(body.server,120)||
    !["DEMO","REAL","CONTEST","UNKNOWN"].includes(body.accountMode)||
    !Number.isInteger(body.terminalBuild)||body.terminalBuild<1||body.terminalBuild>1000000)
    return json({error:"Invalid heartbeat fields"},400);
  const receivedAt=new Date().toISOString();
  const heartbeat={service:"SMC Sniper Pro APA",agentVersion:body.agentVersion,
    terminalConnected:body.terminalConnected,tradeAllowed:body.tradeAllowed,commandRunning:body.commandRunning,
    brokerCompany:body.brokerCompany,server:body.server,accountMode:body.accountMode,terminalBuild:body.terminalBuild,receivedAt};
  const key=await terminalKey(body.brokerCompany,body.server);
  await Promise.all([env.MT5_HEARTBEATS.put(key,JSON.stringify(heartbeat),{expirationTtl:HEARTBEAT_TTL_SECONDS}),
    env.MT5_HEARTBEATS.put("latest",JSON.stringify(heartbeat),{expirationTtl:HEARTBEAT_TTL_SECONDS})]);
  return json({accepted:true,status:body.terminalConnected?"CONNECTED":"TERMINAL_DISCONNECTED",
    brokerCompany:heartbeat.brokerCompany,server:heartbeat.server,receivedAt});
 }
};

// Durable Object queue serializes enqueues, dispatch leases and acknowledgements.
export class MT5CommandQueue {
  constructor(state,env){this.state=state;this.env=env;}
  async fetch(request){
    const url=new URL(request.url),now=Date.now();
    let commands=await this.state.storage.get("commands")||[];
    for(const item of commands)if(["PENDING","DISPATCHED"].includes(item.status)&&Date.parse(item.expiresAt)<=now)item.status="EXPIRED";
    if(url.pathname==="/enqueue"&&request.method==="POST"){
      const command=await request.json();
      const createdMs=Date.parse(command?.createdAt),expiresMs=Date.parse(command?.expiresAt);
      const scalp=command?.mode==="scalping"&&command?.strategy==="smc";
      const allowedFrames=command?.strategy==="apa"?["5m","15m"]:
        command?.mode==="scalping"?["1m","5m"]:["1m","5m","15m","30m","1h"];
      const buy=command?.side==="BUY",sell=command?.side==="SELL";
      const entry=command?.entry,sl=command?.sl,tp=command?.tp;
      const validRisk=scalp?(sl===null&&tp===null):
        (Number.isFinite(sl)&&Number.isFinite(tp)&&sl>0&&tp>0&&entry>0&&
          (buy&&sl<entry&&tp>entry||sell&&tp<entry&&sl>entry)&&
          Math.abs(tp-entry)/Math.abs(entry-sl)>=2);
      if(!command||!/^sig-[a-f0-9]{48}$/.test(command.commandId||"")||
        !validText(command.signalKey,240)||command.type!=="OPEN_MARKET"||
        !validText(command.symbol,32)||!/^[A-Za-z0-9._/ -]+$/.test(command.symbol)||
        !["apa","smc"].includes(command.strategy)||!["scalping","intraday"].includes(command.mode)||
        (command.strategy==="apa"&&command.mode!=="intraday")||
        !allowedFrames.includes(command.timeframe)||!["BUY","SELL"].includes(command.side)||
        !Number.isFinite(entry)||entry<=0||!validRisk||
        !Number.isFinite(command.riskPercent)||command.riskPercent<0.01||command.riskPercent>5||
        !Number.isInteger(command.maxOpenTrades)||command.maxOpenTrades<1||command.maxOpenTrades>10||
        !Number.isFinite(command.dailyLossLimitPercent)||command.dailyLossLimitPercent<0.1||command.dailyLossLimitPercent>10||
        !Number.isInteger(command.maxConsecutiveLosses)||command.maxConsecutiveLosses<1||command.maxConsecutiveLosses>10||
        command.demoOnly!==true||command.liveLocked!==true||
        !Number.isFinite(createdMs)||createdMs>now+30000||now-createdMs>120000||
        !Number.isFinite(expiresMs)||expiresMs<=now||expiresMs>now+120000)
        return json({error:"Invalid, unsafe or expired command"},400);
      const existing=commands.find(x=>x.commandId===command.commandId);
      if(existing)return json({accepted:true,duplicate:true,commandId:existing.commandId,status:existing.status});
      // Keep duplicate/opposing protection inside one engine only.
      // APA and SMC remain independent signal engines in BOTH mode.
      const opposing=commands.find(x=>
        ["PENDING","DISPATCHED"].includes(x.status)&&
        x.strategy===command.strategy&&
        String(x.symbol).toUpperCase()===String(command.symbol).toUpperCase()&&
        x.mode===command.mode&&x.side!==command.side);
      if(opposing)return json({error:"Opposing signal blocked: this strategy already has an active command for this symbol",
        conflictCommandId:opposing.commandId,conflictStrategy:opposing.strategy,
        conflictTimeframe:opposing.timeframe},409);
      if(commands.filter(x=>["PENDING","DISPATCHED"].includes(x.status)).length>=100)
        return json({error:"Command queue is full"},429);
      commands.push({...command,status:"PENDING",attempts:0,leaseUntil:0});
      commands=commands.slice(-300);await this.state.storage.put("commands",commands);
      return json({accepted:true,commandId:command.commandId,status:"QUEUED"},202);
    }
    if(url.pathname==="/next"&&request.method==="GET"){
      for(const item of commands)if(["PENDING","DISPATCHED"].includes(item.status)&&Date.parse(item.expiresAt)<=now)item.status="EXPIRED";
      const item=commands.find(x=>x.status==="PENDING"||(x.status==="DISPATCHED"&&x.leaseUntil<=now));
      if(!item){await this.state.storage.put("commands",commands);return json({status:"EMPTY"});}
      item.status="DISPATCHED";item.attempts+=1;item.leaseUntil=now+30000;
      await this.state.storage.put("commands",commands);
      return json({status:"COMMAND",command:item});
    }
    if(url.pathname==="/ack"&&request.method==="POST"){
      const body=await request.json(),item=commands.find(x=>x.commandId===body?.commandId);
      if(!item){await this.state.storage.put("commands",commands);return json({error:"Unknown command ID"},404);}
      if(item.status==="EXPIRED"){
        await this.state.storage.put("commands",commands);
        return json({error:"Expired commands cannot be acknowledged"},409);
      }
      if(["EXECUTED","REJECTED","FAILED"].includes(item.status))
        return json({accepted:true,duplicate:true,commandId:item.commandId,status:item.status});
      if(!["EXECUTED","REJECTED","FAILED"].includes(body.status))return json({error:"Invalid acknowledgement status"},400);
      item.status=body.status;item.acknowledgedAt=new Date().toISOString();
      item.message=typeof body.message==="string"?body.message.slice(0,300):"";
      if(body.ticket!==undefined)item.ticket=String(body.ticket).slice(0,40);
      if(Number.isInteger(body.retcode))item.retcode=body.retcode;
      await this.state.storage.put("commands",commands);
      return json({accepted:true,commandId:item.commandId,status:item.status});
    }
    if(url.pathname.startsWith("/status/")&&request.method==="GET"){
      const id=decodeURIComponent(url.pathname.slice("/status/".length)),item=commands.find(x=>x.commandId===id);
      return item?json({commandId:item.commandId,status:item.status,createdAt:item.createdAt,
        acknowledgedAt:item.acknowledgedAt||null,message:item.message||null,ticket:item.ticket||null}):
        json({error:"Command not found"},404);
    }
    return json({error:"Not found"},404);
  }
}
