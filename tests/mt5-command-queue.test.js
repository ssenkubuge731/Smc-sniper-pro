// Durable Object command-queue regression tests.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

let source = fs.readFileSync("mt5-bridge/worker.js", "utf8")
  .replace("export default {", "const worker = {")
  .replace("export class MT5CommandQueue {", "class MT5CommandQueue {");
source += "\nglobalThis.__exports = { worker, MT5CommandQueue };";
const sandbox = { URL, Request, Response, TextEncoder, Date, JSON, Math, Map, Array, String, Number, Boolean };
vm.runInNewContext(source, sandbox);
const { MT5CommandQueue } = sandbox.__exports;

function makeQueue() {
  const values = new Map();
  const state = { storage: {
    async get(key) { return values.get(key); },
    async put(key, value) { values.set(key, value); }
  }};
  return new MT5CommandQueue(state, {});
}
async function call(queue, path, method, body) {
  const response = await queue.fetch(new Request("https://queue" + path, {
    method, headers: {"Content-Type":"application/json"},
    ...(body === undefined ? {} : {body:JSON.stringify(body)})
  }));
  return { status:response.status, data:await response.json() };
}

(async () => {
  const queue = makeQueue();
  const command = {
    commandId:"sig-"+ "a".repeat(48), signalKey:"EURUSD|smc|intraday|5m|BUY|1000",
    type:"OPEN_MARKET", symbol:"EURUSD", side:"BUY", strategy:"smc",
    mode:"intraday", timeframe:"5m", entry:1.1, sl:1.09, tp:1.12,
    riskPercent:0.5,maxOpenTrades:2,dailyLossLimitPercent:2,maxConsecutiveLosses:3,
    demoOnly:true, liveLocked:true,
    createdAt:new Date().toISOString(),
    expiresAt:new Date(Date.now()+60000).toISOString()
  };

  let result = await call(queue,"/enqueue","POST",command);
  assert.equal(result.status,202);
  assert.equal(result.data.status,"QUEUED");

  result = await call(queue,"/enqueue","POST",command);
  assert.equal(result.status,200);
  assert.equal(result.data.duplicate,true,"same command ID must not enqueue twice");

  // Opposing APA/SMC signals remain independent even on the same symbol.
  const opposite = {...command,commandId:"sig-"+"b".repeat(48),
    signalKey:"EURUSD|apa|intraday|5m|SELL|1001",strategy:"apa",
    mode:"intraday",side:"SELL",timeframe:"5m",
    sl:1.11,tp:1.08,expiresAt:new Date(Date.now()+60000).toISOString()};
  result = await call(queue,"/enqueue","POST",opposite);
  assert.equal(result.status,202,"opposing signal from the other engine is independently queueable");

  // Same-engine opposing entries remain blocked.
  const sameEngineOpposite = {...command,commandId:"sig-"+"c".repeat(48),
    signalKey:"EURUSD|smc|intraday|5m|SELL|1002",side:"SELL",
    sl:1.11,tp:1.08,expiresAt:new Date(Date.now()+60000).toISOString()};
  result = await call(queue,"/enqueue","POST",sameEngineOpposite);
  assert.equal(result.status,409,"opposing signal from the same engine is blocked");
  assert.match(result.data.error,/Opposing signal blocked/);

  result = await call(queue,"/next","GET");
  assert.equal(result.data.status,"COMMAND");
  assert.equal(result.data.command.commandId,command.commandId);
  assert.equal(result.data.command.attempts,1);

  result = await call(queue,"/next","GET");
  assert.equal(result.data.status,"COMMAND","same-direction independent engine command remains dispatchable");
  assert.equal(result.data.command.commandId,opposite.commandId);

  result = await call(queue,"/next","GET");
  assert.equal(result.data.status,"EMPTY","active leases must not be dispatched twice");

  result = await call(queue,"/ack","POST",{
    commandId:command.commandId,status:"EXECUTED",ticket:"123456",message:"Demo fill"
  });
  assert.equal(result.data.accepted,true);
  assert.equal(result.data.status,"EXECUTED");

  result = await call(queue,"/ack","POST",{
    commandId:command.commandId,status:"EXECUTED",ticket:"123456"
  });
  assert.equal(result.data.duplicate,true,"terminal acknowledgement must be idempotent");

  result = await call(queue,"/status/"+command.commandId,"GET");
  assert.equal(result.data.status,"EXECUTED");
  assert.equal(result.data.ticket,"123456");

  const expiredStored = {...command,commandId:"sig-"+"d".repeat(48),status:"EXPIRED"};
  await queue.state.storage.put("commands",[expiredStored]);
  result = await call(queue,"/ack","POST",{commandId:expiredStored.commandId,status:"EXECUTED"});
  assert.equal(result.status,409,"expired commands cannot be acknowledged");

  const invalid = {...command,commandId:"sig-"+"e".repeat(48),demoOnly:false};
  result = await call(queue,"/enqueue","POST",invalid);
  assert.equal(result.status,400,"live-mode commands must be rejected by the queue");

  const expired = {...command,commandId:"sig-"+"f".repeat(48),expiresAt:new Date(Date.now()-1000).toISOString()};
  result = await call(queue,"/enqueue","POST",expired);
  assert.equal(result.status,400,"expired commands must never enter the queue");

  console.log("MT5 command queue regression: updated assertions passed");
})().catch(error => { console.error(error); process.exitCode=1; });
