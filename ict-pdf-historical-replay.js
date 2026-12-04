/**
 * Historical replay adapter for the PDF-aligned ICT model.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 * Evaluates each prefix using only context snapshots published by that close.
 */
"use strict";
const { evaluateICTPdfModel } = require("./ict-pdf-model");
const { simulateICTTrades } = require("./ict-trade-simulator");

function validateInput(input) {
  const { candles, contextSnapshots, config, costs, instrument, mode, timeframe } = input;
  if (!instrument || !mode || !timeframe || !Array.isArray(candles) || candles.length < 9) return "REPLAY_INPUT_INCOMPLETE";
  if (!Array.isArray(contextSnapshots) || !contextSnapshots.length) return "TIMESTAMPED_HTF_CONTEXT_SNAPSHOTS_REQUIRED";
  if (!config || !costs) return "MODEL_CONFIG_AND_COSTS_REQUIRED";
  for (let i=0;i<candles.length;i++) {
    const c=candles[i];
    if (!c || !Number.isFinite(c.timestamp) || ![c.open,c.high,c.low,c.close].every(Number.isFinite) ||
      c.high < Math.max(c.open,c.close,c.low) || c.low > Math.min(c.open,c.close,c.high)) return "INVALID_REPLAY_CANDLE";
    if (i && c.timestamp <= candles[i-1].timestamp) return "REPLAY_NOT_CHRONOLOGICAL";
  }
  for (let i=0;i<contextSnapshots.length;i++) {
    const s=contextSnapshots[i];
    if (!s || !s.context || !Number.isFinite(Date.parse(s.asOfTimestamp)) ||
      Date.parse(s.asOfTimestamp) !== Date.parse(s.context.asOfTimestamp)) return "INVALID_CONTEXT_SNAPSHOT";
    if (i && Date.parse(s.asOfTimestamp) <= Date.parse(contextSnapshots[i-1].asOfTimestamp)) return "CONTEXT_SNAPSHOTS_NOT_CHRONOLOGICAL";
  }
  const step=input.evaluationInterval;
  if (!Number.isInteger(step) || step < 1) return "EXPLICIT_EVALUATION_INTERVAL_REQUIRED";
  return null;
}

function runICTPdfHistoricalReplay(input={}) {
  const invalid=validateInput(input);
  if (invalid) return {ok:false,reason:invalid,signal:"WAIT"};
  const {candles,contextSnapshots,config,costs,instrument,mode,timeframe}=input;
  const signals=[], observations=[];
  let contextCursor=0, lastSetupKey=null;
  for(let end=9;end<=candles.length;end+=input.evaluationInterval) {
    const prefix=candles.slice(0,end), now=prefix[prefix.length-1].timestamp;
    while(contextCursor+1<contextSnapshots.length &&
      Date.parse(contextSnapshots[contextCursor+1].asOfTimestamp)<=now) contextCursor++;
    const snapshot=contextSnapshots[contextCursor];
    if(Date.parse(snapshot.asOfTimestamp)>now) continue;
    const result=evaluateICTPdfModel({instrument,mode,timeframe,candles:prefix,context:snapshot.context,config});
    observations.push({candleIndex:end-1,timestamp:now,contextAsOf:snapshot.asOfTimestamp,
      signal:result.signal,reason:result.reason});
    if(result.signal!=="BUY" && result.signal!=="SELL") continue;
    const e=result.eventTimestamps||{};
    const key=[result.signal,e.sweep,e.mss,e.fvg].join("|");
    if(key===lastSetupKey) continue;
    signals.push({candleIndex:end-1,direction:result.signal,stopPrice:result.stopPrice,
      targetPrice:result.targetPrice,setupKey:key});
    lastSetupKey=key;
  }
  const simulation=simulateICTTrades({candles,signals,config:costs});
  if(!simulation.ok) return {ok:false,reason:simulation.reason,signal:"WAIT",observations,signals};
  return {ok:true,signal:"WAIT",reason:"PDF_MODEL_HISTORICAL_REPLAY_COMPLETE",
    instrument,mode,timeframe,data:{candles:candles.length,startTimestamp:candles[0].timestamp,
      endTimestamp:candles[candles.length-1].timestamp,
      contextSnapshots:contextSnapshots.length,contextCoverageStart:contextSnapshots[0].asOfTimestamp,
      contextCoverageEnd:contextSnapshots[contextSnapshots.length-1].asOfTimestamp},
    evaluationInterval:input.evaluationInterval,observationCount:observations.length,
    signalCount:signals.length,observations,signals,simulation};
}

module.exports={validateInput,runICTPdfHistoricalReplay};
