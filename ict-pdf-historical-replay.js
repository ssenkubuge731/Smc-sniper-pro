/**
 * Historical replay adapter for the PDF-aligned ICT model.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 * Evaluates each prefix using only context snapshots published by that close.
 */
"use strict";
const { evaluateICTPdfModel } = require("./ict-pdf-model");
const { simulateICTTrades } = require("./ict-trade-simulator");
const { buildICTHTFContextSnapshots } = require("./ict-htf-context-builder");
const { IncrementalICTObservationEngine } = require("./ict-incremental-observation-engine");

const TIMEFRAME_MINUTES = Object.freeze({ M1: 1, M5: 5, M15: 15, M30: 30, H1: 60 });
function evaluationStepBars(timeframe, intervalMinutes) {
  const minutes = TIMEFRAME_MINUTES[timeframe];
  if (!minutes || !Number.isInteger(intervalMinutes) || intervalMinutes < 1) return null;
  return Math.max(1, Math.floor(intervalMinutes / minutes));
}

function resolveContextSnapshots(input) {
  if (Array.isArray(input.contextSnapshots) && input.contextSnapshots.length) {
    return { ok:true, snapshots:input.contextSnapshots, source:"SUPPLIED_TIMESTAMPED_CONTEXT" };
  }
  if (Array.isArray(input.htfCandles) && input.htfContextConfig) {
    const built=buildICTHTFContextSnapshots({
      candles:input.htfCandles,
      lookback:input.htfContextConfig.lookback,
      liquidityTolerance:input.htfContextConfig.liquidityTolerance,
      maximumContextAgeBars:input.htfContextConfig.maximumContextAgeBars,
      timeframe:input.htfTimeframe || "HTF"
    });
    if (!built.ok) return {ok:false,reason:built.reason};
    if (!built.snapshots.length) return {ok:false,reason:"NO_CAUSAL_HTF_CONTEXT_SNAPSHOTS_GENERATED"};
    return {ok:true,snapshots:built.snapshots,source:"GENERATED_FROM_CLOSED_HTF_CANDLES"};
  }
  return {ok:false,reason:"TIMESTAMPED_HTF_CONTEXT_SNAPSHOTS_OR_HTF_CANDLES_REQUIRED"};
}

function validateInput(input, resolvedContext = null) {
  const { candles, contextSnapshots, config, costs, instrument, mode, timeframe } = input;
  if (!instrument || !mode || !timeframe || !Array.isArray(candles) || candles.length < 9) return "REPLAY_INPUT_INCOMPLETE";
  const resolved=resolvedContext || resolveContextSnapshots(input);
  if (!resolved.ok) return resolved.reason;
  const availableSnapshots=resolved.snapshots;
  if (!config || !costs) return "MODEL_CONFIG_AND_COSTS_REQUIRED";
  for (let i=0;i<candles.length;i++) {
    const c=candles[i];
    if (!c || !Number.isFinite(c.timestamp) || ![c.open,c.high,c.low,c.close].every(Number.isFinite) ||
      c.high < Math.max(c.open,c.close,c.low) || c.low > Math.min(c.open,c.close,c.high)) return "INVALID_REPLAY_CANDLE";
    if (i && c.timestamp <= candles[i-1].timestamp) return "REPLAY_NOT_CHRONOLOGICAL";
  }
  for (let i=0;i<availableSnapshots.length;i++) {
    const s=availableSnapshots[i];
    if (!s || !s.context || !Number.isFinite(Date.parse(s.asOfTimestamp)) ||
      Date.parse(s.asOfTimestamp) !== Date.parse(s.context.asOfTimestamp)) return "INVALID_CONTEXT_SNAPSHOT";
    if (i && Date.parse(s.asOfTimestamp) <= Date.parse(availableSnapshots[i-1].asOfTimestamp)) return "CONTEXT_SNAPSHOTS_NOT_CHRONOLOGICAL";
  }
  const step=evaluationStepBars(timeframe,input.evaluationInterval);
  if (!step) return "EXPLICIT_EVALUATION_INTERVAL_MINUTES_REQUIRED";
  return null;
}

