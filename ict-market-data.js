/**
 * ICT raw-candle observation pipeline — review draft.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 *
 * Derives chronological ICT observations from OHLC candles. This layer does
 * not choose owner-specific rules or emit BUY/SELL signals.
 */
"use strict";

const { validCandle, normalizeTimestamp, detectFVG, detectBPR, detectLiquiditySweep, detectMSS, detectDisplacement, classifyFVGInteraction, detectIFVG, detectOrderBlock, detectBreakerBlock } = require("./ict-engine");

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
    const match = pools.find((pool) => pool.type === pivot.type &&
      Math.abs(pool.price - pivot.price) <= tolerance);
    if (match) {
      match.members += 1;
      match.price = (match.price * (match.members - 1) + pivot.price) / match.members;
      match.timestamps.push(pivot.timestamp);
      match.confirmedAtIndex = Math.max(match.confirmedAtIndex ?? -1,
        pivot.confirmedAtIndex ?? pivot.index ?? -1);
    } else {
      pools.push({ type: pivot.type, price: pivot.price, members: 1,
        timestamps: [pivot.timestamp], confirmedAtIndex: pivot.confirmedAtIndex ?? pivot.index ?? -1 });
    }
  }
  return pools.filter((pool) => pool.members >= 2).map((pool) => ({
    ...pool,
    label: pool.type === "HIGH" ? "BUY_SIDE_LIQUIDITY" : "SELL_SIDE_LIQUIDITY"
  }));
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
 * Observe ICT's SMT + MSS + IFVG model from two explicitly paired candle
 * streams. Pairing is timestamp-exact; MSS and the original FVG are measured
 * on instrument A. The IFVG must invert after the MSS and agree with SMT.
 * This remains an observation only, never an executable signal.
 */
function deriveSMTMSSIFVGObservations(primaryCandles, comparisonCandles, swingLookback, pair = {}) {
  if (!pair || typeof pair.primaryInstrument !== "string" || !pair.primaryInstrument.trim() ||
      typeof pair.comparisonInstrument !== "string" || !pair.comparisonInstrument.trim() ||
      pair.primaryInstrument === pair.comparisonInstrument ||
      !validSeries(primaryCandles) || !validSeries(comparisonCandles) ||
      primaryCandles.length !== comparisonCandles.length ||
      !Number.isInteger(swingLookback) || swingLookback < 1) return [];
  for (let i = 0; i < primaryCandles.length; i += 1) {
    if (normalizePairTimestamp(primaryCandles[i].timestamp) === null ||
        normalizePairTimestamp(comparisonCandles[i].timestamp) === null ||
        normalizePairTimestamp(primaryCandles[i].timestamp) !==
          normalizePairTimestamp(comparisonCandles[i].timestamp)) return [];
  }

  const pivots = findPivots(primaryCandles, swingLookback);
  const comparisonPivots = findPivots(comparisonCandles, swingLookback);
  const observations = [];
  for (let i = 1; i < primaryCandles.length - 1; i += 1) {
    for (const direction of ["BUY", "SELL"]) {
      const smt = detectSwingSMTDivergence(primaryCandles, comparisonCandles,
        pivots, comparisonPivots, i, direction, pair.relationship || "POSITIVE");
      if (!smt || smt.confirmedAtIndex + 1 !== i) continue;
      const pivotType = direction === "BUY" ? "HIGH" : "LOW";
      const structure = pivots
        .filter((p) => p.type === pivotType && p.confirmedAtIndex < i)
        .sort((a, b) => b.confirmedAtIndex - a.confirmedAtIndex)[0];
      if (!structure) {
        observations.push({ model: "SMT_MSS_IFVG", status: "WAITING_FOR_MSS",
          signal: "WAIT", direction, smt: { ...smt, confirmed: true, index: i,
            timestamp: primaryCandles[i].timestamp }, mss: null, ifvg: null,
          pair: { ...pair }, reason: "NO_PRE_SMT_STRUCTURE" });
        continue;
      }

      let mss = null;
      for (let j = i + 1; j < primaryCandles.length; j += 1) {
        if (detectMSS(primaryCandles[j - 1], primaryCandles[j], structure.price, direction)) {
          mss = { confirmed: true, direction, level: structure.price,
            index: j, timestamp: primaryCandles[j].timestamp };
          break;
        }
      }
      if (!mss) {
        observations.push({ model: "SMT_MSS_IFVG", status: "WAITING_FOR_MSS",
          signal: "WAIT", direction, smt: { ...smt, confirmed: true, index: i,
            timestamp: primaryCandles[i].timestamp }, mss: null, ifvg: null,
          pair: { ...pair }, reason: "WAITING_FOR_MSS" });
        continue;
      }

      let originalFVG = null;
      let ifvg = null;
      for (let end = mss.index + 2; end < primaryCandles.length; end += 1) {
        const gap = detectFVG(primaryCandles.slice(end - 2, end + 1));
        if (!gap || gap.direction === direction) continue;
        const candidate = { ...gap, index: end, timestamp: primaryCandles[end].timestamp };
        for (let k = end + 1; k < primaryCandles.length; k += 1) {
          const inversion = detectIFVG(candidate, primaryCandles[k]);
          if (inversion && inversion.direction === direction) {
            originalFVG = candidate;
            ifvg = { ...inversion, confirmed: true, index: k,
              timestamp: primaryCandles[k].timestamp,
              originalFVGIndex: end };
            break;
          }
        }
        if (ifvg) break;
      }

      observations.push({
        model: "SMT_MSS_IFVG",
        status: ifvg ? "IFVG_OBSERVED_RULES_PENDING" : "WAITING_FOR_IFVG",
        signal: "WAIT",
        direction: ifvg ? direction : null,
        smt: { ...smt, confirmed: true, index: i, timestamp: primaryCandles[i].timestamp },
        mss,
        originalFVG,
        ifvg,
        pair: { ...pair },
        reason: ifvg ? "PATTERN_OBSERVED_ENTRY_RULES_PENDING" : "WAITING_FOR_DIRECTIONAL_IFVG"
      });
    }
  }
  return observations;
}

