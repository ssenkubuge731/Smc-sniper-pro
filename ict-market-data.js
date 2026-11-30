/**
 * ICT raw-candle observation pipeline — review draft.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 *
 * Derives candidate ICT structure from chronological OHLC candles. This is
 * deliberately an observation layer: it does not choose owner-specific
 * swing/session/OTE rules or emit trade signals.
 */
"use strict";

const { validCandle, detectFVG, detectLiquiditySweep, detectMSS, detectDisplacement } = require("./ict-engine");

const MODE_TIMEFRAMES = Object.freeze({
  scalping: ["M1", "M5"],
  intraday: ["M1", "M5", "M15", "M30", "H1"]
});

function validSeries(candles) {
  return Array.isArray(candles) && candles.length >= 5 &&
    candles.every((c) => validCandle(c) && Number.isFinite(c.timestamp));
}

/** Confirmed pivots use an explicit symmetric left/right lookback. */
function findPivots(candles, lookback) {
  if (!Number.isInteger(lookback) || lookback < 1 || candles.length < lookback * 2 + 1) return [];
  const pivots = [];
  for (let i = lookback; i < candles.length - lookback; i += 1) {
    const left = candles.slice(i - lookback, i);
    const right = candles.slice(i + 1, i + lookback + 1);
    const high = candles[i].high;
    const low = candles[i].low;
    const isHigh = left.every((c) => high > c.high) && right.every((c) => high > c.high);
    const isLow = left.every((c) => low < c.low) && right.every((c) => low < c.low);
    if (isHigh) pivots.push({ type: "HIGH", price: high, timestamp: candles[i].timestamp, index: i });
    if (isLow) pivots.push({ type: "LOW", price: low, timestamp: candles[i].timestamp, index: i });
  }
  return pivots;
}

/** Cluster pivot prices only when the caller supplies a positive tolerance. */
function buildLiquidityPools(pivots, tolerance) {
  if (!Array.isArray(pivots) || !Number.isFinite(tolerance) || tolerance < 0) return [];
  const pools = [];
  for (const pivot of pivots) {
    const match = pools.find((pool) => pool.type === pivot.type &&
      Math.abs(pool.price - pivot.price) <= tolerance);
    if (match) {
      match.members += 1;
      match.price = (match.price * (match.members - 1) + pivot.price) / match.members;
      match.timestamps.push(pivot.timestamp);
    } else {
      pools.push({ type: pivot.type, price: pivot.price, members: 1, timestamps: [pivot.timestamp] });
    }
  }
  return pools.filter((pool) => pool.members >= 2).map((pool) => ({
    ...pool,
    label: pool.type === "HIGH" ? "BUY_SIDE_LIQUIDITY" : "SELL_SIDE_LIQUIDITY"
  }));
}

/**
 * Analyze one instrument/timeframe. Required detector parameters are explicit;
 * unresolved or malformed parameters return WAIT with no inferred defaults.
 */
function analyzeICTCandles(input = {}) {
  const { instrument, mode, timeframe, candles, config = {} } = input;
  if (!MODE_TIMEFRAMES[mode]) return { strategy: "ICT", signal: "WAIT", reason: "UNSUPPORTED_MODE" };
  if (!MODE_TIMEFRAMES[mode].includes(timeframe)) return { strategy: "ICT", signal: "WAIT", reason: "TIMEFRAME_NOT_ALLOWED" };
  if (!instrument) return { strategy: "ICT", signal: "WAIT", reason: "MISSING_INSTRUMENT" };
  const required = ["swingLookback", "liquidityTolerance", "displacementBodyRatio", "minimumDisplacementRange"];
  const missingConfig = required.filter((key) => config[key] === undefined || config[key] === null);
  if (missingConfig.length) return { strategy: "ICT", signal: "WAIT", reason: "DETECTOR_CONFIG_REQUIRED", missingConfig };
  if (!Number.isInteger(config.swingLookback) || config.swingLookback < 1 ||
      !Number.isFinite(config.liquidityTolerance) || config.liquidityTolerance < 0 ||
      !Number.isFinite(config.displacementBodyRatio) || config.displacementBodyRatio <= 0 ||
      config.displacementBodyRatio > 1 ||
      !Number.isFinite(config.minimumDisplacementRange) || config.minimumDisplacementRange < 0) {
    return { strategy: "ICT", signal: "WAIT", reason: "INVALID_DETECTOR_CONFIG" };
  }
  if (!validSeries(candles)) return { strategy: "ICT", signal: "WAIT", reason: "INVALID_CANDLE_SERIES" };
  for (let i = 1; i < candles.length; i += 1) {
    if (candles[i].timestamp <= candles[i - 1].timestamp) {
      return { strategy: "ICT", signal: "WAIT", reason: "CANDLES_NOT_CHRONOLOGICAL" };
    }
  }

  const pivots = findPivots(candles, config.swingLookback);
  const pools = buildLiquidityPools(pivots, config.liquidityTolerance);
  const latest = candles[candles.length - 1];
  const sweepCandidates = [];
  for (const pool of pools) {
    const direction = pool.type === "LOW" ? "BUY" : "SELL";
    if (detectLiquiditySweep(latest, pool.price, direction)) {
      sweepCandidates.push({ direction, level: pool.price, type: pool.label, timestamp: latest.timestamp });
    }
  }
  const sweep = sweepCandidates.length === 1 ? sweepCandidates[0] : null;
  const ambiguousSweep = sweepCandidates.length > 1;

  let mss = null;
  let displacement = null;
  let fvg = null;
  if (sweep && candles.length >= 2) {
    const priorPivots = pivots.filter((p) => p.index < candles.length - 1 &&
      p.type === (sweep.direction === "BUY" ? "HIGH" : "LOW"));
    const swing = priorPivots[priorPivots.length - 1];
    const previous = candles[candles.length - 2];
    if (swing && detectMSS(previous, latest, swing.price, sweep.direction)) {
      mss = { direction: sweep.direction, level: swing.price, timestamp: latest.timestamp };
      if (detectDisplacement(latest, sweep.direction, config.displacementBodyRatio, config.minimumDisplacementRange)) {
        displacement = { direction: sweep.direction, timestamp: latest.timestamp };
        fvg = detectFVG(candles.slice(-3));
        if (fvg && fvg.direction !== sweep.direction) fvg = null;
      }
    }
  }

  const observations = {
    confirmedPivots: pivots,
    liquidityPools: pools,
    sweep,
    mss,
    displacement,
    fvg
  };
  const reason = ambiguousSweep ? "AMBIGUOUS_MULTIPLE_SWEEPS" :
    !sweep ? "NO_CONFIRMED_LIQUIDITY_SWEEP" :
    !mss ? "WAITING_FOR_MSS" :
    !displacement ? "WAITING_FOR_DISPLACEMENT" :
    !fvg ? "WAITING_FOR_DIRECTIONAL_FVG" : "ICT_CANDIDATE_OBSERVED_NOT_ENTRY";
  return { strategy: "ICT", signal: "WAIT", reason, instrument, mode, timeframe, observations };
}

module.exports = { validSeries, findPivots, buildLiquidityPools, analyzeICTCandles };
