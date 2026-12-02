/**
 * ICT course-aligned raw-candle sequence detector — research only.
 * Derives sweep -> body-close MSS -> displacement -> FVG/OB overlap -> confirmed retest.
 * Context and NY-time kill-zone windows must be explicitly supplied; unresolved
 * course-specific thresholds are never guessed. No order execution.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";

const { validCandle, detectLiquiditySweep, detectMSS, detectDisplacement, detectFVG, isWithinSession } = require("./ict-engine");
const { validateICTCourseSetup } = require("./ict-course-model");
const { deriveICTContextAt } = require("./ict-htf-context");

const TIMEFRAMES = Object.freeze({
  scalping: ["M1", "M5"],
  intraday: ["M1", "M5", "M15", "M30", "H1"]
});

function validInput(input) {
  if (!input || !TIMEFRAMES[input.mode]?.includes(input.timeframe)) return "TIMEFRAME_OR_MODE_NOT_ALLOWED";
  if (typeof input.instrument !== "string" || !input.instrument.trim()) return "INSTRUMENT_REQUIRED";
  if (!Array.isArray(input.candles) || input.candles.length < 8 ||
      !input.candles.every(c => validCandle(c) && Number.isFinite(c.timestamp))) return "INVALID_CANDLE_SERIES";
  for (let i = 1; i < input.candles.length; i++) {
    if (input.candles[i].timestamp <= input.candles[i - 1].timestamp) return "CANDLES_NOT_CHRONOLOGICAL";
  }
  const c = input.config || {};
  const required = ["swingLookback", "liquidityTolerance", "displacementBodyRatio",
    "minimumDisplacementRange", "stopBuffer", "maximumSetupAgeBars", "sessionTimezone", "killZoneWindows"];
  const missing = required.filter(k => c[k] === undefined || c[k] === null);
  if (missing.length) return { reason: "DETECTOR_CONFIG_REQUIRED", missingConfig: missing };
  if (!Number.isInteger(c.swingLookback) || c.swingLookback < 1 ||
      !Number.isFinite(c.liquidityTolerance) || c.liquidityTolerance < 0 ||
      !Number.isFinite(c.displacementBodyRatio) || c.displacementBodyRatio <= 0 || c.displacementBodyRatio > 1 ||
      !Number.isFinite(c.minimumDisplacementRange) || c.minimumDisplacementRange < 0 ||
      !Number.isFinite(c.stopBuffer) || c.stopBuffer < 0 ||
      !Number.isInteger(c.maximumSetupAgeBars) || c.maximumSetupAgeBars < 1 ||
      typeof c.sessionTimezone !== "string" || !Array.isArray(c.killZoneWindows) || !c.killZoneWindows.length) {
    return "INVALID_DETECTOR_CONFIG";
  }
  const ctx = input.context || {};
  const allowedContext = { M1: ["M15"], M5: ["H1"], M15: ["H4"], M30: ["H4"], H1: ["H4", "D1"] };
  const hasStaticContext = (allowedContext[input.timeframe] || []).includes(ctx.sourceTimeframe) &&
    ["BULLISH", "BEARISH"].includes(ctx.bias) && Number.isFinite(ctx.rangeLow) &&
    Number.isFinite(ctx.rangeHigh) && ctx.rangeLow < ctx.rangeHigh && Number.isFinite(ctx.liquidityDraw);
  const htf = input.htfContext || {};
  const hasDynamicContext = (allowedContext[input.timeframe] || []).includes(htf.sourceTimeframe) &&
    Array.isArray(htf.candles) && Number.isInteger(htf.pivotLookback) && htf.pivotLookback >= 1;
  if (!hasStaticContext && !hasDynamicContext) return "HTF_CONTEXT_REQUIRED";
  return null;
}

function pivotsConfirmedBefore(candles, endIndex, lookback) {
  const out = [];
  for (let i = lookback; i + lookback < endIndex; i++) {
    const current = candles[i];
    const left = candles.slice(i - lookback, i);
    const right = candles.slice(i + 1, i + lookback + 1);
    if (left.every(x => current.high > x.high) && right.every(x => current.high > x.high)) {
      out.push({ type: "HIGH", price: current.high, index: i, confirmedAtIndex: i + lookback, timestamp: current.timestamp });
    }
    if (left.every(x => current.low < x.low) && right.every(x => current.low < x.low)) {
      out.push({ type: "LOW", price: current.low, index: i, confirmedAtIndex: i + lookback, timestamp: current.timestamp });
    }
  }
  return out;
}

function liquidityPools(pivots, tolerance) {
  const pools = [];
  for (const p of pivots) {
    let pool = pools.find(x => x.type === p.type && Math.abs(x.price - p.price) <= tolerance);
    if (!pool) pools.push(pool = { type: p.type, price: p.price, members: 0, confirmedAtIndex: -1 });
    pool.members++;
    pool.price += (p.price - pool.price) / pool.members;
    pool.confirmedAtIndex = Math.max(pool.confirmedAtIndex, p.confirmedAtIndex);
  }
  return pools.filter(p => p.members >= 2);
}

function findOrderBlock(candles, startIndex, displacementIndex, direction) {
  const opposite = direction === "BUY" ? c => c.close < c.open : c => c.close > c.open;
  for (let i = displacementIndex - 1; i >= startIndex; i--) {
    const c = candles[i];
    if (opposite(c) && c.close !== c.open) {
      return { direction, originDirection: direction === "BUY" ? "SELL" : "BUY",
        originTimestamp: c.timestamp, originIndex: i, low: c.low, high: c.high };
    }
  }
  return null;
}

function setupDeadlineIndex(sweepIndex, candlesLength, maximumSetupAgeBars) {
  return Math.min(candlesLength - 1, sweepIndex + maximumSetupAgeBars);
}

function zoneOverlap(a, b) {
  const low = Math.max(a.low, b.low), high = Math.min(a.high, b.high);
  return low < high ? { low, high } : null;
}

// A confirmed retest must close inside the shared OB/FVG array, not merely
// touch it and close beyond the zone. This keeps detector and validator aligned.
function isConfirmedArrayRetest(candle, overlap, direction) {
  if (!candle || !overlap || !Number.isFinite(candle.close) ||
      !Number.isFinite(overlap.low) || !Number.isFinite(overlap.high) ||
      overlap.low >= overlap.high) return false;
  const touches = candle.low <= overlap.high && candle.high >= overlap.low;
  const closeInside = candle.close >= overlap.low && candle.close <= overlap.high;
  const midpoint = (overlap.low + overlap.high) / 2;
  const directionalRejection = direction === "BUY" ? candle.close > midpoint :
    direction === "SELL" ? candle.close < midpoint : false;
  return touches && closeInside && directionalRejection;
}

/**
 * The function replays candles chronologically. An entry is only reported
 * after a later candle revisits the shared FVG/OB interval and closes back
 * in the setup direction. It never treats an unconfirmed touch as an entry.
 */
