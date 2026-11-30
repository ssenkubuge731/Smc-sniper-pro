"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const html=fs.readFileSync("index.html","utf8");
const app=fs.readFileSync("app.js","utf8");
const engine=fs.readFileSync("crt-engine.js","utf8");
const ltf=fs.readFileSync("crt-ltf-detector.js","utf8");
const adapter=fs.readFileSync("crt-market-adapter.js","utf8");
assert.match(html,/id="crtEnabled"/);
assert.match(html,/id="crtModel"/);
assert.match(html,/id="crtSignalResult"/);
const engineTag=html.indexOf('src="./crt-engine.js');
const ltfTag=html.indexOf('src="./crt-ltf-detector.js');
const adapterTag=html.indexOf('src="./crt-market-adapter.js');
const appTag=html.indexOf('src="./app.js');
assert.ok(engineTag>=0&&engineTag<ltfTag&&ltfTag<adapterTag&&adapterTag<appTag,"CRT browser scripts load in dependency order before app.js");
assert.match(engine,/globalThis\.CRTSignalEngine/);
assert.match(ltf,/globalThis\.CRTLtfDetector/);
assert.match(adapter,/globalThis\.CRTMarketAdapter/);
assert.match(app,/function completedCrtCandles/);
assert.match(app,/c\.epoch\+seconds<=now/,"only market-time completed candles reach CRT");
assert.match(app,/selected\.length!==1/,"CRT result requires one explicit selected symbol");
assert.match(app,/minimumDisplacementBodyRatio:ratio/);
assert.match(app,/DEMO ANALYSIS ONLY • NO ORDER EXECUTION/);
assert.match(html,/DEMO MODE/);
assert.match(app,/LIVE TRADING LOCKED/);
// Execute the three production scripts in a browser-like context with no CommonJS module.
const browserContext=vm.createContext({console,Intl,Date});
for(const file of ["crt-engine.js","crt-ltf-detector.js","crt-market-adapter.js"]){
  vm.runInContext(fs.readFileSync(file,"utf8"),browserContext,{filename:file});
}
assert.equal(typeof browserContext.CRTSignalEngine.validateCRTTimeframePair,"function");
assert.equal(typeof browserContext.CRTLtfDetector.detectCRTLtfEvidence,"function");
assert.equal(typeof browserContext.CRTMarketAdapter.evaluateCRTFromCandles,"function");
assert.equal(browserContext.CRTSignalEngine.validateCRTTimeframePair("SCALPING","M15","M1").valid,true);
assert.equal(browserContext.CRTSignalEngine.validateCRTTimeframePair("SWING","D1","H4").valid,false);
console.log("CRT browser integration runtime and safety tests passed");