/**
 * Observe SMT -> MSS -> displacement-associated order block failure ->
 * later breaker retest. OB bounds are never guessed: caller must choose
 * BODY or FULL_CANDLE. A retest is only a candidate, not an entry trigger.
 */
function deriveSMTMSSBreakerObservations(primaryCandles, comparisonCandles, swingLookback, pair = {}, boundsMode, displacementConfig = {}) {
  if (!pair || typeof pair.primaryInstrument !== "string" || !pair.primaryInstrument.trim() ||
      typeof pair.comparisonInstrument !== "string" || !pair.comparisonInstrument.trim() ||
      pair.primaryInstrument === pair.comparisonInstrument ||
      !["BODY", "FULL_CANDLE"].includes(boundsMode) ||
      !validSeries(primaryCandles) || !validSeries(comparisonCandles) ||
      primaryCandles.length !== comparisonCandles.length ||
      !Number.isInteger(swingLookback) || swingLookback < 1) return [];
  for (let i = 0; i < primaryCandles.length; i += 1) {
    const a = normalizeTimestamp(primaryCandles[i].timestamp);
    const b = normalizeTimestamp(comparisonCandles[i].timestamp);
    if (a === null || b === null || a !== b) return [];
  }

  const pivots = findPivots(primaryCandles, swingLookback);
  const comparisonPivots = findPivots(comparisonCandles, swingLookback);
  const observations = [];
  for (let i = 1; i < primaryCandles.length - 1; i += 1) {
    for (const direction of ["BUY", "SELL"]) {
      const smt = detectSwingSMTDivergence(primaryCandles, comparisonCandles,
        pivots, comparisonPivots, i, direction, pair.relationship || "POSITIVE");
      if (!smt || smt.confirmedAtIndex !== i) continue;
      const pivotType = direction === "BUY" ? "HIGH" : "LOW";
      const structure = pivots.filter((p) => p.type === pivotType && p.confirmedAtIndex < i)
        .sort((a, b) => b.confirmedAtIndex - a.confirmedAtIndex)[0];
      const base = { model: "SMT_MSS_BREAKER", signal: "WAIT", direction,
        pair: { ...pair }, boundsMode,
        smt: { ...smt, confirmed: true, index: i, timestamp: primaryCandles[i].timestamp } };
      if (!structure) {
        observations.push({ ...base, status: "WAITING_FOR_MSS", mss: null,
          orderBlock: null, breaker: null, reason: "NO_PRE_SMT_STRUCTURE" });
        continue;
      }
      let mss = null;
      for (let j = i + 1; j < primaryCandles.length; j += 1) {
        if (detectMSS(primaryCandles[j - 1], primaryCandles[j], structure.price, direction)) {
          mss = { confirmed: true, direction, level: structure.price,
            index: j, timestamp: primaryCandles[j].timestamp };
          break;
        }
      }
      if (!mss) {
        observations.push({ ...base, status: "WAITING_FOR_MSS", mss: null,
          orderBlock: null, breaker: null, reason: "WAITING_FOR_MSS" });
        continue;
      }
      const displacementReady =
        Number.isFinite(displacementConfig.bodyToRangeRatio) &&
        displacementConfig.bodyToRangeRatio > 0 &&
        displacementConfig.bodyToRangeRatio <= 1 &&
        Number.isFinite(displacementConfig.minimumRange) &&
        displacementConfig.minimumRange >= 0;
      if (!displacementReady) {
        observations.push({ ...base, status: "WAITING_FOR_DISPLACEMENT_RULE",
          mss, orderBlock: null, breaker: null,
          reason: "OWNER_DISPLACEMENT_THRESHOLD_REQUIRED" });
        continue;
      }
      let orderBlock = null;
      let breaker = null;
      for (let d = mss.index + 1; d < primaryCandles.length && !breaker; d += 1) {
        const candle = primaryCandles[d];
        // The breaker sequence requires a directional displacement after MSS.
        // A large candle in the opposite direction is not the impulse.
        if (!detectDisplacement(candle, direction, displacementConfig.bodyToRangeRatio, displacementConfig.minimumRange)) continue;
        const candidate = detectOrderBlock(primaryCandles.slice(0, d + 1), d,
          direction === "BUY" ? "SELL" : "BUY", boundsMode);
        if (!candidate) continue;
        const ob = { ...candidate, index: candidate.index,
          timestamp: primaryCandles[candidate.index].timestamp };
        for (let b = d + 1; b < primaryCandles.length - 1; b += 1) {
          const failed = ob.direction === "BUY"
            ? primaryCandles[b].close < ob.lower
            : primaryCandles[b].close > ob.upper;
          if (!failed) continue;
          for (let r = b + 1; r < primaryCandles.length; r += 1) {
            const found = detectBreakerBlock(ob, primaryCandles[b], primaryCandles[r]);
            if (found && found.direction === direction) {
              orderBlock = ob;
              breaker = { ...found, confirmed: true, breakIndex: b,
                breakTimestamp: primaryCandles[b].timestamp, retestIndex: r,
                retestTimestamp: primaryCandles[r].timestamp };
              break;
            }
          }
          if (breaker) break;
        }
        if (breaker) break;
      }
      observations.push({ ...base,
        status: breaker ? "BREAKER_RETEST_OBSERVED_RULES_PENDING" : "WAITING_FOR_BREAKER_RETEST",
        mss, orderBlock, breaker,
        reason: breaker ? "PATTERN_OBSERVED_ENTRY_RULES_PENDING" : "WAITING_FOR_FAILED_OB_RETEST"
      });
    }
  }
  return observations;
}

