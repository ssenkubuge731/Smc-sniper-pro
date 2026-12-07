/**
 * ICT raw-candle observation pipeline — review draft.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 *
 * Derives chronological ICT observations from OHLC candles. This layer does
 * not choose owner-specific rules or emit BUY/SELL signals.
 */
"use strict";

const { validCandle, detectFVG, detectLiquiditySweep, detectMSS, detectDisplacement, classifyFVGInteraction, detectIFVG } = require("./ict-engine");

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
  if (!Array.isArray(candles) || !Number.isInteger(lookback) || lookback < 1 ||
      candles.length < lookback * 2 + 1) return [];
  const pivots = [];
  for (let i = lookback; i < candles.length - lookback; i += 1) {
    const left = candles.slice(i - lookback, i);
    const right = candles.slice(i + 1, i + lookback + 1);
    const high = candles[i].high;
    const low = candles[i].low;
    if (left.every((c) => high > c.high) && right.every((c) => high > c.high)) {
      pivots.push({ type: "HIGH", price: high, timestamp: candles[i].timestamp, index: i,
        confirmedAtIndex: i + lookback });
    }
    if (left.every((c) => low < c.low) && right.every((c) => low < c.low)) {
      pivots.push({ type: "LOW", price: low, timestamp: candles[i].timestamp, index: i,
        confirmedAtIndex: i + lookback });
    }
  }
  return pivots;
}

/** Cluster pivot prices only when the caller supplies a non-negative tolerance. */
function buildLiquidityPools(pivots, tolerance) {
  if (!Array.isArray(pivots) || !Number.isFinite(tolerance) || tolerance < 0) return [];
  const pools = [];
  for (const pivot of pivots) {
    if (!pivot || !["HIGH", "LOW"].includes(pivot.type) || !Number.isFinite(pivot.price)) continue;
    const match = pools.find((pool) => pool.type === pivot.type && !pool.consumed &&
      Math.abs(pool.price - pivot.price) <= tolerance);
    if (match) {
      match.members += 1;
      match.price = (match.price * (match.members - 1) + pivot.price) / match.members;
      match.timestamps.push(pivot.timestamp);
      match.confirmedAtIndex = Math.max(match.confirmedAtIndex ?? -1,
        pivot.confirmedAtIndex ?? pivot.index ?? -1);
    } else {
      pools.push({ type: pivot.type, price: pivot.price, members: 1,
        timestamps: [pivot.timestamp], confirmedAtIndex: pivot.confirmedAtIndex ?? pivot.index ?? -1, consumed:false });
    }
  }
  return pools.filter((pool) => pool.members >= 2).map((pool) => ({
    ...pool,
    label: pool.type === "HIGH" ? "BUY_SIDE_LIQUIDITY" : "SELL_SIDE_LIQUIDITY"
  }));
}

/** Build liquidity pools using only pivots confirmed before the current bar.
 * Clustering the complete future pivot set leaks future prices into historical
 * pool levels even when the pool's confirmation index is filtered afterward.
 */
function buildAvailableLiquidityPools(pivots, currentIndex, tolerance) {
  if (!Number.isInteger(currentIndex) || currentIndex < 0) return [];
  const available = pivots.filter((pivot) =>
    Number.isInteger(pivot.confirmedAtIndex) && pivot.confirmedAtIndex < currentIndex
  );
  return buildLiquidityPools(available, tolerance);
}

/** Include significant single swing highs/lows as liquidity destinations,
 * while retaining equal-high/low clusters as the richer pool class.
 */
function buildAvailableLiquidityLevels(pivots, currentIndex, tolerance) {
  if (!Number.isInteger(currentIndex) || currentIndex < 0 ||
      !Number.isFinite(tolerance) || tolerance < 0) return [];
  const available = pivots.filter((pivot) =>
    Number.isInteger(pivot.confirmedAtIndex) && pivot.confirmedAtIndex < currentIndex
  );
  const pools = buildLiquidityPools(available, tolerance);
  const singles = available
    .filter((pivot) => !pools.some((pool) =>
      pool.type === pivot.type && Math.abs(pool.price - pivot.price) <= tolerance
    ))
    .map((pivot) => ({
      type: pivot.type, price: pivot.price, members: 1,
      timestamps: [pivot.timestamp], confirmedAtIndex: pivot.confirmedAtIndex,
      label: pivot.type === "HIGH" ? "PRIOR_SWING_HIGH" : "PRIOR_SWING_LOW"
    }));
  return [...pools, ...singles];
}

