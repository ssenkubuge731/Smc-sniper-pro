/**
 * CRT (Candle Range Theory) independent signal engine.
 * DEMO / SIGNAL-ONLY: no broker APIs, orders, position management, or execution.
 * A reference candle defines CRH/CRL. A completed sweep candle must wick
 * outside and close strictly back inside. LTF MSS + displacement + FVG/OB
 * retest are required before a signal can be emitted.
 */
"use strict";

const CRT_MODEL_VARIANTS = Object.freeze([
  "CLASSIC_3_CANDLE",
  "TWO_CANDLE",
  "INSIDE_BAR",
  "MULTIPLE_INSIDE_CANDLES",
  "MULTIPLE_CANDLE",
  "TIME_BASED_SESSION"
]);

function validateCRTModel(model = "CLASSIC_3_CANDLE") {
  const selected = typeof model === "string"
    ? model.trim().toUpperCase().replace(/[ -]+/g, "_")
    : "";
  if (!CRT_MODEL_VARIANTS.includes(selected)) {
    return { valid: false, reason: "CRT_MODEL_NOT_RECOGNIZED" };
  }
  if (!["CLASSIC_3_CANDLE", "TWO_CANDLE", "INSIDE_BAR", "MULTIPLE_INSIDE_CANDLES", "MULTIPLE_CANDLE", "TIME_BASED_SESSION"].includes(selected)) {
    return { valid: false, reason: "CRT_MODEL_VARIANT_NOT_IMPLEMENTED" };
  }
  return { valid: true, model: selected };
}

const CRT_TIMEFRAME_PAIRS = Object.freeze({
  SCALPING: Object.freeze({ M15: Object.freeze(["M1"]), H1: Object.freeze(["M5"]) }),
  INTRADAY: Object.freeze({ H4: Object.freeze(["M15", "M5"]), D1: Object.freeze(["H1", "M15"]) })
});

function validateCRTTimeframePair(mode, htfTimeframe, ltfTimeframe = null) {
  const selectedMode = typeof mode === "string" ? mode.toUpperCase() : "";
  const htf = typeof htfTimeframe === "string" ? htfTimeframe.toUpperCase() : "";
  const ltf = typeof ltfTimeframe === "string" ? ltfTimeframe.toUpperCase() : null;
  const modePairs = CRT_TIMEFRAME_PAIRS[selectedMode];
  if (!modePairs || !Object.prototype.hasOwnProperty.call(modePairs, htf)) {
    return { valid: false, reason: "CRT_TIMEFRAME_PAIR_NOT_APPROVED" };
  }
  if (!modePairs[htf].includes(ltf)) {
    return { valid: false, reason: "CRT_TIMEFRAME_PAIR_NOT_APPROVED" };
  }
  return { valid: true, mode: selectedMode, htfTimeframe: htf, ltfTimeframe: ltf };
}

const CRT_SESSIONS_NY = Object.freeze({
  ASIAN: [20 * 60, 24 * 60],
  LONDON_OPEN: [2 * 60, 5 * 60],
  NEW_YORK_AM: [7 * 60, 10 * 60],
  LONDON_CLOSE: [10 * 60, 12 * 60]
});

function validCandle(c) {
  return c && [c.open, c.high, c.low, c.close].every(Number.isFinite) &&
    c.high >= Math.max(c.open, c.close) &&
    c.low <= Math.min(c.open, c.close) && c.high >= c.low;
}

function getRange(reference) {
  if (!validCandle(reference)) return null;
  return {
    high: reference.high,
    low: reference.low,
    equilibrium: (reference.high + reference.low) / 2,
    size: reference.high - reference.low
  };
}

