/**
 * PDF-aligned ICT complete-model gate.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 *
 * Implements the 2026 course's core sequence as an explicit, review-only
 * candle evaluator. No inferred session hours, bias, liquidity draw or risk
 * settings are supplied by defaults.
 */
"use strict";

const {
  validCandle, normalizeTimestamp, classifyPremiumDiscount,
  isWithinSession, detectOrderBlock
} = require("./ict-engine");
const { analyzeICTCandles } = require("./ict-market-data");

function wait(reason, details = {}) {
  return { strategy: "ICT", signal: "WAIT", reason, ...details };
}

function validContext(context) {
  if (!context || normalizeTimestamp(context.asOfTimestamp) === null ||
      !["BUY", "SELL"].includes(context.structureBias) ||
      !context.draw || context.draw.direction !== context.structureBias ||
      context.draw.untapped !== true || !Number.isFinite(context.draw.targetPrice) ||
      !context.dealingRange || !Number.isFinite(context.dealingRange.low) ||
      !Number.isFinite(context.dealingRange.high) ||
      context.dealingRange.low >= context.dealingRange.high) return false;
  return true;
}

function intersects(a, b) {
  return a && b && Number.isFinite(a.lower) && Number.isFinite(a.upper) &&
    Number.isFinite(b.lower) && Number.isFinite(b.upper) &&
    Math.max(a.lower, b.lower) <= Math.min(a.upper, b.upper);
}

function validateContextAvailability(candles, context, endIndex = candles?.length) {
  if (!Array.isArray(candles) || !candles.length || !validContext(context)) {
    return "CLEAR_HTF_BIAS_AND_UNTAPPED_DRAW_REQUIRED";
  }
  const activeLength = Math.min(candles.length, Number.isInteger(endIndex) ? endIndex : candles.length);
  if (activeLength < 1) return "CLEAR_HTF_BIAS_AND_UNTAPPED_DRAW_REQUIRED";
  const asOf = normalizeTimestamp(context.asOfTimestamp);
  const lastTime = normalizeTimestamp(candles[activeLength - 1].timestamp);
  if (asOf > lastTime) return "HTF_CONTEXT_FROM_FUTURE";
  const direction = context.structureBias;
  for (let i = 0; i < activeLength; i += 1) {
    const candle = candles[i];
    if (normalizeTimestamp(candle.timestamp) <= asOf) continue;
    if (direction === "BUY" ? candle.high >= context.draw.targetPrice : candle.low <= context.draw.targetPrice) {
      return "DRAW_ON_LIQUIDITY_ALREADY_TAPPED";
    }
  }
  return null;
}