function validateInput(input) {
  const { instrument, mode, timeframe, candles, config = {} } = input;
  if (!MODE_TIMEFRAMES[mode]) return "UNSUPPORTED_MODE";
  if (!MODE_TIMEFRAMES[mode].includes(timeframe)) return "TIMEFRAME_NOT_ALLOWED";
  if (!instrument) return "MISSING_INSTRUMENT";
  const required = ["swingLookback", "liquidityTolerance", "displacementBodyRatio", "minimumDisplacementRange", "fvgInvalidationRule", "setupInvalidationRule", "maximumSetupAgeBars"];
  const missingConfig = required.filter((key) => config[key] === undefined || config[key] === null);
  if (missingConfig.length) return { reason: "DETECTOR_CONFIG_REQUIRED", missingConfig };
  if (!Number.isInteger(config.swingLookback) || config.swingLookback < 1 ||
      !Number.isFinite(config.liquidityTolerance) || config.liquidityTolerance < 0 ||
      !Number.isFinite(config.displacementBodyRatio) || config.displacementBodyRatio <= 0 ||
      config.displacementBodyRatio > 1 ||
      !Number.isFinite(config.minimumDisplacementRange) || config.minimumDisplacementRange < 0 ||
      config.fvgInvalidationRule !== "CLOSE_BEYOND_FAR_EDGE" ||
      config.setupInvalidationRule !== "CLOSE_BEYOND_SWEEP_EXTREME" ||
      !Number.isInteger(config.maximumSetupAgeBars) || config.maximumSetupAgeBars < 1) {
    return "INVALID_DETECTOR_CONFIG";
  }
  if (!validSeries(candles)) return "INVALID_CANDLE_SERIES";
  for (let i = 1; i < candles.length; i += 1) {
    if (candles[i].timestamp <= candles[i - 1].timestamp) return "CANDLES_NOT_CHRONOLOGICAL";
  }
  return null;
}

/**
 * Search forward through the candle stream:
 * confirmed liquidity pool -> sweep/reclaim -> later MSS -> later
 * displacement -> later directional FVG. The full sequence is observational
 * only; entry, OTE, kill-zone and risk checks remain in the separate gate.
 */
/** Track the FVG from the candle after formation; no policy is implicit. */
function trackFVGLifecycle(candles, fvg, config) {
  if (!Array.isArray(candles) || !fvg || !config ||
      config.fvgInvalidationRule !== "CLOSE_BEYOND_FAR_EDGE") {
    return { status: "WAIT", reason: "FVG_LIFECYCLE_CONFIG_REQUIRED" };
  }
  let status = "FRESH";
  let lastTouchedIndex = null;
  for (let i = fvg.index + 1; i < candles.length; i += 1) {
    const candle = candles[i];
    const inversion = detectIFVG(fvg, candle);
    if (inversion) return { status: "INVALIDATED", reason: "FVG_CLOSE_BEYOND_FAR_EDGE",
      invalidatedAtIndex: i, invalidatedAt: candle.timestamp, inversion };
    const interaction = classifyFVGInteraction(fvg, candle);
    if (interaction === "FULLY_FILLED") {
      status = "FULLY_MITIGATED";
      lastTouchedIndex = i;
    } else if (interaction === "PARTIALLY_MITIGATED" && status === "FRESH") {
      status = "PARTIALLY_MITIGATED";
      lastTouchedIndex = i;
    }
  }
  return { status, lastTouchedIndex,
    lastTouchedAt: lastTouchedIndex === null ? null : candles[lastTouchedIndex].timestamp };
}