function normalizePairTimestamp(value) {
  return normalizeTimestamp(value);
}

/**
 * SMT must compare two confirmed, corresponding swing points—not adjacent
 * candles. Correspondence is established by the same pivot candle index in
 * two timestamp-aligned instrument streams. Only pivots confirmed on or before the
 * observation index are eligible, preventing right-side lookahead.
 */
function detectSwingSMTDivergence(primaryCandles, comparisonCandles,
  primaryPivots, comparisonPivots, observationIndex, direction,
  relationship = "POSITIVE") {
  if (!Array.isArray(primaryCandles) || !Array.isArray(comparisonCandles) ||
      !Array.isArray(primaryPivots) || !Array.isArray(comparisonPivots) ||
      primaryCandles.length !== comparisonCandles.length ||
      !Number.isInteger(observationIndex) || observationIndex < 1 ||
      observationIndex >= primaryCandles.length ||
      !["BUY", "SELL"].includes(direction) ||
      !["POSITIVE", "INVERSE"].includes(relationship)) return null;

  const primaryType = direction === "SELL" ? "HIGH" : "LOW";
  const comparisonType = relationship === "POSITIVE"
    ? primaryType : (primaryType === "HIGH" ? "LOW" : "HIGH");
  const eligible = (pivots, type) => pivots.filter((pivot) =>
    pivot.type === type && Number.isInteger(pivot.index) &&
    Number.isInteger(pivot.confirmedAtIndex) &&
    pivot.confirmedAtIndex < observationIndex
  );
  const primary = eligible(primaryPivots, primaryType);
  const comparison = eligible(comparisonPivots, comparisonType);
  const comparisonByIndex = new Map(comparison.map((pivot) => [pivot.index, pivot]));
  const matched = primary.filter((pivot) => comparisonByIndex.has(pivot.index))
    .sort((a, b) => a.index - b.index);
  if (matched.length < 2) return null;

  const latest = matched[matched.length - 1];
  const previous = matched[matched.length - 2];
  const latestComparison = comparisonByIndex.get(latest.index);
  const previousComparison = comparisonByIndex.get(previous.index);
  const pivotTimes = [previous.index, latest.index].map((index) =>
    [normalizeTimestamp(primaryCandles[index]?.timestamp),
      normalizeTimestamp(comparisonCandles[index]?.timestamp)]
  );
  if (pivotTimes.some((pair) => pair.some((time) => time === null) || pair[0] !== pair[1])) return null;

  const primaryMakesExtreme = direction === "SELL"
    ? latest.price > previous.price : latest.price < previous.price;
  const comparisonMakesExtreme = relationship === "POSITIVE"
    ? (direction === "SELL"
      ? latestComparison.price > previousComparison.price
      : latestComparison.price < previousComparison.price)
    : (direction === "SELL"
      ? latestComparison.price < previousComparison.price
      : latestComparison.price > previousComparison.price);
  if (!primaryMakesExtreme || comparisonMakesExtreme) return null;

  return {
    direction, relationship, status: "SMT_DIVERGENCE_OBSERVED",
    primarySwing: { previous: previous.price, latest: latest.price,
      previousIndex: previous.index, latestIndex: latest.index },
    comparisonSwing: { previous: previousComparison.price, latest: latestComparison.price,
      previousIndex: previousComparison.index, latestIndex: latest.index },
    latestSwingTimestamp: primaryCandles[latest.index].timestamp,
    confirmedAtIndex: Math.max(latest.confirmedAtIndex, latestComparison.confirmedAtIndex)
  };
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
function trackSetupLifecycle(candles, sweep, fvg, config) {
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
    if (invalid) return { status: "INVALIDATED", reason: "CLOSE_BEYOND_SWEEP_EXTREME",
      invalidatedAtIndex: i, invalidatedAt: candles[i].timestamp };
  }
  const ageBars = candles.length - 1 - fvg.index;
  if (ageBars > config.maximumSetupAgeBars) {
    return { status: "STALE", reason: "MAXIMUM_SETUP_AGE_EXCEEDED", ageBars };
  }
  return { status: "ACTIVE", ageBars };
}