function evaluateICTPdfModel(input = {}) {
  const { instrument, mode, timeframe, candles, context, config = {} } = input;
  if (!instrument) return wait("MISSING_INSTRUMENT");
  const allowedTimeframes = { scalping: ["M1", "M5"], intraday: ["M1", "M5", "M15", "M30", "H1"] };
  if (!allowedTimeframes[mode]) return wait("UNSUPPORTED_MODE");
  if (!allowedTimeframes[mode].includes(timeframe)) return wait("TIMEFRAME_NOT_ALLOWED");
  const activeLength = Number.isInteger(input.endIndex) ? input.endIndex : candles?.length;
  if (!Array.isArray(candles) || !Number.isInteger(activeLength) || activeLength < 8 || activeLength > candles.length) {
    return wait("INVALID_CANDLE_SERIES");
  }
  if (input.prevalidated !== true) {
    for (let i = 0; i < activeLength; i += 1) {
      if (!validCandle(candles[i]) || !Number.isFinite(candles[i].timestamp)) return wait("INVALID_CANDLE_SERIES");
      if (i && candles[i].timestamp <= candles[i - 1].timestamp) return wait("CANDLES_NOT_CHRONOLOGICAL");
    }
  }
  if (!validContext(context)) return wait("CLEAR_HTF_BIAS_AND_UNTAPPED_DRAW_REQUIRED");

  const required = ["swingLookback", "liquidityTolerance", "displacementBodyRatio",
    "minimumDisplacementRange", "fvgInvalidationRule", "setupInvalidationRule",
    "maximumSetupAgeBars", "sessionTimezone", "killZoneWindows",
    "minimumRiskReward", "stopBuffer"];
  const missing = required.filter(k => config[k] === undefined || config[k] === null);
  if (missing.length) return wait("PDF_MODEL_CONFIGURATION_REQUIRED", { missingConfig: missing });
  if (!Array.isArray(config.killZoneWindows) || !config.killZoneWindows.length ||
      !Number.isFinite(config.minimumRiskReward) || config.minimumRiskReward <= 0 ||
      (config.orderBlockBounds !== undefined && !["BODY", "FULL_CANDLE"].includes(config.orderBlockBounds)) ||
      !Number.isFinite(config.stopBuffer) || config.stopBuffer < 0) {
    return wait("INVALID_PDF_MODEL_CONFIGURATION");
  }

  const observed = input.precomputedObservations
    ? { signal:"WAIT", observations:input.precomputedObservations, reason:input.precomputedObservations.latestSequence?.reason || "NO_CONFIRMED_LIQUIDITY_SWEEP" }
    : analyzeICTCandles({ instrument, mode, timeframe, candles:activeLength === candles.length ? candles : candles.slice(0, activeLength), config });
  if (observed.signal !== "WAIT" || observed.reason === "UNSUPPORTED_MODE" ||
      observed.reason === "TIMEFRAME_NOT_ALLOWED") return wait(observed.reason);
  const sequences = observed.observations?.sequences || [];
  const sequence = [...sequences].reverse().find(s =>
    s.sweep && s.mss && s.displacement && s.fvg &&
    ["FVG_FRESH", "PARTIALLY_MITIGATED"].includes(s.status));
  if (!sequence) return wait(observed.reason || "COMPLETE_SWEEP_MSS_DISPLACEMENT_FVG_SEQUENCE_NOT_FOUND",
    { observations: observed.observations || null });

  const direction = context.structureBias;
  const contextAvailabilityError = Object.prototype.hasOwnProperty.call(input, "contextAvailabilityError")
    ? input.contextAvailabilityError
    : validateContextAvailability(candles, context, activeLength);
  if (contextAvailabilityError) return wait(contextAvailabilityError);
  if (sequence.sweep.direction !== direction || context.draw.direction !== direction) {
    return wait("DRAW_AND_SWEEP_DIRECTION_CONFLICT");
  }
  if (direction === "BUY" && context.draw.targetPrice <= candles[activeLength - 1].close ||
      direction === "SELL" && context.draw.targetPrice >= candles[activeLength - 1].close) {
    return wait("DRAW_TARGET_NOT_IN_DIRECTION");
  }

  const range = context.dealingRange;
  const last = candles[activeLength - 1];
  const pd = classifyPremiumDiscount(last.close, range.low, range.high);
  if (!pd || pd.zone === "EQUILIBRIUM" ||
      (direction === "BUY" && pd.zone !== "DISCOUNT") ||
      (direction === "SELL" && pd.zone !== "PREMIUM")) {
    return wait("ENTRY_NOT_IN_CORRECT_PREMIUM_DISCOUNT_HALF", { premiumDiscount: pd });
  }

  // The owner's first supplied model is sweep + MSS + displacement + FVG.
  // An order block is an optional confluence, never a mandatory gate for this
  // model. If a valid OB overlaps the FVG, use the overlap as a tighter zone;
  // otherwise retain the FVG as the entry zone rather than rejecting the setup.
  const ob = config.orderBlockBounds
    ? detectOrderBlock(candles, sequence.displacement.index, direction, config.orderBlockBounds)
    : null;
  let entryZone = { lower: sequence.fvg.lower, upper: sequence.fvg.upper };
  let orderBlockConfluence = false;
  if (ob && intersects(sequence.fvg, ob)) {
    const overlap = { lower: Math.max(sequence.fvg.lower, ob.lower),
      upper: Math.min(sequence.fvg.upper, ob.upper) };
    if (overlap.lower < overlap.upper) {
      entryZone = overlap;
      orderBlockConfluence = true;
    }
  }
  if (last.close < entryZone.lower || last.close > entryZone.upper) {
    return wait("WAITING_FOR_FVG_RETRACE", {
      fvg: sequence.fvg, orderBlock: ob, orderBlockConfluence, entryZone
    });
  }

  if (!isWithinSession(last.timestamp, config.sessionTimezone, config.killZoneWindows)) {
    return wait("OUTSIDE_CONFIGURED_KILL_ZONE");
  }
  if (config.requireOTE === true) {
    const ote = context.oteBand;
    if (!ote || !Number.isFinite(ote.lower) || !Number.isFinite(ote.upper) ||
        last.close < ote.lower || last.close > ote.upper) return wait("OPTIONAL_OTE_CONFLUENCE_NOT_MET");
  }

  const sweepCandle = candles[sequence.sweep.index];
  if (!sweepCandle) return wait("SWEEP_CANDLE_MISSING");
  // Structural stop is anchored to the originating sweep extreme as specified
  // by the supplied model; OB bounds do not silently widen or redefine risk.
  const stop = direction === "BUY"
    ? sweepCandle.low - config.stopBuffer
    : sweepCandle.high + config.stopBuffer;
  const risk = direction === "BUY" ? last.close - stop : stop - last.close;
  const reward = direction === "BUY"
    ? context.draw.targetPrice - last.close
    : last.close - context.draw.targetPrice;
  if (!(risk > 0) || !(reward > 0)) return wait("INVALID_STRUCTURAL_RISK_GEOMETRY");
  const riskReward = reward / risk;
  if (riskReward < config.minimumRiskReward) {
    return wait("RISK_REWARD_BELOW_CONFIGURED_MINIMUM", { riskReward });
  }

  return {
    strategy: "ICT", signal: direction, reason: "ICT_PDF_CORE_MODEL_CONFIRMED",
    mode, timeframe, instrument, entryPrice: last.close, entryTimestamp: normalizeTimestamp(last.timestamp),
    stopPrice: stop, targetPrice: context.draw.targetPrice, targetType: context.draw.type || "DRAW_ON_LIQUIDITY",
    riskReward, premiumDiscount: pd.zone,
    confirmations: ["HTF_STRUCTURE_BIAS", "UNTAPPED_DRAW_ON_LIQUIDITY", "KILL_ZONE",
      "LIQUIDITY_SWEEP", "MSS", "DISPLACEMENT", "FVG", "PREMIUM_DISCOUNT",
      "FVG_RETRACE", ...(orderBlockConfluence ? ["ORDER_BLOCK_CONFLUENCE"] : [])],
    entryModel: "SWEEP_MSS_FVG",
    levels: { sweepLevel: sequence.sweep.level, sweepExtreme: direction === "BUY" ? sweepCandle.low : sweepCandle.high,
      mssLevel: sequence.mss.level, fvg: sequence.fvg, orderBlock: ob, orderBlockConfluence, entryZone },
    eventTimestamps: { sweep: sequence.sweep.timestamp, mss: sequence.mss.timestamp,
      displacement: sequence.displacement.timestamp, fvg: sequence.fvg.timestamp,
      entry: last.timestamp },
    // Preserve the exact sequence selected by the model gate. Diagnostics
    // must never substitute a later "latest" sequence from the replay engine.
    setupSnapshot: {
      sweep: sequence.sweep,
      structuralPivot: sequence.structuralPivot || null,
      mss: sequence.mss,
      displacement: sequence.displacement,
      fvg: sequence.fvg,
      status: sequence.status,
      setupReason: sequence.reason,
      setupLifecycle: sequence.setupLifecycle || null,
      setupInvalidation: sequence.setupInvalidation || null,
      fvgLifecycle: sequence.fvgLifecycle || null
    },
    notes: { silverBullet: "NOT_REQUIRED", ote: config.requireOTE === true ? "REQUIRED_BY_CONFIG" : "OPTIONAL",
      execution: "SIGNAL_ONLY_NO_ORDER_EXECUTION" }
  };
}

module.exports = { evaluateICTPdfModel, validContext, intersects, validateContextAvailability };