/** A setup is invalid if price closes through the originating sweep extreme. */
function trackSetupLifecycle(candles, sweep, fvg, config, mss = null, displacement = null) {
  if (!Array.isArray(candles) || !sweep || !fvg || !config ||
      config.setupInvalidationRule !== "CLOSE_BEYOND_SWEEP_EXTREME" ||
      !Number.isInteger(config.maximumSetupAgeBars) || config.maximumSetupAgeBars < 1) {
    return { status: "WAIT", reason: "SETUP_LIFECYCLE_CONFIG_REQUIRED" };
  }
  const sweepCandle = candles[sweep.index];
  if (!sweepCandle) return { status: "WAIT", reason: "SWEEP_CANDLE_MISSING" };
  for (let i = sweep.index + 1; i < candles.length; i += 1) {
    const invalid = sweep.direction === "BUY"
      ? candles[i].close < sweepCandle.low
      : candles[i].close > sweepCandle.high;
    if (invalid) {
      const invalidationStage = !mss || i < mss.index ? "BEFORE_MSS"
        : !displacement || i < displacement.index ? "AFTER_MSS_BEFORE_DISPLACEMENT"
          : i < fvg.index ? "AFTER_DISPLACEMENT_BEFORE_FVG" : "AFTER_FVG";
      return { status: "INVALIDATED", reason: "CLOSE_BEYOND_SWEEP_EXTREME",
        invalidationStage, invalidatedAtIndex: i, invalidatedAt: candles[i].timestamp };
    }
  }
  const ageBars = candles.length - 1 - fvg.index;
  if (ageBars > config.maximumSetupAgeBars) {
    return { status: "STALE", reason: "MAXIMUM_SETUP_AGE_EXCEEDED", ageBars };
  }
  return { status: "ACTIVE", ageBars };
}