/**
 * Raw-candle observation for ICT liquidity-sweep + BPR.
 * BPR requires strict overlap between opposite-polarity three-candle FVGs,
 * both formed after the same unambiguous sweep. Direction remains unresolved.
 */
function deriveSweepBPRObservations(candles, sweeps) {
  if (!validSeries(candles) || !Array.isArray(sweeps)) return [];
  const results = [];
  for (const sweep of sweeps) {
    if (!sweep || sweep.ambiguous || !Number.isInteger(sweep.index) ||
        !["BUY", "SELL"].includes(sweep.direction)) continue;
    const gaps = [];
    for (let end = Math.max(2, sweep.index + 3); end < candles.length; end += 1) {
      const gap = detectFVG(candles.slice(end - 2, end + 1));
      if (!gap) continue;
      gaps.push({ ...gap, index: end, timestamp: candles[end].timestamp });
    }
    for (let a = 0; a < gaps.length; a += 1) {
      for (let b = a + 1; b < gaps.length; b += 1) {
        if (gaps[a].direction === gaps[b].direction) continue;
        const overlap = detectBPR(gaps[a], gaps[b]);
        if (!overlap) continue;
        const formationIndex = Math.max(gaps[a].index, gaps[b].index);
        const formationTimestamp = candles[formationIndex].timestamp;
        const midpoint = (overlap.lower + overlap.upper) / 2;
        const retests = [];
        const midpointCrossings = [];
        for (let i = formationIndex + 1; i < candles.length; i += 1) {
          const candle = candles[i];
          if (candle.high >= overlap.lower && candle.low <= overlap.upper) {
            retests.push({ index: i, timestamp: candle.timestamp,
              close: candle.close, midpointSide: candle.close > midpoint ? "ABOVE"
                : candle.close < midpoint ? "BELOW" : "AT_MIDPOINT" });
          }
          const previousClose = candles[i - 1].close;
          if ((previousClose < midpoint && candle.close >= midpoint) ||
              (previousClose > midpoint && candle.close <= midpoint)) {
            midpointCrossings.push({ index: i, timestamp: candle.timestamp,
              from: previousClose < midpoint ? "BELOW" : "ABOVE",
              to: candle.close > midpoint ? "ABOVE" : "AT_MIDPOINT_OR_BELOW" });
          }
        }
        results.push({
          model: "SWEEP_BPR",
          status: retests.length ? "BPR_RETEST_OBSERVED_RULES_PENDING" : "BPR_OBSERVED_RULES_PENDING",
          signal: "WAIT",
          direction: null,
          directionStatus: "OWNER_DIRECTION_RULE_REQUIRED",
          sweep: { ...sweep },
          bullishFVG: gaps[a].direction === "BUY" ? gaps[a] : gaps[b],
          bearishFVG: gaps[a].direction === "SELL" ? gaps[a] : gaps[b],
          bpr: { ...overlap, midpoint, confirmed: true, timestamp: formationTimestamp,
            formationIndex, lifecycle: "OBSERVED_NO_APPROVED_INVALIDATION_RULE" },
          fvgIndices: [gaps[a].index, gaps[b].index],
          retests,
          midpointCrossings,
          midpointCrossed: midpointCrossings.length > 0,
          reason: retests.length ? "BPR_RETEST_OBSERVED_ENTRY_RULE_PENDING"
            : "BPR_OVERLAP_OBSERVED_DIRECTION_RULE_PENDING"
        });
      }
    }
  }
  return results;
}

