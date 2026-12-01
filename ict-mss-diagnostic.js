/**
 * ICT MSS diagnostic only: compare confirmation variants without changing detector.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const { findPivots, buildLiquidityPools } = require("./ict-market-data");
const { detectLiquiditySweep, detectMSS } = require("./ict-engine");

function diagnoseMSS(candles, config = {}) {
  const lookback = config.swingLookback ?? 3;
  const tolerance = config.liquidityTolerance ?? 0.5;
  const lagWindows = config.lagWindowsBars ?? [5, 15, 30, 60, 120, 240, 1440];
  if (!Array.isArray(candles) || !Number.isInteger(lookback) || lookback < 1 ||
      candles.length < lookback * 2 + 2 || !Number.isFinite(tolerance) || tolerance < 0 ||
      !Array.isArray(lagWindows) || lagWindows.some(n => !Number.isInteger(n) || n < 1)) {
    return { ok: false, reason: "INVALID_DIAGNOSTIC_INPUT", events: [] };
  }
  const pivots = findPivots(candles, lookback);
  const pools = buildLiquidityPools(pivots, tolerance);
  const events = [];
  for (let i = 0; i < candles.length; i++) {
    const poolsAvailable = pools.filter(p => p.confirmedAtIndex < i);
    const hits = poolsAvailable.filter(p => detectLiquiditySweep(candles[i], p.price, p.type === "LOW" ? "BUY" : "SELL"));
    if (!hits.length) continue;
    if (hits.length > 1) {
      events.push({ id: i, timestamp: candles[i].timestamp, sweepIndex: i, ambiguous: true, sweepPoolCount: hits.length, alternatives: {} });
      continue;
    }
    const pool = hits[0], direction = pool.type === "LOW" ? "BUY" : "SELL";
    const opposite = direction === "BUY" ? "HIGH" : "LOW";
    const confirmedBefore = pivots.filter(p => p.type === opposite && p.confirmedAtIndex < i);
    const selected = confirmedBefore.slice().sort((a,b)=>b.confirmedAtIndex-a.confirmedAtIndex)[0] || null;
    const candidates = confirmedBefore.slice().sort((a,b)=>b.index-a.index);
    const altPivots = {
      latestConfirmed: selected,
      nearestPivotByOccurrence: candidates[0] || null,
      oldestConfirmed: confirmedBefore.slice().sort((a,b)=>a.confirmedAtIndex-b.confirmedAtIndex)[0] || null
    };
    const evaluate = pivot => {
      if (!pivot) return { pivot: null, strictCloseMSSIndex: null, sameCandleCloseCross: false, wickBreakAfterSweepIndex: null };
      let strict = null, wick = null;
      const prior = candles[i-1];
      const same = !!prior && (direction === "BUY" ? prior.close <= pivot.price && candles[i].close > pivot.price : prior.close >= pivot.price && candles[i].close < pivot.price);
      for (let j=i+1;j<candles.length;j++) {
        if (!strict && detectMSS(candles[j-1],candles[j],pivot.price,direction)) strict=j;
        if (!wick && (direction==="BUY" ? candles[j].high > pivot.price : candles[j].low < pivot.price)) wick=j;
      }
      return { pivot: { index:pivot.index, confirmedAtIndex:pivot.confirmedAtIndex, timestamp:pivot.timestamp, price:pivot.price }, strictCloseMSSIndex: strict, sameCandleCloseCross: same, wickBreakAfterSweepIndex: wick };
    };
    const result=evaluate(selected);
    events.push({ id:i, timestamp:candles[i].timestamp, sweepIndex:i, ambiguous:false, direction, pool:{level:pool.price,label:pool.label,members:pool.members,confirmedAtIndex:pool.confirmedAtIndex}, structuralPivot:result.pivot, alternatives:{sameCandleCloseCross:result.sameCandleCloseCross, strictCloseMSSIndex:result.strictCloseMSSIndex, strictLagBars:result.strictCloseMSSIndex===null?null:result.strictCloseMSSIndex-i, wickBreakAfterSweepIndex:result.wickBreakAfterSweepIndex, wickLagBars:result.wickBreakAfterSweepIndex===null?null:result.wickBreakAfterSweepIndex-i, alternatePivotSelections:Object.fromEntries(Object.entries(altPivots).map(([k,p])=>[k,evaluate(p)]))} });
  }
  const unique = events.filter(e=>!e.ambiguous);
  const count=(pred)=>unique.filter(pred).length;
  const lags=unique.map(e=>e.alternatives.strictLagBars).filter(Number.isFinite).sort((a,b)=>a-b);
  const lagStats={min:lags.length?lags[0]:null,median:lags.length?lags[Math.floor(lags.length/2)]:null,p75:lags.length?lags[Math.floor(lags.length*.75)]:null,p90:lags.length?lags[Math.floor(lags.length*.9)]:null,p95:lags.length?lags[Math.floor(lags.length*.95)]:null,p99:lags.length?lags[Math.floor(lags.length*.99)]:null,max:lags.length?lags[lags.length-1]:null};
  const strictFound=count(e=>e.alternatives.strictCloseMSSIndex!==null);
  return { ok:true, candleCount:candles.length, pivotCount:pivots.length, liquidityPoolCount:pools.length,
    uniqueSweepCandleEvents:events.length, ambiguousSweepEvents:events.filter(e=>e.ambiguous).length, nonAmbiguousSweepCandleEvents:unique.length,
    metrics:{ strictCloseMSSFound:strictFound, strictCloseMSSWithinLagWindows:Object.fromEntries(lagWindows.map(w=>[w, count(e=>Number.isFinite(e.alternatives.strictLagBars)&&e.alternatives.strictLagBars<=w)])), strictMSSLagBars:lagStats,
      sameCandleCloseCrossCandidates:count(e=>e.alternatives.sameCandleCloseCross), laterWickBreakCandidates:count(e=>e.alternatives.wickBreakAfterSweepIndex!==null),
      alternativeOldestPivotMSSFound:count(e=>e.alternatives.alternatePivotSelections.oldestConfirmed.strictCloseMSSIndex!==null),
      alternativeOldestPivotSameCandleCandidates:count(e=>e.alternatives.alternatePivotSelections.oldestConfirmed.sameCandleCloseCross),
      caveat:"Sweep counts are candle events, not deduplicated liquidity-pool episodes. MSS candidates may be far later than the sweep; lag windows expose this association risk. These alternatives are diagnostic only."}, events };
}
module.exports={diagnoseMSS};