function summarizeReplayDiagnostics(observations, signals = []) {
  const rawReasonCounts = {};
  const reasonEpisodeCounts = {};
  const stageCounts = {
    context: 0, liquiditySweep: 0, mss: 0, displacement: 0, fvg: 0,
    directionAndDraw: 0, premiumDiscount: 0, orderBlock: 0,
    retracement: 0, session: 0, ote: 0, riskReward: 0, confirmed: 0, other: 0
  };
  const episodeStageCounts = { ...stageCounts };
  const stageForReason = (reason) => {
    if (reason === "DRAW_AND_SWEEP_DIRECTION_CONFLICT" || reason === "DRAW_TARGET_NOT_IN_DIRECTION") return "directionAndDraw";
    if (/HTF_CONTEXT|HTF_BIAS|CONTEXT|DRAW_ON_LIQUIDITY/.test(reason)) return "context";
    if (/LIQUIDITY_SWEEP|SWEEP|NO_CONFIRMED_LIQUIDITY/.test(reason)) return "liquiditySweep";
    if (/MSS|STRUCTURE/.test(reason)) return "mss";
    if (/DISPLACEMENT/.test(reason)) return "displacement";
    if (/FVG/.test(reason)) return "fvg";
    if (/DIRECTION|DRAW_/.test(reason)) return "directionAndDraw";
    if (/PREMIUM_DISCOUNT/.test(reason)) return "premiumDiscount";
    if (/ORDER_BLOCK/.test(reason)) return "orderBlock";
    if (/RETRACE/.test(reason)) return "retracement";
    if (/KILL_ZONE|SESSION/.test(reason)) return "session";
    if (/OTE/.test(reason)) return "ote";
    if (/RISK|REWARD|STRUCTURAL/.test(reason)) return "riskReward";
    if (/ICT_PDF_CORE_MODEL_CONFIRMED/.test(reason)) return "confirmed";
    return "other";
  };

  // Replay evaluates overlapping candle prefixes. Consecutive identical WAIT
  // reasons are repeated observations, not independent failed setups.
  let previousReason = null;
  let reasonEpisodeCount = 0;
  for (const item of observations) {
    const reason = item.reason || "UNKNOWN";
    rawReasonCounts[reason] = (rawReasonCounts[reason] || 0) + 1;
    stageCounts[stageForReason(reason)] += 1;
    if (reason !== previousReason) {
      reasonEpisodeCounts[reason] = (reasonEpisodeCounts[reason] || 0) + 1;
      episodeStageCounts[stageForReason(reason)] += 1;
      reasonEpisodeCount += 1;
    }
    previousReason = reason;
  }
  const rankedReasons = Object.entries(reasonEpisodeCounts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([reason, count]) => ({ reason, count }));
  return {
    evaluationCount: observations.length,
    waitCount: observations.filter(x => x.signal === "WAIT").length,
    buyEvaluations: observations.filter(x => x.signal === "BUY").length,
    sellEvaluations: observations.filter(x => x.signal === "SELL").length,
    uniqueWaitReasons: Object.keys(rawReasonCounts).length,
    reasonEpisodeCount,
    topReasons: rankedReasons,
    reasonEpisodeCounts,
    reasonCounts: rawReasonCounts,
    rawEvaluationReasonCounts: rawReasonCounts,
    stageCounts,
    episodeStageCounts,
    signalCount: signals.length,
    diagnosticNote: "Reason episodes count consecutive reason runs; rawEvaluationReasonCounts counts overlapping-prefix evaluations and must not be interpreted as independent setups."
  };
}