function classifySweep(reference, sweep) {
  const range = getRange(reference);
  if (!range || !validCandle(sweep) || range.size <= 0) {
    return { valid: false, reason: "INVALID_REFERENCE_OR_SWEEP_CANDLE" };
  }
  const sweptLow = sweep.low < range.low;
  const sweptHigh = sweep.high > range.high;
  const closesInside = sweep.close > range.low && sweep.close < range.high;
  if (sweptLow && sweptHigh) {
    return { valid: false, reason: "BOTH_SIDES_SWEPT" };
  }
  if (!sweptLow && !sweptHigh) {
    return { valid: false, reason: "NO_RANGE_SWEEP" };
  }
  if (!closesInside) {
    return {
      valid: false,
      reason: "CLOSE_OUTSIDE_OR_ON_BOUNDARY_INVALIDATION",
      direction: sweptLow ? "BUY" : "SELL"
    };
  }
  return {
    valid: true,
    direction: sweptLow ? "BUY" : "SELL",
    swept: sweptLow ? "CRL" : "CRH",
    range
  };
}

// Accept Unix seconds and milliseconds, ISO strings, and Date objects.
function normalizeTimestamp(timestamp) {
  if (timestamp instanceof Date) return timestamp.getTime();
  if (typeof timestamp === "number") {
    if (!Number.isFinite(timestamp)) return null;
    // Epoch values below 1e12 are conventionally seconds; larger are milliseconds.
    return Math.abs(timestamp) < 1e12 ? timestamp * 1000 : timestamp;
  }
  if (typeof timestamp === "string") {
    const parsed = Date.parse(timestamp);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

// Uses America/New_York wall-clock time, so EST/EDT shifts are handled by IANA rules.
function getNewYorkMinute(timestamp) {
  const normalized = normalizeTimestamp(timestamp);
  const date = normalized === null ? new Date(NaN) : new Date(normalized);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", hour: "2-digit", minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const hour = Number(parts.find(p => p.type === "hour").value);
  const minute = Number(parts.find(p => p.type === "minute").value);
  return hour * 60 + minute;
}

function validateCrtSessions(sessions) {
  return Array.isArray(sessions) && sessions.length > 0 &&
    sessions.every(name => typeof name === "string" &&
      Object.prototype.hasOwnProperty.call(CRT_SESSIONS_NY, name));
}

function isInCrtKillZone(timestamp, sessions = ["LONDON_OPEN", "NEW_YORK_AM"]) {
  if (!validateCrtSessions(sessions)) return false;
  const minute = getNewYorkMinute(timestamp);
  if (minute === null) return false;
  return sessions.some(name => {
    const window = CRT_SESSIONS_NY[name];
    return minute >= window[0] && minute < window[1];
  });
}

function candleTime(c) {
  if (!c) return null;
  return normalizeTimestamp(c.timestamp);
}

function validZoneEvidenceCandle(c) {
  return !!(c && c.completed === true &&
    [c.open,c.high,c.low,c.close].every(Number.isFinite) &&
    c.high >= Math.max(c.open,c.close,c.low) &&
    c.low <= Math.min(c.open,c.close,c.high) &&
    Number.isInteger(c.sourceIndex) &&
    normalizeTimestamp(c.timestamp) !== null);
}
function validateCRTEntryZoneProvenance(zone, ltf, side) {
  const p=zone&&zone.provenance;
  const displacement=p&&p.displacementCandle;
  const mssTime=normalizeTimestamp(ltf&&ltf.mssTimestamp);
  const displacementTime=normalizeTimestamp(ltf&&ltf.displacementTimestamp);
  const threshold=ltf&&ltf.displacementBodyRatioThreshold;
  if(!p||p.kind!==zone.type||!validZoneEvidenceCandle(displacement)||
    mssTime===null||displacementTime===null||
    normalizeTimestamp(displacement.timestamp)!==displacementTime||
    !(mssTime<displacementTime)||!Number.isFinite(threshold)||threshold<=0||threshold>1)
    return {valid:false,reason:"CRT_ENTRY_ZONE_PROVENANCE_INVALID"};
  const range=displacement.high-displacement.low;
  const ratio=range>0?Math.abs(displacement.close-displacement.open)/range:0;
  const directional=side==="BUY"?displacement.close>displacement.open:displacement.close<displacement.open;
  if(!directional||ratio<threshold)
    return {valid:false,reason:"CRT_ENTRY_ZONE_DISPLACEMENT_PROVENANCE_INVALID"};
  if(p.kind==="FVG"){
    const first=p.firstCandle,third=p.thirdCandle;
    if(!validZoneEvidenceCandle(first)||!validZoneEvidenceCandle(third)||
      first.sourceIndex+1!==displacement.sourceIndex||
      displacement.sourceIndex+1!==third.sourceIndex||
      !(normalizeTimestamp(first.timestamp)<displacementTime&&
        displacementTime<normalizeTimestamp(third.timestamp))||
      (side==="BUY"
        ? !(first.high<third.low&&zone.low===first.high&&zone.high===third.low)
        : !(first.low>third.high&&zone.low===third.high&&zone.high===first.low))||
      normalizeTimestamp(third.timestamp)>=normalizeTimestamp(ltf.retestTimestamp))
      return {valid:false,reason:"CRT_FVG_FORMATION_PROVENANCE_INVALID"};
    return {valid:true,formedAt:normalizeTimestamp(third.timestamp)};
  }
  if(p.kind==="OB"){
    const origin=p.originCandle,between=p.interveningCandles;
    if(!validZoneEvidenceCandle(origin)||!Array.isArray(between)||
      origin.sourceIndex>=displacement.sourceIndex||
      normalizeTimestamp(origin.timestamp)>=displacementTime||
      zone.low!==origin.low||zone.high!==origin.high||
      (side==="BUY"?!(origin.close<origin.open):!(origin.close>origin.open)))
      return {valid:false,reason:"CRT_OB_ORIGIN_PROVENANCE_INVALID"};
    let previous=origin;
    for(const candle of [...between,displacement]){
      if(!validZoneEvidenceCandle(candle)||candle.sourceIndex!==previous.sourceIndex+1||
        normalizeTimestamp(candle.timestamp)<=normalizeTimestamp(previous.timestamp)||
        (candle!==displacement&&(side==="BUY"?candle.close<candle.open:candle.close>candle.open)))
        return {valid:false,reason:"CRT_OB_SEQUENCE_PROVENANCE_INVALID"};
      previous=candle;
    }
    return {valid:true,formedAt:displacementTime};
  }
  return {valid:false,reason:"CRT_ENTRY_ZONE_PROVENANCE_INVALID"};
}

function validateLtfConfirmationSequence(anchorCandle, ltf) {
  const anchorTime = candleTime(anchorCandle);
  const mssTime = candleTime({ timestamp: ltf && ltf.mssTimestamp });
  const displacementTime = candleTime({ timestamp: ltf && ltf.displacementTimestamp });
  const retestTime = candleTime({ timestamp: ltf && ltf.retestTimestamp });
  if (anchorTime === null || mssTime === null || displacementTime === null || retestTime === null ||
      !(anchorTime < mssTime && mssTime < displacementTime && displacementTime < retestTime)) {
    return { valid: false, reason: "LTF_CONFIRMATION_CHRONOLOGY_INVALID" };
  }
  return { valid: true };
}

function validateThreeCandleSequence(reference, sweep, distribution, direction) {
  if (!validCandle(distribution)) {
    return { valid: false, reason: "DISTRIBUTION_CANDLE_MISSING_OR_INVALID" };
  }
  const t1 = candleTime(reference);
  const t2 = candleTime(sweep);
  const t3 = candleTime(distribution);
  if (t1 === null || t2 === null || t3 === null || !(t1 < t2 && t2 < t3)) {
    return { valid: false, reason: "THREE_CANDLE_CHRONOLOGY_INVALID" };
  }
  const directionalClose = direction === "BUY"
    ? distribution.close > distribution.open
    : distribution.close < distribution.open;
  if (!directionalClose) {
    return { valid: false, reason: "DISTRIBUTION_CANDLE_DIRECTION_NOT_CONFIRMED" };
  }
  return { valid: true };
}

function validateInsideBarSequence(reference, insideBar, sweep) {
  if (!validCandle(insideBar)) {
    return { valid: false, reason: "INSIDE_BAR_MISSING_OR_INVALID" };
  }
  const range = getRange(reference);
  if (!range || insideBar.high > range.high || insideBar.low < range.low) {
    return { valid: false, reason: "SECOND_CANDLE_NOT_INSIDE_REFERENCE_RANGE" };
  }
  const t1 = candleTime(reference);
  const t2 = candleTime(insideBar);
  const t3 = candleTime(sweep);
  if (t1 === null || t2 === null || t3 === null || !(t1 < t2 && t2 < t3)) {
    return { valid: false, reason: "INSIDE_BAR_SEQUENCE_CHRONOLOGY_INVALID" };
  }
  return { valid: true };
}

function validateMultipleInsideBarsSequence(reference, insideCandles, sweep) {
  if (!Array.isArray(insideCandles) || insideCandles.length < 2) {
    return { valid: false, reason: "MULTIPLE_INSIDE_CANDLES_REQUIRED" };
  }
  const range = getRange(reference);
  if (!range || insideCandles.some(c => !validCandle(c) ||
      c.high > range.high || c.low < range.low)) {
    return { valid: false, reason: "MULTIPLE_CANDLES_NOT_INSIDE_REFERENCE_RANGE" };
  }
  const times = [candleTime(reference), ...insideCandles.map(candleTime), candleTime(sweep)];
  if (times.some(t => t === null) || times.some((t, i) => i > 0 && t <= times[i - 1])) {
    return { valid: false, reason: "MULTIPLE_INSIDE_SEQUENCE_CHRONOLOGY_INVALID" };
  }
  return { valid: true, insideCount: insideCandles.length };
}

function validateMultipleCandleDistribution(reference, sweep, distributionCandles, direction) {
  if (!Array.isArray(distributionCandles) || distributionCandles.length < 2) {
    return { valid: false, reason: "MULTIPLE_DISTRIBUTION_CANDLES_REQUIRED" };
  }
  if (distributionCandles.some(c => !validCandle(c))) {
    return { valid: false, reason: "MULTIPLE_DISTRIBUTION_CANDLE_INVALID" };
  }
  const timestamps = [candleTime(reference), candleTime(sweep), ...distributionCandles.map(candleTime)];
  if (timestamps.some(t => t === null) ||
      timestamps.some((t, i) => i > 0 && t <= timestamps[i - 1])) {
    return { valid: false, reason: "MULTIPLE_CANDLE_SEQUENCE_CHRONOLOGY_INVALID" };
  }
  // No fixed candle count or expansion threshold is imposed. Require the
  // multi-candle sequence to finish with directional progress from its start.
  const first = distributionCandles[0];
  const last = distributionCandles[distributionCandles.length - 1];
  const directionalProgress = direction === "BUY"
    ? last.close > first.open
    : last.close < first.open;
  if (!directionalProgress) {
    return { valid: false, reason: "MULTIPLE_CANDLE_DISTRIBUTION_NOT_CONFIRMED" };
  }
  return { valid: true, candleCount: distributionCandles.length };
}

function getNewYorkWeekday(timestamp) {
  const normalized = normalizeTimestamp(timestamp);
  if (normalized === null) return null;
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" }).format(new Date(normalized));
  return ({ Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 })[weekday] ?? null;
}
function validateTimeBasedSession(reference, sweep, distribution, input) {
  const sessionModel = input.sessionModel || "SESSION_SWEEP";
  const sweepTime = candleTime(sweep), referenceTime = candleTime(reference);
  const sessionSweepTime = candleTime({ timestamp: input.killZoneTimestamp ?? sweep.timestamp });
  if (sweepTime === null || referenceTime === null || sessionSweepTime === null) return { valid: false, reason: "SESSION_CANDLE_TIMESTAMP_REQUIRED" };
  // One canonical setting: options.sessions. Legacy sessionNames is accepted
  // only when options.sessions is absent, preventing UI/engine disagreement.
  const configuredSessions = input.options && input.options.sessions !== undefined
    ? input.options.sessions
    : input.sessionNames !== undefined
      ? input.sessionNames
      : ["LONDON_OPEN", "NEW_YORK_AM"];
  if (!validateCrtSessions(configuredSessions)) {
    return { valid: false, reason: "SESSION_NAME_NOT_RECOGNIZED" };
  }
  if (!isInCrtKillZone(sessionSweepTime, configuredSessions)) return { valid: false, reason: "SESSION_SWEEP_OUTSIDE_SELECTED_WINDOW" };
  const side = classifySweep(reference, sweep).direction;
  if (sessionModel === "SESSION_SWEEP") return validateThreeCandleSequence(reference, sweep, distribution, side);
  if (sessionModel !== "TUESDAY_REVERSAL") return { valid: false, reason: "TIME_SESSION_MODEL_NOT_RECOGNIZED" };
  if (getNewYorkWeekday(referenceTime) !== 1 || getNewYorkWeekday(sessionSweepTime) !== 2)
    return { valid: false, reason: "TUESDAY_REVERSAL_REQUIRES_MONDAY_RANGE_AND_TUESDAY_SWEEP" };
  const distributionTime = candleTime(distribution), distributionDay = getNewYorkWeekday(distributionTime);
  if (distributionTime === null || ![3, 4].includes(distributionDay) || !(referenceTime < sweepTime && sweepTime < distributionTime))
    return { valid: false, reason: "TUESDAY_REVERSAL_DISTRIBUTION_MUST_FOLLOW_ON_WEDNESDAY_OR_THURSDAY" };
  if (!validCandle(distribution) || (side === "BUY" ? distribution.close <= distribution.open : distribution.close >= distribution.open))
    return { valid: false, reason: "DISTRIBUTION_CANDLE_DIRECTION_NOT_CONFIRMED" };
  return { valid: true, sessionModel };
}
function evaluateCRT(input) {
  const { reference, sweep, ltf = {}, options = {} } = input || {};
  const modelValidation = validateCRTModel(input && input.model);
  if (!modelValidation.valid) {
    return { signal: "WAIT", reason: modelValidation.reason };
  }
  const model = modelValidation.model;
  const classified = classifySweep(reference, sweep);
  if (!classified.valid) return { signal: "WAIT", reason: classified.reason };
  const side = classified.direction;
  const range = classified.range;
  const sequence = model === "CLASSIC_3_CANDLE"
    ? validateThreeCandleSequence(reference, sweep, input.distributionCandle, side)
    : model === "INSIDE_BAR"
      ? validateInsideBarSequence(reference, input.insideBar, sweep)
      : model === "MULTIPLE_INSIDE_CANDLES"
        ? validateMultipleInsideBarsSequence(reference, input.insideCandles, sweep)
        : model === "MULTIPLE_CANDLE"
          ? validateMultipleCandleDistribution(reference, sweep, input.distributionCandles, side)
          : model === "TIME_BASED_SESSION"
            ? validateTimeBasedSession(reference, sweep, input.distributionCandle, input)
            : (() => {
          const t1 = candleTime(reference);
          const t2 = candleTime(sweep);
          return t1 !== null && t2 !== null && t1 < t2
            ? { valid: true }
            : { valid: false, reason: "TWO_CANDLE_CHRONOLOGY_INVALID" };
        })();
  const hasTimeframeSelection = input.mode !== undefined ||
    input.htfTimeframe !== undefined || input.ltfTimeframe !== undefined;
  if (hasTimeframeSelection) {
    const timeframe = validateCRTTimeframePair(input.mode, input.htfTimeframe, input.ltfTimeframe);
    if (!timeframe.valid) {
      return { signal: "WAIT", reason: timeframe.reason, direction: side };
    }
  }
  if (!sequence.valid) return { signal: "WAIT", reason: sequence.reason, direction: side };

  // Prefer validating the manipulation candle's actual timestamp. A prevalidated
  // boolean remains available for adapters that perform session validation upstream.
  const sessionNames = options.sessions !== undefined
    ? options.sessions
    : input.sessionNames !== undefined
      ? input.sessionNames
      : ["LONDON_OPEN", "NEW_YORK_AM"];
  if (!validateCrtSessions(sessionNames)) {
    return { signal: "WAIT", reason: "SESSION_NAME_NOT_RECOGNIZED", direction: side };
  }
  const killZoneConfirmed = input.killZoneTimestamp !== undefined
    ? isInCrtKillZone(input.killZoneTimestamp, sessionNames)
    : model === "TIME_BASED_SESSION"
      ? isInCrtKillZone(sweep.timestamp, sessionNames)
      : input.killZoneValid === true;
  if (options.requireKillZone !== false && !killZoneConfirmed) {
    return { signal: "WAIT", reason: "KILL_ZONE_NOT_CONFIRMED", direction: side };
  }
  if (options.requireDailyBias && input.dailyBias !== side) {
    return { signal: "WAIT", reason: "DAILY_BIAS_MISMATCH", direction: side };
  }
  if (options.respectWeeklyLevels && (!input.weeklyContext ||
      input.weeklyContext.blocked === true)) {
    return { signal: "WAIT", reason: "WEEKLY_CONTEXT_BLOCK", direction: side };
  }
  if (options.tuesdaySweepOnly && input.weekday !== 2) {
    return { signal: "WAIT", reason: "TUESDAY_MODEL_ONLY", direction: side };
  }
  if (options.useTuesdayReversal && input.tuesdayReversalValid !== true) {
    return { signal: "WAIT", reason: "TUESDAY_REVERSAL_NOT_CONFIRMED", direction: side };
  }
  if (options.requireKeyLevelConfluence && input.keyLevelConfluence !== true) {
    return { signal: "WAIT", reason: "NO_KEY_LEVEL_CONFLUENCE", direction: side };
  }
  if (options.blockHighImpactNews && input.highImpactNews === true) {
    return { signal: "WAIT", reason: "HIGH_IMPACT_NEWS", direction: side };
  }
  if (options.requireRangeQuality && !(Number.isFinite(input.rangeQuality) &&
      input.rangeQuality >= (options.minimumRangeQuality ?? 0.25))) {
    return { signal: "WAIT", reason: "REFERENCE_RANGE_TOO_SMALL_OR_CHOPPY", direction: side };
  }

  const mss = side === "BUY"
    ? ltf.mss === "BULLISH" && Number.isFinite(ltf.brokenSwingHigh) &&
      Number.isFinite(ltf.close) && ltf.close > ltf.brokenSwingHigh
    : ltf.mss === "BEARISH" && Number.isFinite(ltf.brokenSwingLow) &&
      Number.isFinite(ltf.close) && ltf.close < ltf.brokenSwingLow;
  if (!mss) return { signal: "WAIT", reason: "LTF_MSS_NOT_CONFIRMED", direction: side };
  if (ltf.displacement !== true) {
    return { signal: "WAIT", reason: "LTF_DISPLACEMENT_NOT_CONFIRMED", direction: side };
  }
  const defaultLtfAnchor = model === "CLASSIC_3_CANDLE" || model === "TIME_BASED_SESSION" ? input.distributionCandle : model === "MULTIPLE_CANDLE" ? input.distributionCandles[input.distributionCandles.length - 1] : sweep;
  const ltfAnchor = input.ltfAnchor || defaultLtfAnchor;
  const ltfSequence = validateLtfConfirmationSequence(ltfAnchor, ltf);
  if (!ltfSequence.valid) {
    return { signal: "WAIT", reason: ltfSequence.reason, direction: side };
  }

  const zone = ltf.entryZone;
  if (!zone || !["FVG", "OB"].includes(zone.type) ||
      !Number.isFinite(zone.low) || !Number.isFinite(zone.high) ||
      zone.high <= zone.low || zone.retested !== true) {
    return { signal: "WAIT", reason: "FVG_OR_OB_RETEST_NOT_CONFIRMED", direction: side };
  }
  const zoneProvenance = validateCRTEntryZoneProvenance(zone,ltf,side);
  if(!zoneProvenance.valid)
    return { signal:"WAIT", reason:zoneProvenance.reason, direction:side };
  // A boolean retested flag is insufficient: require the completed candle
  // that crossed the zone midpoint and bind it to the retest timestamp.
  const retestCandle = ltf.retestCandle;
  const midpoint = (zone.low + zone.high) / 2;
  const retestTime = retestCandle && normalizeTimestamp(retestCandle.timestamp);
  const displacementTime = normalizeTimestamp(ltf.displacementTimestamp);
  const validRetestEvidence = !!(
    retestCandle && retestCandle.completed === true &&
    [retestCandle.open, retestCandle.high, retestCandle.low, retestCandle.close].every(Number.isFinite) &&
    retestCandle.high >= Math.max(retestCandle.open, retestCandle.close, retestCandle.low) &&
    retestCandle.low <= Math.min(retestCandle.open, retestCandle.close, retestCandle.high) &&
    retestTime !== null && displacementTime !== null &&
    retestTime === normalizeTimestamp(ltf.retestTimestamp) &&
    retestTime > displacementTime &&
    retestTime > zoneProvenance.formedAt &&
    retestCandle.low <= midpoint && retestCandle.high >= midpoint
  );
  if (!validRetestEvidence) {
    return { signal: "WAIT", reason: "LTF_RETEST_CANDLE_EVIDENCE_INVALID", direction: side };
  }
  if (Number.isFinite(ltf.currentPrice) &&
      (ltf.currentPrice < zone.low || ltf.currentPrice > zone.high)) {
    return { signal: "WAIT", reason: "PRICE_NOT_IN_ENTRY_ZONE", direction: side };
  }

  const sweepExtreme = side === "BUY" ? sweep.low : sweep.high;
  const structureExtreme = side === "BUY" ? ltf.mssSwingLow : ltf.mssSwingHigh;
  const structureStopValid = Number.isFinite(structureExtreme) &&
    (side === "BUY" ? structureExtreme < zone.low : structureExtreme > zone.high);
  const brokenPivot = ltf.mssBrokenPivot;
  const stopPivot = ltf.mssStopPivot;
  const mssIndex = ltf.mssIndex;
  const expectedBrokenType = side === "BUY" ? "HIGH" : "LOW";
  const expectedStopType = side === "BUY" ? "LOW" : "HIGH";
  const brokenTime = brokenPivot && normalizeTimestamp(brokenPivot.timestamp);
  const stopTime = stopPivot && normalizeTimestamp(stopPivot.timestamp);
  const mssTime = normalizeTimestamp(ltf.mssTimestamp);
  const stopProvenanceValid = !!(
    stopPivot && brokenPivot &&
    brokenPivot.type === expectedBrokenType &&
    stopPivot.type === expectedStopType &&
    Number.isFinite(brokenPivot.price) && Number.isFinite(stopPivot.price) &&
    brokenPivot.price === (side === "BUY" ? ltf.brokenSwingHigh : ltf.brokenSwingLow) &&
    stopPivot.price === structureExtreme &&
    Number.isInteger(brokenPivot.index) && Number.isInteger(stopPivot.index) &&
    Number.isInteger(brokenPivot.confirmedAt) && Number.isInteger(stopPivot.confirmedAt) &&
    Number.isInteger(mssIndex) &&
    brokenPivot.index < stopPivot.index && stopPivot.index < mssIndex &&
    brokenPivot.confirmedAt < mssIndex && stopPivot.confirmedAt < mssIndex &&
    brokenTime !== null && stopTime !== null && mssTime !== null &&
    brokenTime < stopTime && stopTime < mssTime
  );
  if (options.useMssSwingStop === true && (!structureStopValid || !stopProvenanceValid)) {
    return { signal: "WAIT", reason: "MSS_STOP_PIVOT_NOT_CONFIRMED_OR_INVALID", direction: side };
  }
  const useStructureStop = options.useMssSwingStop === true && structureStopValid && stopProvenanceValid;
  const stopLoss = useStructureStop ? structureExtreme : sweepExtreme;
  const entry = Number.isFinite(ltf.entryPrice) ? ltf.entryPrice :
    (zone.low + zone.high) / 2;
  const entryInsideZone = entry >= zone.low && entry <= zone.high;
  const stopOnCorrectSide = side === "BUY" ? stopLoss < entry : stopLoss > entry;
  if (!entryInsideZone || !stopOnCorrectSide) {
    return { signal: "WAIT", reason: "INVALID_ENTRY_OR_STOP_GEOMETRY", direction: side };
  }
  const risk = Math.abs(entry - stopLoss);
  if (!(risk > 0)) return { signal: "WAIT", reason: "INVALID_STOP_DISTANCE", direction: side };

  const tp1 = range.equilibrium;
  const tp2 = side === "BUY" ? range.high : range.low;
  const targetsOnCorrectSide = side === "BUY"
    ? tp1 > entry && tp2 > entry
    : tp1 < entry && tp2 < entry;
  if (!targetsOnCorrectSide) {
    return { signal: "WAIT", reason: "REFERENCE_TARGETS_NOT_AHEAD_OF_ENTRY", direction: side };
  }
  const external = side === "BUY" ? input.nextBuySideLiquidity : input.nextSellSideLiquidity;
  const tp3 = Number.isFinite(external) &&
    (side === "BUY" ? external > tp2 : external < tp2) ? external : null;
  const rr = Math.abs(tp2 - entry) / risk;
  const minimumRR = options.minimumRR ?? 2;
  if (rr < minimumRR) {
    return { signal: "WAIT", reason: "MINIMUM_RR_NOT_MET", direction: side, rr };
  }

  return {
    signal: side,
    reason: "CRT_SWEEP_MSS_DISPLACEMENT_RETEST_CONFIRMED",
    setup: model === "CLASSIC_3_CANDLE" ? "THREE_CANDLE_AMD" : model === "INSIDE_BAR" ? "INSIDE_BAR" : model === "MULTIPLE_INSIDE_CANDLES" ? "MULTIPLE_INSIDE_CANDLES" : model === "MULTIPLE_CANDLE" ? "MULTIPLE_CANDLE" : model === "TIME_BASED_SESSION" ? (input.sessionModel || "SESSION_SWEEP") : "TWO_CANDLE",
    direction: side,
    swept: classified.swept,
    range,
    entry,
    stopLoss,
    targets: { tp1, tp2, tp3 },
    rr,
    entryZone: { type: zone.type, low: zone.low, high: zone.high },
    execution: "SIGNAL_ONLY_DEMO"
  };
}

const CRT_ENGINE_API = {
  CRT_SESSIONS_NY,
  CRT_MODEL_VARIANTS,
  validateCRTModel,
  CRT_TIMEFRAME_PAIRS,
  validateCRTTimeframePair,
  getRange,
  classifySweep,
  getNewYorkMinute,
  isInCrtKillZone,
  validateLtfConfirmationSequence,
  evaluateCRT
};
if (typeof module !== "undefined" && module.exports) module.exports = CRT_ENGINE_API;
if (typeof globalThis !== "undefined") globalThis.CRTSignalEngine = CRT_ENGINE_API;