function deriveICTSequence(candles, config) {
  const allPivots = findPivots(candles, config.swingLookback);
  const confirmedPivots = allPivots;
  const pools = buildLiquidityPools(confirmedPivots, config.liquidityTolerance);
  const sweeps = [];

  for (let i = 0; i < candles.length; i += 1) {
    const availablePools = pools.filter((pool) => pool.confirmedAtIndex < i);
    const hits = [];
    for (const pool of availablePools) {
      const direction = pool.type === "LOW" ? "BUY" : "SELL";
      if (detectLiquiditySweep(candles[i], pool.price, direction)) {
        hits.push({ direction, level: pool.price, type: pool.label,
          timestamp: candles[i].timestamp, index: i });
      }
    }
    if (hits.length === 1) sweeps.push(hits[0]);
    else if (hits.length > 1) sweeps.push({ ambiguous: true, timestamp: candles[i].timestamp, index: i });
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

    let mss = null;
    for (let j = sweep.index + 1; j < candles.length; j += 1) {
      if (detectMSS(candles[j - 1], candles[j], structuralPivot.price, sweep.direction)) {
        mss = { direction: sweep.direction, level: structuralPivot.price,
          timestamp: candles[j].timestamp, index: j };
        break;
      }
    }
    if (!mss) {
      sequences.push({ status: "WAITING_FOR_MSS", reason: "WAITING_FOR_MSS",
        sweep, mss: null, displacement: null, fvg: null });
      continue;
    }

    let displacement = null;
    // The MSS break candle may itself be the displacement candle.
    // Requiring a later candle can discard the actual impulsive structure break.
    for (let k = mss.index; k < candles.length; k += 1) {
      if (detectDisplacement(candles[k], sweep.direction,
        config.displacementBodyRatio, config.minimumDisplacementRange)) {
        displacement = { direction: sweep.direction, timestamp: candles[k].timestamp, index: k };
        break;
      }
    }
    if (!displacement) {
      sequences.push({ status: "WAITING_FOR_DISPLACEMENT", reason: "WAITING_FOR_DISPLACEMENT",
        sweep, mss, displacement: null, fvg: null });
      continue;
    }

    // In the three-candle ICT FVG, the displacement candle is the
    // middle candle; only the immediately adjacent three-candle pattern
    // can be attributed to this displacement.
    let fvg = null;
    const fvgEndIndex = displacement.index + 1;
    if (fvgEndIndex < candles.length && displacement.index >= 1) {
      const gap = detectFVG(candles.slice(displacement.index - 1, displacement.index + 2));
      if (gap && gap.direction === sweep.direction) {
        fvg = { ...gap, timestamp: candles[fvgEndIndex].timestamp, index: fvgEndIndex,
          displacementIndex: displacement.index };
      }
    }
    if (!fvg) {
      sequences.push({ status: "WAITING_FOR_FVG", reason: "WAITING_FOR_DIRECTIONAL_FVG",
        sweep, mss, displacement, fvg: null });
      continue;
    }
    const fvgLifecycle = trackFVGLifecycle(candles, fvg, config);
    const setupLifecycle = trackSetupLifecycle(candles, sweep, fvg, config);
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
  const sweepBPRModels = deriveSweepBPRObservations(candles, sweeps);
  return { confirmedPivots, liquidityPools: pools, sweeps, sequences, latestSequence, sweepBPRModels };
}

/**
 * ICT model 5: liquidity sweep -> MSS -> displacement -> directional FVG,
 * plus a displacement-linked opposing order block that fails and is retested.
 * This combines observations only; it does not authorize an entry.
 */
function deriveSweepMSSBreakerFVGObservations(candles, config) {
  if (!validSeries(candles) || !config ||
      !["BODY", "FULL_CANDLE"].includes(config.orderBlockBoundsMode) ||
      !Number.isFinite(config.displacementBodyRatio) ||
      !Number.isFinite(config.minimumDisplacementRange)) return [];
  const base = deriveICTSequence(candles, config);
  const results = [];
  for (const sequence of base.sequences) {
    const sweep = sequence.sweep;
    if (!sweep || sweep.ambiguous || !sequence.mss || !sequence.displacement ||
        !sequence.fvg || sequence.status === "INVALIDATED" || sequence.status === "STALE") continue;
    const direction = sweep.direction;
    let model = null;
    for (let d = sequence.displacement.index; d < candles.length - 2 && !model; d += 1) {
      if (!detectDisplacement(candles[d], direction,
        config.displacementBodyRatio, config.minimumDisplacementRange)) continue;
      const obCandidate = detectOrderBlock(candles.slice(0, d + 1), d,
        direction === "BUY" ? "SELL" : "BUY", config.orderBlockBoundsMode);
      if (!obCandidate) continue;
      const orderBlock = { ...obCandidate, timestamp: candles[obCandidate.index].timestamp };
      for (let b = Math.max(d + 1, sequence.fvg.index + 1); b < candles.length - 1 && !model; b += 1) {
        const broke = orderBlock.direction === "BUY"
          ? candles[b].close < orderBlock.lower
          : candles[b].close > orderBlock.upper;
        if (!broke) continue;
        for (let r = b + 1; r < candles.length; r += 1) {
          const breaker = detectBreakerBlock(orderBlock, candles[b], candles[r]);
          if (!breaker || breaker.direction !== direction) continue;
          // The model's FVG must be formed after displacement and before
          // breaker retest, and must point in the sweep/MSS direction.
          const matchingFVG = sequence.fvg.direction === direction &&
            sequence.fvg.index > sequence.displacement.index &&
            sequence.fvg.index < r ? sequence.fvg : null;
          if (!matchingFVG) continue;
          model = {
            model: "SWEEP_MSS_BREAKER_FVG",
            status: "BREAKER_RETEST_AND_FVG_OBSERVED_RULES_PENDING",
            signal: "WAIT",
            direction,
            sweep,
            mss: sequence.mss,
            displacement: sequence.displacement,
            orderBlock,
            breaker: { ...breaker, confirmed: true, breakIndex: b,
              breakTimestamp: candles[b].timestamp, retestIndex: r,
              retestTimestamp: candles[r].timestamp },
            fvg: matchingFVG,
            reason: "PATTERN_OBSERVED_ENTRY_RULES_PENDING"
          };
          break;
        }
      }
    }
    if (model) results.push(model);
    else results.push({
      model: "SWEEP_MSS_BREAKER_FVG",
      status: "WAITING_FOR_BREAKER_RETEST",
      signal: "WAIT",
      direction,
      sweep,
      mss: sequence.mss,
      displacement: sequence.displacement,
      orderBlock: null,
      breaker: null,
      fvg: sequence.fvg,
      reason: "WAITING_FOR_FAILED_OB_RETEST_AFTER_FVG"
    });
  }
  return results;
}

function analyzeICTCandles(input = {}) {
  const error = validateInput(input);
  if (error) {
    if (typeof error === "object") return { strategy: "ICT", signal: "WAIT", ...error };
    return { strategy: "ICT", signal: "WAIT", reason: error };
  }
  const { instrument, mode, timeframe, candles, config, comparisonInstrument, comparisonCandles } = input;
  const observations = deriveICTSequence(candles, config);
  const pair = { primaryInstrument: instrument, comparisonInstrument,
    ...(config.smtRelationship === "POSITIVE" || config.smtRelationship === "INVERSE"
      ? { relationship: config.smtRelationship } : {}) };
  const smtMSSIFVGModels = deriveSMTMSSIFVGObservations(candles, comparisonCandles,
    config.swingLookback, pair);
  const smtMSSBreakerModels = deriveSMTMSSBreakerObservations(candles, comparisonCandles,
    config.swingLookback, pair, config.orderBlockBoundsMode, {
      bodyToRangeRatio: config.displacementBodyRatio,
      minimumRange: config.minimumDisplacementRange
    });
  const sweepMSSBreakerFVGModels = deriveSweepMSSBreakerFVGObservations(candles, config);
  const reason = observations.latestSequence?.reason || "NO_CONFIRMED_LIQUIDITY_SWEEP";
  return { strategy: "ICT", signal: "WAIT", reason, instrument, mode, timeframe, observations, smtMSSIFVGModels, smtMSSBreakerModels, sweepMSSBreakerFVGModels };
}

module.exports = {
  validSeries, findPivots, detectSwingSMTDivergence, buildLiquidityPools, trackFVGLifecycle, trackSetupLifecycle, deriveSweepBPRObservations, deriveSMTMSSIFVGObservations, deriveSMTMSSBreakerObservations, deriveSweepMSSBreakerFVGObservations, deriveICTSequence, analyzeICTCandles
};
