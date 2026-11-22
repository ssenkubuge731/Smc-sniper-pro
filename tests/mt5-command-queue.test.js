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
    commandId:"sig-regression-001", signalKey:"EURUSD|smc|scalping|5m|BUY|1000",
    type:"OPEN_MARKET", symbol:"EURUSD", side:"BUY", strategy:"smc",
    mode:"intraday", timeframe:"5m", entry:1.1, sl:1.09, tp:1.12,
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

  // Opposing APA/SMC signals for the same symbol and mode must not coexist.
  const opposite = {...command,commandId:"sig-opposite-002",
    signalKey:"EURUSD|apa|intraday|5m|SELL|1001",strategy:"apa",
    mode:"intraday",side:"SELL",timeframe:"5m",
    sl:1.11,tp:1.08,expiresAt:new Date(Date.now()+60000).toISOString()};
  result = await call(queue,"/enqueue","POST",opposite);
  assert.equal(result.status,409,"opposing strategy signal for the same symbol is blocked");
  assert.match(result.data.error,/Opposing signal blocked/);

  // Same-direction entries from the other engine remain separately eligible.
  const sameSide = {...opposite,commandId:"sig-same-side-003",side:"BUY",
    signalKey:"EURUSD|apa|intraday|5m|BUY|1002"};
  result = await call(queue,"/enqueue","POST",sameSide);
  assert.equal(result.status,202,"same-direction signal from another engine can be queued independently");

  result = await call(queue,"/next","GET");
  assert.equal(result.data.status,"COMMAND");
  assert.equal(result.data.command.commandId,command.commandId);
  assert.equal(result.data.command.attempts,1);

  result = await call(queue,"/next","GET");
  assert.equal(result.data.status,"COMMAND","same-direction independent engine command remains dispatchable");
  assert.equal(result.data.command.commandId,sameSide.commandId);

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

  const invalid = {...command,commandId:"bad-flags",demoOnly:false};
  result = await call(queue,"/enqueue","POST",invalid);
  assert.equal(result.status,400,"live-mode commands must be rejected by the queue");

  const expired = {...command,commandId:"expired",expiresAt:new Date(Date.now()-1000).toISOString()};
  result = await call(queue,"/enqueue","POST",expired);
  assert.equal(result.status,400,"expired commands must never enter the queue");

  console.log("MT5 command queue regression: 14 assertions passed");
})().catch(error => { console.error(error); process.exitCode=1; });