function buildTradeDiagnostics(candles, trades, signals, observations = []) {
  if (!Array.isArray(candles) || !Array.isArray(trades) || !Array.isArray(signals)) {
    throw new TypeError("CANDLES_TRADES_AND_SIGNALS_ARRAYS_REQUIRED");
  }
  const signalByIndex = new Map(signals.map(signal => [signal.candleIndex, signal]));
  const observationByIndex = new Map(observations.map(item => [item.candleIndex, item]));
  return trades.map(trade => {
    const signal = signalByIndex.get(trade.signalIndex) || {};
    const start = Math.max(0, trade.entryIndex);
    const end = Math.min(candles.length - 1, trade.exitIndex);
    const path = candles.slice(start, end + 1);
    const long = trade.direction === "BUY";
    const entry = trade.entryFill;
    const favourable = path.length ? (long
      ? Math.max(...path.map(bar => bar.high)) - entry
      : entry - Math.min(...path.map(bar => bar.low))) : 0;
    const adverse = path.length ? (long
      ? entry - Math.min(...path.map(bar => bar.low))
      : Math.max(...path.map(bar => bar.high)) - entry) : 0;
    const stopTargetBothBars = path.filter(bar =>
      long
        ? bar.low <= trade.stopPrice && bar.high >= trade.targetPrice
        : bar.high >= trade.stopPrice && bar.low <= trade.targetPrice
    );
    const exitBar = Number.isInteger(trade.exitIndex) ? candles[trade.exitIndex] : null;
    const exitBarAlsoTouchedBothStopAndTarget = !!exitBar && (long
      ? exitBar.low <= trade.stopPrice && exitBar.high >= trade.targetPrice
      : exitBar.high >= trade.stopPrice && exitBar.low <= trade.targetPrice);
    const observation = observationByIndex.get(trade.signalIndex);
    // Evidence is copied from the successful model result attached to this
    // signal. An observation's latestSequence may belong to another setup.
    const setupSnapshot = signal.setupSnapshot || null;
    const eventTimestamps = signal.eventTimestamps || null;
    const setupEvidenceMatchesSignal = Boolean(setupSnapshot && eventTimestamps &&
      setupSnapshot.sweep?.timestamp === eventTimestamps.sweep &&
      setupSnapshot.mss?.timestamp === eventTimestamps.mss &&
      setupSnapshot.displacement?.timestamp === eventTimestamps.displacement &&
      setupSnapshot.fvg?.timestamp === eventTimestamps.fvg);
    const risk = Number.isFinite(trade.initialRisk) && trade.initialRisk > 0 ? trade.initialRisk : null;
    return {
      direction: trade.direction,
      outcome: trade.outcome,
      signalIndex: trade.signalIndex,
      signalTimestamp: trade.signalTimestamp,
      entryIndex: trade.entryIndex,
      entryTimestamp: trade.entryTimestamp,
      entryFill: trade.entryFill,
      exitIndex: trade.exitIndex,
      exitTimestamp: trade.exitTimestamp,
      exitFill: trade.exitFill,
      minutesHeld: Number.isFinite(trade.entryTimestamp) && Number.isFinite(trade.exitTimestamp)
        ? (trade.exitTimestamp - trade.entryTimestamp) / 60000 : null,
      initialRisk: trade.initialRisk,
      plannedRR: trade.plannedRR,
      realizedR: trade.netR,
      mfePrice: favourable,
      mfeR: risk ? favourable / risk : null,
      maePrice: adverse,
      maeR: risk ? adverse / risk : null,
      bothStopAndTargetTouchedBarCount: stopTargetBothBars.length,
      exitBarAlsoTouchedBothStopAndTarget,
      intrabarPathOrderingKnown: false,
      eventTimestamps,
      setupEvidenceMatchesSignal,
      setupSnapshot
    };
  });
}