function deriveICTSequence(candles, config) {
  const allPivots = findPivots(candles, config.swingLookback);
  const confirmedPivots = allPivots;
  const sweeps = [];

  // Maintain the exact same chronological clustering state as
  // buildLiquidityPools(), adding each pivot only when it is confirmed.
  // The previous implementation filtered and reclustered every historical
  // pivot on every candle (O(candles × pivots²)). This keeps pool construction
  // incremental and preserves first-match / running-average semantics.
  const poolState = [];
  let nextPivot = 0;
  const poolsAt = (currentIndex) => {
    while (nextPivot < confirmedPivots.length &&
      confirmedPivots[nextPivot].confirmedAtIndex < currentIndex) {
      const pivot = confirmedPivots[nextPivot++];
      if (!pivot || !["HIGH", "LOW"].includes(pivot.type) || !Number.isFinite(pivot.price)) continue;
      const match = poolState.find(pool => pool.type === pivot.type && !pool.consumed &&
        Math.abs(pool.price - pivot.price) <= config.liquidityTolerance);
      if (match) {
        match.members += 1;
        match.price = (match.price * (match.members - 1) + pivot.price) / match.members;
        match.timestamps.push(pivot.timestamp);
        match.confirmedAtIndex = Math.max(match.confirmedAtIndex ?? -1,
          pivot.confirmedAtIndex ?? pivot.index ?? -1);
      } else {
        poolState.push({ type: pivot.type, price: pivot.price, members: 1,
          timestamps: [pivot.timestamp],
          confirmedAtIndex: pivot.confirmedAtIndex ?? pivot.index ?? -1, consumed:false });
      }
    }
    return poolState.filter(pool => pool.members >= 2 && !pool.consumed);
  };

  for (let i = 0; i < candles.length; i += 1) {
    // Only pivots confirmed strictly before this candle are available.
    const availablePools = poolsAt(i);
    const hits = [];
    for (const pool of availablePools) {
      const direction = pool.type === "LOW" ? "BUY" : "SELL";
      if (detectLiquiditySweep(candles[i], pool.price, direction)) {
        hits.push({ direction, level: pool.price, type: pool.type === "HIGH" ? "BUY_SIDE_LIQUIDITY" : "SELL_SIDE_LIQUIDITY",
          timestamp: candles[i].timestamp, index: i, pool });
      }
    }
    // Consume each swept pool once. New confirmed pivots start a fresh pool generation.
    for (const hit of hits) hit.pool.consumed = true;
    const directions = [...new Set(hits.map(hit => hit.direction))];
    if (hits.length && directions.length === 1) sweeps.push(...hits.map(({pool, ...sweep}) => sweep));
    else if (directions.length > 1) sweeps.push({ ambiguous: true, timestamp: candles[i].timestamp, index: i });
  }

  const sequences = [];
  for (const sweep of sweeps) {
    if (sweep.ambiguous) {
      sequences.push({ status: "AMBIGUOUS", reason: "AMBIGUOUS_MULTIPLE_SWEEPS",
        sweep: null, mss: null, displacement: null, fvg: null });
      continue;
    }
    const oppositeType = sweep.direction === "BUY" ? "HIGH" : "LOW";
    const structuralPivot = confirmedPivots
      .filter((pivot) => pivot.type === oppositeType && pivot.confirmedAtIndex < sweep.index)
      .sort((a, b) => b.confirmedAtIndex - a.confirmedAtIndex)[0];
    if (!structuralPivot) {
      sequences.push({ status: "WAITING_FOR_MSS", reason: "NO_PRE_SWEEP_STRUCTURE",
        sweep, mss: null, displacement: null, fvg: null });
      continue;
    }

    // Find the first close-through of the originating sweep extreme.
    // Later sequence stages must be searched only before this terminal bar.
    let sweepInvalidationIndex = null;
    const sweepCandle = candles[sweep.index];
    for (let q = sweep.index + 1; q < candles.length; q += 1) {
      const breached = sweep.direction === "BUY"
        ? candles[q].close < sweepCandle.low
        : candles[q].close > sweepCandle.high;
      if (breached) { sweepInvalidationIndex = q; break; }
    }
    const sequenceEndIndex = sweepInvalidationIndex === null
      ? candles.length : sweepInvalidationIndex;

    let mss = null;
    for (let j = sweep.index + 1; j < sequenceEndIndex; j += 1) {
      if (detectMSS(candles[j - 1], candles[j], structuralPivot.price, sweep.direction)) {
        mss = { direction: sweep.direction, level: structuralPivot.price,
          timestamp: candles[j].timestamp, index: j };
        break;
      }
    }
    if (!mss) {
      if (sweepInvalidationIndex !== null) {
        const invalidation = { status:"INVALIDATED", reason:"CLOSE_BEYOND_SWEEP_EXTREME",
          invalidationStage:"BEFORE_MSS", invalidatedAtIndex:sweepInvalidationIndex,
          invalidatedAt:candles[sweepInvalidationIndex].timestamp };
        sequences.push({ status:"INVALIDATED", reason:invalidation.reason, sweep,
          mss:null, displacement:null, fvg:null, setupLifecycle:invalidation });
      } else {
        sequences.push({ status: "WAITING_FOR_MSS", reason: "WAITING_FOR_MSS",
          sweep, mss: null, displacement: null, fvg: null });
      }
      continue;
    }

    let displacement = null;
    for (let k = mss.index + 1; k < sequenceEndIndex; k += 1) {
      if (detectDisplacement(candles[k], sweep.direction,
        config.displacementBodyRatio, config.minimumDisplacementRange)) {
        displacement = { direction: sweep.direction, timestamp: candles[k].timestamp, index: k };
        break;
      }
    }
    if (!displacement) {
      if (sweepInvalidationIndex !== null) {
        const invalidation = { status:"INVALIDATED", reason:"CLOSE_BEYOND_SWEEP_EXTREME",
          invalidationStage:"AFTER_MSS_BEFORE_DISPLACEMENT", invalidatedAtIndex:sweepInvalidationIndex,
          invalidatedAt:candles[sweepInvalidationIndex].timestamp };
        sequences.push({ status:"INVALIDATED", reason:invalidation.reason, sweep,
          mss, displacement:null, fvg:null, setupLifecycle:invalidation });
      } else {
        sequences.push({ status: "WAITING_FOR_DISPLACEMENT", reason: "WAITING_FOR_DISPLACEMENT",
          sweep, mss, displacement: null, fvg: null });
      }
      continue;
    }

    let fvg = null;
    for (let n = displacement.index + 1; n < sequenceEndIndex; n += 1) {
      const gap = detectFVG(candles.slice(n - 2, n + 1));
      if (gap && gap.direction === sweep.direction) {
        fvg = { ...gap, timestamp: candles[n].timestamp, index: n };
        break;
      }
    }
    if (!fvg) {
      if (sweepInvalidationIndex !== null) {
        const invalidation = { status:"INVALIDATED", reason:"CLOSE_BEYOND_SWEEP_EXTREME",
          invalidationStage:"AFTER_DISPLACEMENT_BEFORE_FVG", invalidatedAtIndex:sweepInvalidationIndex,
          invalidatedAt:candles[sweepInvalidationIndex].timestamp };
        sequences.push({ status:"INVALIDATED", reason:invalidation.reason, sweep,
          mss, displacement, fvg:null, setupLifecycle:invalidation });
      } else {
        sequences.push({ status: "WAITING_FOR_FVG", reason: "WAITING_FOR_DIRECTIONAL_FVG",
          sweep, mss, displacement, fvg: null });
      }
      continue;
    }
    // Do not let FVG mitigation/inversion observations continue beyond a
    // terminal sweep-extreme invalidation.
    const fvgLifecycleCandles = sweepInvalidationIndex === null
      ? candles : candles.slice(0, sweepInvalidationIndex + 1);
    const fvgLifecycle = trackFVGLifecycle(fvgLifecycleCandles, fvg, config);
    const setupLifecycle = trackSetupLifecycle(candles, sweep, fvg, config, mss, displacement);
    let status = "FVG_FRESH";
    let reason = "FVG_FRESH_UNMITIGATED";
    if (setupLifecycle.status === "INVALIDATED" || fvgLifecycle.status === "INVALIDATED") {
      status = "INVALIDATED";
      reason = setupLifecycle.status === "INVALIDATED" ? setupLifecycle.reason : fvgLifecycle.reason;
    } else if (setupLifecycle.status === "STALE") {
      status = "STALE";
      reason = setupLifecycle.reason;
    } else if (fvgLifecycle.status === "FULLY_MITIGATED") {
      status = "FULLY_MITIGATED";
      reason = "FVG_FULLY_MITIGATED";
    } else if (fvgLifecycle.status === "PARTIALLY_MITIGATED") {
      status = "PARTIALLY_MITIGATED";
      reason = "FVG_PARTIALLY_MITIGATED";
    }
    sequences.push({ status, reason, sweep, mss, displacement, fvg, fvgLifecycle, setupLifecycle });
  }

  const latestSequence = sequences[sequences.length - 1] || null;
  // The final closed candle may confirm pivots for display, but those pivots
  // were deliberately unavailable to that candle's own sweep detection.
  const displayPools = poolState.map(pool => ({ ...pool, timestamps:[...pool.timestamps] }));
  for (const pivot of confirmedPivots.filter(p => p.confirmedAtIndex === candles.length - 1)) {
    const match = displayPools.find(pool => pool.type === pivot.type && !pool.consumed &&
      Math.abs(pool.price - pivot.price) <= config.liquidityTolerance);
    if (match) {
      match.members += 1;
      match.price = (match.price * (match.members - 1) + pivot.price) / match.members;
      match.timestamps.push(pivot.timestamp);
      match.confirmedAtIndex = Math.max(match.confirmedAtIndex, pivot.confirmedAtIndex);
    } else {
      displayPools.push({ type:pivot.type, price:pivot.price, members:1,
        timestamps:[pivot.timestamp], confirmedAtIndex:pivot.confirmedAtIndex, consumed:false });
    }
  }
  const liquidityPools = displayPools.filter(pool => pool.members >= 2).map(pool => ({
    ...pool, label:pool.type === "HIGH" ? "BUY_SIDE_LIQUIDITY" : "SELL_SIDE_LIQUIDITY"
  }));
  const availablePivots = confirmedPivots.filter(pivot => pivot.confirmedAtIndex < candles.length);
  const singles = availablePivots.filter(pivot => !liquidityPools.some(pool =>
    pool.type === pivot.type && Math.abs(pool.price - pivot.price) <= config.liquidityTolerance
  )).map(pivot => ({ type:pivot.type, price:pivot.price, members:1,
    timestamps:[pivot.timestamp], confirmedAtIndex:pivot.confirmedAtIndex,
    label:pivot.type === "HIGH" ? "PRIOR_SWING_HIGH" : "PRIOR_SWING_LOW" }));
  const liquidityLevels = [...liquidityPools, ...singles];
  return { confirmedPivots, liquidityPools, liquidityLevels, sequences, latestSequence };
}

function analyzeICTCandles(input = {}) {
  const error = validateInput(input);
  if (error) {
    if (typeof error === "object") return { strategy: "ICT", signal: "WAIT", ...error };
    return { strategy: "ICT", signal: "WAIT", reason: error };
  }
  const { instrument, mode, timeframe, candles, config } = input;
  const observations = deriveICTSequence(candles, config);
  const reason = observations.latestSequence?.reason || "NO_CONFIRMED_LIQUIDITY_SWEEP";
  return { strategy: "ICT", signal: "WAIT", reason, instrument, mode, timeframe, observations };
}

module.exports = {
  validSeries, findPivots, buildLiquidityPools, buildAvailableLiquidityPools,
  buildAvailableLiquidityLevels, trackFVGLifecycle, trackSetupLifecycle, deriveICTSequence, analyzeICTCandles
};