function detectICTCourseCandles(input = {}) {
  const error = validInput(input);
  if (error) return { strategy: "ICT", signal: "WAIT", ...(typeof error === "string" ? { reason: error } : error) };
  const { candles, config, mode, timeframe, instrument } = input;
  const allPivots = pivotsConfirmedBefore(candles, candles.length, config.swingLookback);
  const candidates = [];
  const stageDiagnostics = {
    sweepHits: 0, uniqueSweeps: 0, contextReady: 0, inKillZone: 0,
    biasAligned: 0, structureFound: 0, mssConfirmed: 0, displacementConfirmed: 0,
    orderBlockFound: 0, fvgFound: 0, overlapFound: 0, premiumDiscountPassed: 0,
    retestConfirmed: 0, validatorQualified: 0, validatorRejected: 0,
    mssWindowExpired: 0, displacementWindowExpired: 0, fvgWindowExpired: 0,
    entryWindowExpired: 0, htfContextWaitReasons: {}, validatorRejectionReasons: {}
  };

  // Build the known-pivot set and liquidity pools incrementally. The previous
  // implementation re-filtered every historical pivot and rebuilt every pool
  // on every candle, making the replay quadratic before its forward scans.
  // Pivot ordering and first-match clustering are preserved.
  const knownPivots = [];
  const pools = [];
  let nextPivot = 0;
  const addKnownPivot = p => {
    knownPivots.push(p);
    let pool = pools.find(x => x.type === p.type &&
      Math.abs(x.price - p.price) <= config.liquidityTolerance);
    if (!pool) pools.push(pool = {
      type: p.type, price: p.price, members: 0, confirmedAtIndex: -1
    });
    pool.members++;
    pool.price += (p.price - pool.price) / pool.members;
    pool.confirmedAtIndex = Math.max(pool.confirmedAtIndex, p.confirmedAtIndex);
  };

  for (let i = config.swingLookback * 3; i < candles.length; i++) {
    while (nextPivot < allPivots.length && allPivots[nextPivot].confirmedAtIndex < i) {
      addKnownPivot(allPivots[nextPivot++]);
    }
    const activePools = pools.filter(p => p.members >= 2 && p.confirmedAtIndex < i);
    const hits = [];
    for (const pool of activePools) {
      const direction = pool.type === "LOW" ? "BUY" : "SELL";
      if (detectLiquiditySweep(candles[i], pool.price, direction)) {
        hits.push({ direction, level: pool.price, extreme: direction === "BUY" ? candles[i].low : candles[i].high,
          timestamp: candles[i].timestamp, index: i, reclaimed: true, confirmed: true });
      }
    }
    stageDiagnostics.sweepHits += hits.length;
    if (hits.length !== 1) continue;
    stageDiagnostics.uniqueSweeps++;
    const sweep = hits[0];
    const contextResult = input.htfContext
      ? deriveICTContextAt({ ...input.htfContext, asOfTimestamp: sweep.timestamp })
      : { status: "READY", ...input.context };
    if (contextResult.status !== "READY") {
      const reason = contextResult.reason || "HTF_CONTEXT_NOT_READY";
      stageDiagnostics.htfContextWaitReasons[reason] =
        (stageDiagnostics.htfContextWaitReasons[reason] || 0) + 1;
      continue;
    }
    stageDiagnostics.contextReady++;
    const context = contextResult;
    // The course requires the manipulation sweep itself to occur inside the
    // permitted kill zone; a later retest outside that window is not tradable.
    if (!isWithinSession(sweep.timestamp, config.sessionTimezone, config.killZoneWindows)) continue;
    stageDiagnostics.inKillZone++;
    if ((sweep.direction === "BUY" && context.bias !== "BULLISH") ||
        (sweep.direction === "SELL" && context.bias !== "BEARISH")) continue;
    stageDiagnostics.biasAligned++;
    const structuralType = sweep.direction === "BUY" ? "HIGH" : "LOW";
    const structure = knownPivots.filter(p => p.type === structuralType && p.confirmedAtIndex < i)
      .sort((a,b) => b.confirmedAtIndex - a.confirmedAtIndex)[0];
    if (!structure) continue;
    stageDiagnostics.structureFound++;

    const setupDeadline = setupDeadlineIndex(i, candles.length, config.maximumSetupAgeBars);
    let mss = null;
    for (let j = i + 1; j <= setupDeadline; j++) {
      if (detectMSS(candles[j-1], candles[j], structure.price, sweep.direction)) {
        mss = { confirmed: true, direction: sweep.direction, bodyCloseBreak: true, timestamp: candles[j].timestamp, index: j, level: structure.price };
        break;
      }
    }
    if (!mss) { stageDiagnostics.mssWindowExpired++; continue; }
    stageDiagnostics.mssConfirmed++;

    // The course's entry model describes MSS occurring on the displacement move.
    // Require the same candle to body-close through structure and meet displacement
    // criteria; do not wait for a second, later expansion candle.
    const displacement = detectDisplacement(candles[mss.index], sweep.direction,
      config.displacementBodyRatio, config.minimumDisplacementRange)
      ? { confirmed: true, direction: sweep.direction, timestamp: candles[mss.index].timestamp, index: mss.index }
      : null;
    if (!displacement) { stageDiagnostics.displacementWindowExpired++; continue; }
    stageDiagnostics.displacementConfirmed++;

    const orderBlock = findOrderBlock(candles, i + 1, displacement.index, sweep.direction);
    if (!orderBlock) continue;
    stageDiagnostics.orderBlockFound++;
    let fvg = null;
    for (let n = displacement.index + 1; n <= setupDeadline; n++) {
      const gap = detectFVG(candles.slice(n - 2, n + 1));
      if (gap && gap.direction === sweep.direction) {
        fvg = { confirmed: true, direction: gap.direction, low: gap.lower, high: gap.upper,
          timestamp: candles[n].timestamp, index: n };
        break;
      }
    }
    if (!fvg) { stageDiagnostics.fvgWindowExpired++; continue; }
    stageDiagnostics.fvgFound++;
    const overlap = zoneOverlap(fvg, orderBlock);
    if (!overlap) continue;
    stageDiagnostics.overlapFound++;
    const equilibrium = (context.rangeLow + context.rangeHigh) / 2;
    if ((sweep.direction === "BUY" && overlap.high >= equilibrium) ||
        (sweep.direction === "SELL" && overlap.low <= equilibrium)) continue;
    stageDiagnostics.premiumDiscountPassed++;

    let entry = null;
    for (let e = fvg.index + 1; e <= setupDeadline; e++) {
      const c = candles[e];
      if (!isConfirmedArrayRetest(c, overlap, sweep.direction)) continue;
      if (!isWithinSession(c.timestamp, config.sessionTimezone, config.killZoneWindows)) continue;
      entry = { confirmed: true, retestConfirmed: true, price: c.close, timestamp: c.timestamp, index: e };
      break;
    }
    if (!entry) { stageDiagnostics.entryWindowExpired++; continue; }
    stageDiagnostics.retestConfirmed++;
    const stopPrice = sweep.direction === "BUY" ? sweep.extreme - config.stopBuffer : sweep.extreme + config.stopBuffer;
    const targetPrice = context.liquidityDraw;
    const validationInput = {
      direction: sweep.direction, entryTimeframe: timeframe, context,
      session: { inKillZone: true, window: config.sessionLabel || "CONFIGURED_KILL_ZONE" },
      sweep, mss, displacement,
      fvg: { ...fvg, low: fvg.low, high: fvg.high },
      orderBlock: { ...orderBlock, confirmed: true, timestamp: displacement.timestamp, confirmedAt: displacement.timestamp },
      entry, stopPrice, targetPrice
    };
    const validated = validateICTCourseSetup(validationInput, {
      mode, targetTolerancePrice: config.targetTolerancePrice ?? 0,
      minimumRiskReward: config.minimumRiskReward
    });
    if (validated.qualified) stageDiagnostics.validatorQualified++;
    else {
      stageDiagnostics.validatorRejected++;
      stageDiagnostics.validatorRejectionReasons[validated.reason] =
        (stageDiagnostics.validatorRejectionReasons[validated.reason] || 0) + 1;
    }
    candidates.push({ status: validated.qualified ? "CONFIRMED_RETEST" : "WAIT",
      reason: validated.reason, sweep, mss, displacement, fvg, orderBlock,
      overlap, entry, validation: validated, entryIndex: entry.index });
  }

  const latest = candidates.sort((a,b) => a.entryIndex - b.entryIndex).at(-1) || null;
  return { strategy: "ICT", signal: "WAIT", reason: latest?.reason || "NO_COMPLETE_CONFIRMED_COURSE_SEQUENCE",
    instrument, mode, timeframe, observations: { candidates, latest, stageDiagnostics } };
}

module.exports = { detectICTCourseCandles, validInput, pivotsConfirmedBefore, liquidityPools, findOrderBlock, zoneOverlap, isConfirmedArrayRetest, setupDeadlineIndex };