function runICTPdfHistoricalReplay(input={}) {
  const resolved=resolveContextSnapshots(input);
  if (!resolved.ok) return {ok:false,reason:resolved.reason,signal:"WAIT"};
  const invalid=validateInput(input,resolved);
  if (invalid) return {ok:false,reason:invalid,signal:"WAIT"};
  const {candles,config,costs,instrument,mode,timeframe}=input;
  const contextSnapshots=resolved.snapshots;
  const stepBars=evaluationStepBars(timeframe,input.evaluationInterval);
  const signals=[], observations=[];
  let contextCursor=0, lastSetupKey=null, processed=0;
  let activeSnapshotIndex=-1, contextTapped=false, tapScanIndex=0;
  const engine = new IncrementalICTObservationEngine(config);

  for(let end=9;end<=candles.length;end+=stepBars) {
    // Feed only newly closed bars; no historical prefix is rescanned by the
    // observation engine and no future candle is exposed to the model gate.
    while(processed < end) {
      engine.append(candles[processed], { snapshot:false });
      processed += 1;
    }
    const now=candles[end-1].timestamp;
    while(contextCursor+1<contextSnapshots.length &&
      Date.parse(contextSnapshots[contextCursor+1].asOfTimestamp)<=now) contextCursor++;
    const snapshot=contextSnapshots[contextCursor];
    if(Date.parse(snapshot.asOfTimestamp)>now) {
      // Do not silently omit early replay bars before the first causal HTF
      // snapshot. Record them as unavailable context, not as a strategy setup.
      observations.push({candleIndex:end-1,timestamp:now,contextAsOf:null,
        signal:"WAIT",reason:"NO_CAUSAL_HTF_CONTEXT_AVAILABLE"});
      continue;
    }

    if(activeSnapshotIndex !== contextCursor) {
      activeSnapshotIndex = contextCursor;
      contextTapped = false;
      const asOf = Date.parse(snapshot.asOfTimestamp);
      while(tapScanIndex < end && candles[tapScanIndex].timestamp <= asOf) tapScanIndex++;
    }
    const target=snapshot.context?.draw?.targetPrice;
    const direction=snapshot.context?.structureBias;
    if (Number.isFinite(target) && (direction === "BUY" || direction === "SELL")) {
      while(tapScanIndex < end) {
        const candle=candles[tapScanIndex++];
        if(direction === "BUY" ? candle.high >= target : candle.low <= target) contextTapped=true;
      }
    } else {
      // Invalid/incomplete context is rejected by the model gate; do not
      // dereference missing fields or waste time scanning for a nonexistent draw.
      tapScanIndex = end;
      contextTapped = false;
    }
    const lifecycle = snapshot.lifecycle || {};
    const invalidatedAt = lifecycle.invalidatedAtTimestamp ? Date.parse(lifecycle.invalidatedAtTimestamp) : null;
    const expiresAt = lifecycle.expiresAtTimestamp ? Date.parse(lifecycle.expiresAtTimestamp) : null;
    const contextLifecycleError = Number.isFinite(invalidatedAt) && now >= invalidatedAt
      ? "HTF_CONTEXT_STRUCTURALLY_INVALIDATED"
      : Number.isFinite(expiresAt) && now >= expiresAt ? "HTF_CONTEXT_EXPIRED" : null;
    const contextAvailabilityError=contextLifecycleError || (contextTapped ? "DRAW_ON_LIQUIDITY_ALREADY_TAPPED" : null);
    const result=contextLifecycleError
      ? { signal:"WAIT", reason:contextLifecycleError }
      : evaluateICTPdfModel({
          instrument,mode,timeframe,candles,endIndex:end,context:snapshot.context,config,
          prevalidated:true,precomputedObservations:engine.snapshot({ compact:true }),
          contextAvailabilityError
        });
    const latestSequence=engine.sequences[engine.sequences.length-1] || null;
    observations.push({candleIndex:end-1,timestamp:now,contextAsOf:snapshot.asOfTimestamp,
      signal:result.signal,reason:result.reason,
      latestSequence:latestSequence ? {
        sweep:latestSequence.sweep ? {direction:latestSequence.sweep.direction,
          level:latestSequence.sweep.level,timestamp:latestSequence.sweep.timestamp,
          index:latestSequence.sweep.index} : null,
        structuralPivot:latestSequence.structuralPivot ? {
          type:latestSequence.structuralPivot.type,price:latestSequence.structuralPivot.price,
          timestamp:latestSequence.structuralPivot.timestamp,
          confirmedAtIndex:latestSequence.structuralPivot.confirmedAtIndex} : null,
        mss:latestSequence.mss,displacement:latestSequence.displacement,fvg:latestSequence.fvg,
        status:latestSequence.status,setupReason:latestSequence.reason
      } : null});
    if(result.signal!=="BUY" && result.signal!=="SELL") continue;
    const e=result.eventTimestamps||{};
    const key=[result.signal,e.sweep,e.mss,e.fvg].join("|");
    if(key===lastSetupKey) continue;
    signals.push({candleIndex:end-1,direction:result.signal,stopPrice:result.stopPrice,
      targetPrice:result.targetPrice,setupKey:key,eventTimestamps:e,
      setupSnapshot:result.setupSnapshot || null});
    lastSetupKey=key;
  }
  const diagnostics = summarizeReplayDiagnostics(observations, signals);
  const simulation=simulateICTTrades({candles,signals,config:costs});
  if(!simulation.ok) return {ok:false,reason:simulation.reason,signal:"WAIT",observations,signals};
  const tradeDiagnostics = buildTradeDiagnostics(candles, simulation.trades, signals, observations);
  const setupTrace = input.includeSetupTrace === true
    ? engine.sequences.map(sequence => ({
        sweep:sequence.sweep ? {direction:sequence.sweep.direction,level:sequence.sweep.level,
          timestamp:sequence.sweep.timestamp,index:sequence.sweep.index} : null,
        structuralPivot:sequence.structuralPivot ? {
          type:sequence.structuralPivot.type,price:sequence.structuralPivot.price,
          timestamp:sequence.structuralPivot.timestamp,
          confirmedAtIndex:sequence.structuralPivot.confirmedAtIndex} : null,
        mss:sequence.mss,displacement:sequence.displacement,fvg:sequence.fvg,
        status:sequence.status,reason:sequence.reason,
        setupLifecycle:sequence.setupLifecycle || null,
        setupInvalidation:sequence.setupInvalidation || null,
        fvgLifecycle:sequence.fvgLifecycle || null
      }))
    : undefined;
  const setupInvalidationStageCounts = (setupTrace || []).reduce((counts, setup) => {
    const stage = setup.setupInvalidation?.invalidationStage;
    if (stage) counts[stage] = (counts[stage] || 0) + 1;
    return counts;
  }, {});
  const unavailableContextEvaluations=observations.filter(x =>
    x.reason === "NO_CAUSAL_HTF_CONTEXT_AVAILABLE").length;
  return {ok:true,signal:"WAIT",reason:"PDF_MODEL_HISTORICAL_REPLAY_COMPLETE",
    instrument,mode,timeframe,data:{candles:candles.length,startTimestamp:candles[0].timestamp,
      endTimestamp:candles[candles.length-1].timestamp,
      contextSnapshots:contextSnapshots.length,contextSource:resolved.source,contextCoverageStart:contextSnapshots[0].asOfTimestamp,
      contextCoverageEnd:contextSnapshots[contextSnapshots.length-1].asOfTimestamp,
      unavailableContextEvaluations},
    evaluationIntervalMinutes:input.evaluationInterval,evaluationIntervalBars:stepBars,observationCount:observations.length,
    signalCount:signals.length,diagnostics,signals,simulation,tradeDiagnostics,
    ...(input.includeObservations === true ? {observations} : {}),
    ...(setupTrace ? {setupTrace, setupInvalidationStageCounts} : {}),
    processing:{mode:"INCREMENTAL_CANDLE_BY_CANDLE",...engine.snapshot({ compact:true }).work}};
}

module.exports={TIMEFRAME_MINUTES,evaluationStepBars,resolveContextSnapshots,validateInput,summarizeReplayDiagnostics,buildTradeDiagnostics,runICTPdfHistoricalReplay};
