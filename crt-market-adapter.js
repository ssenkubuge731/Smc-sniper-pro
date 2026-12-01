"use strict";

(function crtMarketAdapterScope() {

// Adapter boundary between website OHLC data and the independent CRT engine.
// It accepts only explicitly role-assigned, completed candles. It never infers
// candle roles or fabricates LTF confirmations from raw OHLC.
const CRT_ENGINE = typeof module !== "undefined" && module.exports
  ? require("./crt-engine") : globalThis.CRTSignalEngine;
const CRT_LTF = typeof module !== "undefined" && module.exports
  ? require("./crt-ltf-detector") : globalThis.CRTLtfDetector;
const { evaluateCRT, validateCRTModel, validateCRTTimeframePair, CRT_SESSIONS_NY, classifySweep, getRange } = CRT_ENGINE;
const { detectCRTLtfEvidence } = CRT_LTF;

function marketTimestamp(candle) {
  if (!candle || typeof candle !== "object") return null;
  const value = candle.timestamp !== undefined ? candle.timestamp
    : candle.epoch !== undefined ? candle.epoch
      : candle.open_time !== undefined ? candle.open_time
        : candle.time;
  if (value === undefined || value === null || value === "") return null;
  return value;
}


function timestampMilliseconds(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.abs(value) < 1e12 ? value * 1000 : value;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function validateCandleTimestampOrder(candles) {
  if (!Array.isArray(candles)) return { valid: false, reason: "CRT_HTF_CANDLES_REQUIRED" };
  let previous = null;
  for (let i = 0; i < candles.length; i++) {
    const value = timestampMilliseconds(marketTimestamp(candles[i]));
    if (value === null || (previous !== null && value <= previous)) {
      return { valid: false, reason: "CRT_HTF_CANDLE_TIMESTAMP_ORDER_INVALID", index: i };
    }
    previous = value;
  }
  return { valid: true };
}

// HTF candle timestamps represent candle OPEN times. Prefer the feed's
// explicit close boundary when supplied. D1 candles must provide that boundary:
// broker daily bars can be 23/25 hours across server DST changes and may not
// close at open + 24h. Intraday periods use elapsed duration only when the feed
// has no explicit boundary. Subtract 1ms because the LTF detector uses > anchor.
function htfCloseAnchorTimestamp(candle, timeframe) {
  if (!candle || typeof candle !== "object") return null;
  const explicitClose = candle.closeTimestamp !== undefined ? candle.closeTimestamp
    : candle.close_timestamp !== undefined ? candle.close_timestamp
      : candle.closeTime !== undefined ? candle.closeTime
        : candle.close_time !== undefined ? candle.close_time
          : candle.end_time !== undefined ? candle.end_time
            : candle.period_end;
  const openedAt = timestampMilliseconds(marketTimestamp(candle));
  if (openedAt === null) return null;
  if (explicitClose !== undefined && explicitClose !== null && explicitClose !== "") {
    const closedAt = timestampMilliseconds(explicitClose);
    if (closedAt === null || closedAt <= openedAt) return null;
    return new Date(closedAt - 1).toISOString();
  }
  const normalizedTimeframe = String(timeframe || "").toUpperCase();
  if (normalizedTimeframe === "D1") return null;
  const durationByTimeframe = {
    M15: 15 * 60 * 1000,
    H1: 60 * 60 * 1000,
    H4: 4 * 60 * 60 * 1000
  };
  const duration = durationByTimeframe[normalizedTimeframe];
  if (!duration) return null;
  return new Date(openedAt + duration - 1).toISOString();
}

function newYorkSessionParts(value) {
  const milliseconds = timestampMilliseconds(value);
  if (milliseconds === null) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(milliseconds));
  const get = type => parts.find(part => part.type === type)?.value;
  return {
    date: get("year") + "-" + get("month") + "-" + get("day"),
    minute: Number(get("hour")) * 60 + Number(get("minute")),
    milliseconds
  };
}

// Select the earliest completed HTF candle whose OPEN timestamp falls inside
// a selected New York session. With multiple dates, use the latest available
// session instance unless the caller supplies sessionDate (YYYY-MM-DD).
function selectSessionReferenceCandle(candles, sessions = ["LONDON_OPEN", "NEW_YORK_AM"], sessionDate = null) {
  if (!Array.isArray(candles) || !candles.length ||
      !Array.isArray(sessions) || !sessions.length ||
      !sessions.every(name => Object.prototype.hasOwnProperty.call(CRT_SESSIONS_NY, name))) {
    return { valid: false, reason: "CRT_SESSION_REFERENCE_INPUT_INVALID" };
  }
  const order = validateCandleTimestampOrder(candles);
  if (!order.valid) return order;
  const candidates = [];
  for (const source of candles) {
    if (!source || source.completed !== true) continue;
    const time = newYorkSessionParts(marketTimestamp(source));
    if (!time || (sessionDate && time.date !== sessionDate)) continue;
    for (const name of sessions) {
      const [start, end] = CRT_SESSIONS_NY[name];
      if (time.minute >= start && time.minute < end) {
        candidates.push({ source, session: name, date: time.date, milliseconds: time.milliseconds });
      }
    }
  }
  if (!candidates.length) return { valid: false, reason: "CRT_SESSION_REFERENCE_CANDLE_NOT_FOUND" };
  const latestDate = sessionDate || candidates.reduce((latest, item) => item.date > latest ? item.date : latest, "");
  const latestSessionCandidates = candidates.filter(item => item.date === latestDate);
  latestSessionCandidates.sort((a, b) => a.milliseconds - b.milliseconds);
  const first = latestSessionCandidates[0];
  const mapped = mapCompletedCandle(first.source, "reference");
  if (!mapped.valid) return mapped;
  return {
    valid: true,
    candle: mapped.candle,
    session: first.session,
    sessionDate: first.date
  };
}

function mapCompletedCandle(candle, role) {
  if (!candle || typeof candle !== "object" || candle.completed !== true) {
    return { valid: false, reason: "CRT_COMPLETED_CANDLE_REQUIRED", role };
  }
  const timestamp = marketTimestamp(candle);
  const closeBoundary = candle.closeTimestamp !== undefined ? candle.closeTimestamp
    : candle.close_timestamp !== undefined ? candle.close_timestamp
      : candle.closeTime !== undefined ? candle.closeTime
        : candle.close_time !== undefined ? candle.close_time
          : candle.end_time !== undefined ? candle.end_time
            : candle.period_end;
  const mapped = {
    timestamp,
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    ...(closeBoundary !== undefined ? { closeTimestamp: closeBoundary } : {})
  };
  if (timestamp === null || ![mapped.open, mapped.high, mapped.low, mapped.close].every(Number.isFinite) ||
      mapped.high < Math.max(mapped.open, mapped.close, mapped.low) ||
      mapped.low > Math.min(mapped.open, mapped.close, mapped.high)) {
    return { valid: false, reason: "CRT_CANDLE_DATA_INVALID", role };
  }
  return { valid: true, candle: mapped };
}

function mapLtfConfirmations(ltf, anchorRole) {
  if (!ltf || typeof ltf !== "object") {
    return { valid: false, reason: "CRT_LTF_CONFIRMATIONS_REQUIRED" };
  }
  const mapped = { ...ltf };
  for (const field of ["mssTimestamp", "displacementTimestamp", "retestTimestamp"]) {
    const value = ltf[field];
    if (value === undefined || value === null || value === "") {
      return { valid: false, reason: "CRT_LTF_CONFIRMATION_TIMESTAMP_REQUIRED", field };
    }
    mapped[field] = value;
  }
  return { valid: true, ltf: mapped, anchorRole };
}

function prepareCRTInput(payload = {}) {
  const modelResult = validateCRTModel(payload.model);
  if (!modelResult.valid) return { valid: false, reason: modelResult.reason };
  const mode = payload.mode;
  const timeframe = validateCRTTimeframePair(mode, payload.htfTimeframe, payload.ltfTimeframe);
  if (!timeframe.valid) return { valid: false, reason: timeframe.reason };

  const selectedSessions = payload.options && Array.isArray(payload.options.sessions)
    ? payload.options.sessions
    : Array.isArray(payload.sessionNames) ? payload.sessionNames : ["LONDON_OPEN", "NEW_YORK_AM"];
  let sessionReference = null;
  if (!payload.reference) {
    sessionReference = selectSessionReferenceCandle(
      payload.htfCandles, selectedSessions, payload.sessionDate || null
    );
    if (!sessionReference.valid) return sessionReference;
  }
  const roles = ["reference", "sweep"];
  if (modelResult.model === "CLASSIC_3_CANDLE" || modelResult.model === "TIME_BASED_SESSION") {
    roles.push("distributionCandle");
  } else if (modelResult.model === "INSIDE_BAR") {
    roles.push("insideBar");
  } else if (modelResult.model === "MULTIPLE_INSIDE_CANDLES") {
    roles.push("insideCandles");
  } else if (modelResult.model === "MULTIPLE_CANDLE") {
    roles.push("distributionCandles");
  }

  const mapped = {
    model: modelResult.model,
    mode,
    htfTimeframe: payload.htfTimeframe,
    ltfTimeframe: payload.ltfTimeframe,
    options: payload.options && typeof payload.options === "object" ? { ...payload.options } : {}
  };
  for (const role of roles) {
    if (role === "insideCandles" || role === "distributionCandles") {
      const source = payload[role];
      if (!Array.isArray(source) || source.length < 2) {
        return { valid: false, reason: role === "insideCandles"
          ? "MULTIPLE_INSIDE_CANDLES_REQUIRED" : "MULTIPLE_DISTRIBUTION_CANDLES_REQUIRED", role };
      }
      const list = [];
      for (let i = 0; i < source.length; i++) {
        const item = mapCompletedCandle(source[i], role + "[" + i + "]");
        if (!item.valid) return item;
        list.push(item.candle);
      }
      mapped[role] = list;
    } else if (role === "reference" && sessionReference) {
      mapped.reference = sessionReference.candle;
    } else {
      const item = mapCompletedCandle(payload[role], role);
      if (!item.valid) return item;
      mapped[role] = item.candle;
    }
  }

  const anchorRole = modelResult.model === "CLASSIC_3_CANDLE" ||
    modelResult.model === "TIME_BASED_SESSION" ? "distributionCandle" :
    modelResult.model === "MULTIPLE_CANDLE" ? "distributionCandles" : "sweep";
  const sourceAnchor = payload.ltfAnchor !== undefined ? payload.ltfAnchor
    : anchorRole === "distributionCandle" ? payload.distributionCandle
      : anchorRole === "distributionCandles" && Array.isArray(payload.distributionCandles)
        ? payload.distributionCandles[payload.distributionCandles.length - 1]
        : payload.sweep;
  const anchor = mapCompletedCandle(sourceAnchor, "ltfAnchor");
  if (!anchor.valid) return anchor;
  const closeAnchor = htfCloseAnchorTimestamp(sourceAnchor, payload.htfTimeframe);
  if (closeAnchor === null) {
    return { valid: false, reason: "CRT_HTF_CLOSE_BOUNDARY_UNAVAILABLE", role: "ltfAnchor" };
  }
  mapped.ltfAnchor = { ...anchor.candle, timestamp: closeAnchor };

  const ltfResult = mapLtfConfirmations(payload.ltf, anchorRole);
  if (!ltfResult.valid) return ltfResult;
  mapped.ltf = ltfResult.ltf;

  for (const field of ["nextBuySideLiquidity", "nextSellSideLiquidity", "dailyBias",
    "weeklyContext", "highImpactNews", "rangeQuality", "sessionModel", "sessionNames",
    "killZoneTimestamp", "killZoneValid", "weekday", "keyLevelConfluence",
    "tuesdayReversalValid"]) {
    if (payload[field] !== undefined) mapped[field] = payload[field];
  }
  return { valid: true, input: mapped, anchorRole, sessionReference };
}


function newYorkWeekday(value) {
  const milliseconds = timestampMilliseconds(value);
  if (milliseconds === null) return null;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", weekday: "long"
  }).format(new Date(milliseconds));
}

function shiftCalendarDate(date, days) {
  const parts = date.split("-").map(Number);
  const value = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return value.toISOString().slice(0, 10);
}

function isInSelectedSession(value, sessions) {
  const time = newYorkSessionParts(value);
  if (!time) return false;
  return sessions.some(name => {
    const window = CRT_SESSIONS_NY[name];
    return window && time.minute >= window[0] && time.minute < window[1];
  });
}

function detectTuesdayReversal(payload, model) {
  if (!Array.isArray(payload.htfCandles)) {
    return { valid: false, signal: "WAIT", reason: "CRT_HTF_CANDLES_REQUIRED" };
  }
  const candleOrder = validateCandleTimestampOrder(payload.htfCandles);
  if (!candleOrder.valid) return { ...candleOrder, signal: "WAIT" };
  const selectedSessions = payload.options && Array.isArray(payload.options.sessions)
    ? payload.options.sessions
    : Array.isArray(payload.sessionNames) ? payload.sessionNames : ["LONDON_OPEN", "NEW_YORK_AM"];
  if (!selectedSessions.length || !selectedSessions.every(name =>
    Object.prototype.hasOwnProperty.call(CRT_SESSIONS_NY, name))) {
    return { valid: false, signal: "WAIT", reason: "CRT_SESSION_SELECTION_INVALID" };
  }
  const completed = payload.htfCandles.map((source, index) => {
    const mapped = mapCompletedCandle(source, "htfCandles[" + index + "]");
    if (!mapped.valid) return null;
    const milliseconds = timestampMilliseconds(mapped.candle.timestamp);
    const local = newYorkSessionParts(mapped.candle.timestamp);
    return milliseconds === null || !local ? null : {
      candle: mapped.candle, milliseconds, date: local.date,
      weekday: newYorkWeekday(mapped.candle.timestamp)
    };
  }).filter(Boolean).sort((a, b) => a.milliseconds - b.milliseconds);

  const tuesdays = completed.filter(item => item.weekday === "Tuesday" &&
    isInSelectedSession(item.candle.timestamp, selectedSessions));
  if (!tuesdays.length) {
    return { valid: false, signal: "WAIT", reason: "TUESDAY_REVERSAL_SESSION_SWEEP_NOT_FOUND" };
  }

  for (const tuesday of tuesdays) {
    const mondayDate = shiftCalendarDate(tuesday.date, -1);
    const monday = completed.filter(item => item.date === mondayDate && item.weekday === "Monday");
    if (!monday.length) continue;
    const mondayRange = {
      timestamp: monday[0].candle.timestamp,
      open: monday[0].candle.open,
      high: Math.max(...monday.map(item => item.candle.high)),
      low: Math.min(...monday.map(item => item.candle.low)),
      close: monday[monday.length - 1].candle.close
    };
    const sweepResult = classifySweep(mondayRange, tuesday.candle);
    if (!sweepResult.valid) {
      if (sweepResult.reason === "CLOSE_OUTSIDE_OR_ON_BOUNDARY_INVALIDATION" ||
          sweepResult.reason === "BOTH_SIDES_SWEPT") {
        return { valid: false, signal: "WAIT", reason: sweepResult.reason };
      }
      continue;
    }
    const distribution = completed.find(item =>
      item.milliseconds > tuesday.milliseconds &&
      (item.weekday === "Wednesday" || item.weekday === "Thursday") &&
      (sweepResult.direction === "BUY"
        ? item.candle.close > item.candle.open
        : item.candle.close < item.candle.open));
    if (!distribution) continue;

    const input = {
      model: model.model, mode: payload.mode,
      htfTimeframe: payload.htfTimeframe, ltfTimeframe: payload.ltfTimeframe,
      reference: mondayRange, sweep: tuesday.candle,
      distributionCandle: distribution.candle,
      options: { ...(payload.options || {}) },
      sessionNames: selectedSessions,
      sessionModel: "TUESDAY_REVERSAL",
      killZoneTimestamp: tuesday.candle.timestamp
    };
    return {
      valid: true, signal: "WAIT",
      reason: "CRT_TUESDAY_REVERSAL_SEQUENCE_DETECTED_AWAITING_LTF_CONFIRMATIONS",
      model: model.model, reference: mondayRange, sweep: tuesday.candle,
      distributionCandle: distribution.candle, input
    };
  }
  return { valid: false, signal: "WAIT", reason: "TUESDAY_REVERSAL_REQUIRES_MONDAY_RANGE_TUESDAY_SWEEP_AND_WEDNESDAY_THURSDAY_DISTRIBUTION" };
}

function detectCRTSequence(payload = {}) {
  const modelResult = validateCRTModel(payload.model);
  if (!modelResult.valid) return { valid: false, signal: "WAIT", reason: modelResult.reason };
  const mode = payload.mode;
  const timeframe = validateCRTTimeframePair(mode, payload.htfTimeframe, payload.ltfTimeframe);
  if (!timeframe.valid) return { valid: false, signal: "WAIT", reason: timeframe.reason };
  if (payload.sessionModel === "TUESDAY_REVERSAL") {
    return detectTuesdayReversal(payload, modelResult);
  }
  if (!Array.isArray(payload.htfCandles)) {
    return { valid: false, signal: "WAIT", reason: "CRT_HTF_CANDLES_REQUIRED" };
  }
  const candleOrder = validateCandleTimestampOrder(payload.htfCandles);
  if (!candleOrder.valid) return { ...candleOrder, signal: "WAIT" };
  const candles = [];
  for (let i = 0; i < payload.htfCandles.length; i++) {
    const mapped = mapCompletedCandle(payload.htfCandles[i], "htfCandles[" + i + "]");
    if (!mapped.valid) continue;
    const milliseconds = timestampMilliseconds(mapped.candle.timestamp);
    if (milliseconds === null) continue;
    candles.push({ candle: mapped.candle, milliseconds });
  }
  // Preserve source order; validateCandleTimestampOrder rejects duplicate or reversed feed data.
  // Two-Candle CRT intentionally has no third HTF candle. Other models
  // need at least three completed HTF candles before sequence detection.
  const minimumCandles = modelResult.model === "TWO_CANDLE" ? 2 : 3;
  if (candles.length < minimumCandles) {
    return { valid: false, signal: "WAIT", reason: "CRT_NOT_ENOUGH_COMPLETED_HTF_CANDLES" };
  }

  const selectedSessions = payload.options && Array.isArray(payload.options.sessions)
    ? payload.options.sessions
    : Array.isArray(payload.sessionNames) ? payload.sessionNames : ["LONDON_OPEN", "NEW_YORK_AM"];
  let reference;
  if (payload.reference) {
    const mapped = mapCompletedCandle(payload.reference, "reference");
    if (!mapped.valid) return { valid: false, signal: "WAIT", reason: mapped.reason };
    reference = mapped.candle;
  } else {
    const selected = selectSessionReferenceCandle(payload.htfCandles, selectedSessions, payload.sessionDate || null);
    if (!selected.valid) return { valid: false, signal: "WAIT", reason: selected.reason };
    reference = selected.candle;
  }
  const referenceTime = timestampMilliseconds(reference.timestamp);
  const referenceIndex = candles.findIndex(item => item.milliseconds === referenceTime);
  if (referenceIndex < 0) {
    return { valid: false, signal: "WAIT", reason: "CRT_REFERENCE_NOT_IN_HTF_SEQUENCE" };
  }
  const afterReference = candles.slice(referenceIndex + 1).map(item => item.candle);
  if (!afterReference.length) {
    return { valid: false, signal: "WAIT", reason: "CRT_SWEEP_CANDLE_NOT_FOUND" };
  }

  let insideCandles = [];
  let sweepIndex = -1;
  if (modelResult.model === "INSIDE_BAR" || modelResult.model === "MULTIPLE_INSIDE_CANDLES") {
    const range = getRange(reference);
    if (!range) return { valid: false, signal: "WAIT", reason: "INVALID_REFERENCE_OR_SWEEP_CANDLE" };
    let cursor = 0;
    while (cursor < afterReference.length) {
      const candle = afterReference[cursor];
      if (candle.high <= range.high && candle.low >= range.low) {
        insideCandles.push(candle);
        cursor++;
        continue;
      }
      const sweep = classifySweep(reference, candle);
      if (sweep.valid) {
        sweepIndex = cursor;
        break;
      }
      return { valid: false, signal: "WAIT", reason: "CRT_INSIDE_CONSOLIDATION_BROKEN_WITHOUT_VALID_SWEEP" };
    }
    const required = modelResult.model === "INSIDE_BAR" ? 1 : 2;
    if (insideCandles.length < required) {
      return { valid: false, signal: "WAIT", reason: modelResult.model === "INSIDE_BAR"
        ? "CRT_INSIDE_BAR_NOT_FOUND" : "CRT_MULTIPLE_INSIDE_CANDLES_NOT_FOUND" };
    }
    if (sweepIndex < 0) return { valid: false, signal: "WAIT", reason: "CRT_SWEEP_CANDLE_NOT_FOUND" };
  } else {
    for (let i = 0; i < afterReference.length; i++) {
      const result = classifySweep(reference, afterReference[i]);
      if (result.valid) {
        sweepIndex = i;
        break;
      }
      if (result.reason === "CLOSE_OUTSIDE_OR_ON_BOUNDARY_INVALIDATION" ||
          result.reason === "BOTH_SIDES_SWEPT") {
        return { valid: false, signal: "WAIT", reason: result.reason };
      }
    }
    if (sweepIndex < 0) return { valid: false, signal: "WAIT", reason: "CRT_SWEEP_CANDLE_NOT_FOUND" };
  }

  const sweep = afterReference[sweepIndex];
  const later = afterReference.slice(sweepIndex + 1);
  const detected = {
    model: modelResult.model, mode, htfTimeframe: payload.htfTimeframe,
    ltfTimeframe: payload.ltfTimeframe, reference, sweep,
    options: payload.options && typeof payload.options === "object" ? { ...payload.options } : {},
    sessionNames: payload.sessionNames,
    killZoneTimestamp: sweep.timestamp,
    sessionModel: payload.sessionModel || "SESSION_SWEEP"
  };
  if (modelResult.model === "INSIDE_BAR") detected.insideBar = insideCandles[0];
  if (modelResult.model === "MULTIPLE_INSIDE_CANDLES") detected.insideCandles = insideCandles;
  if (modelResult.model === "CLASSIC_3_CANDLE" || modelResult.model === "TIME_BASED_SESSION") {
    if (!later.length) return { valid: false, signal: "WAIT", reason: "CRT_DISTRIBUTION_CANDLE_NOT_FOUND" };
    detected.distributionCandle = later[0];
  }
  if (modelResult.model === "MULTIPLE_CANDLE") {
    if (later.length < 2) return { valid: false, signal: "WAIT", reason: "CRT_MULTIPLE_DISTRIBUTION_CANDLES_NOT_FOUND" };
    const side = classifySweep(reference, sweep).direction;
    const distribution = [];
    let confirmed = false;
    for (const candle of later) {
      distribution.push(candle);
      if (distribution.length >= 2) {
        const directionalProgress = side === "BUY"
          ? distribution[distribution.length - 1].close > distribution[0].open
          : distribution[distribution.length - 1].close < distribution[0].open;
        if (directionalProgress) {
          confirmed = true;
          break;
        }
      }
    }
    if (!confirmed) return { valid: false, signal: "WAIT", reason: "CRT_MULTIPLE_DISTRIBUTION_NOT_CONFIRMED" };
    detected.distributionCandles = distribution;
  }
  return { valid: true, signal: "WAIT", reason: "CRT_HTF_SEQUENCE_DETECTED_AWAITING_LTF_CONFIRMATIONS",
    model: modelResult.model, reference, sweep, insideCandles,
    distributionCandle: detected.distributionCandle || null,
    distributionCandles: detected.distributionCandles || null,
    input: detected };
}

function evaluateCRTFromCandles(payload = {}) {
  const detected = detectCRTSequence(payload);
  if (!detected.valid) return { signal: "WAIT", reason: detected.reason, execution: "SIGNAL_ONLY_DEMO" };
  let ltf = payload.ltf || null;
  if (!ltf && Array.isArray(payload.ltfCandles)) {
    const model = detected.input.model;
    const defaultAnchor = model === "CLASSIC_3_CANDLE" || model === "TIME_BASED_SESSION"
      ? detected.input.distributionCandle
      : model === "MULTIPLE_CANDLE"
        ? detected.input.distributionCandles[detected.input.distributionCandles.length - 1]
        : detected.input.sweep;
    const anchor = payload.ltfAnchor || defaultAnchor;
    const closeAnchor = htfCloseAnchorTimestamp(anchor, payload.htfTimeframe);
    if (closeAnchor === null) {
      return { signal: "WAIT", reason: "CRT_HTF_CLOSE_BOUNDARY_UNAVAILABLE",
        execution: "SIGNAL_ONLY_DEMO", detectedModel: detected.model };
    }
    const side = classifySweep(detected.input.reference, detected.input.sweep).direction;
    const evidence = detectCRTLtfEvidence({
      candles: payload.ltfCandles, side, anchorTimestamp: closeAnchor,
      options: payload.ltfOptions || {}
    });
    if (!evidence.valid) return { signal: "WAIT", reason: evidence.reason, execution: "SIGNAL_ONLY_DEMO", detectedModel: detected.model };
    ltf = evidence.ltf;
  }
  const anchor = payload.ltfAnchor || (detected.input.model === "CLASSIC_3_CANDLE" ||
    detected.input.model === "TIME_BASED_SESSION" ? detected.input.distributionCandle :
    detected.input.model === "MULTIPLE_CANDLE"
      ? detected.input.distributionCandles[detected.input.distributionCandles.length - 1]
      : detected.input.sweep);
  const closeAnchor = htfCloseAnchorTimestamp(anchor, payload.htfTimeframe);
  if (closeAnchor === null) {
    return { signal: "WAIT", reason: "CRT_HTF_CLOSE_BOUNDARY_UNAVAILABLE", execution: "SIGNAL_ONLY_DEMO" };
  }
  const merged = {
    ...detected.input,
    ltfAnchor: { ...anchor, timestamp: closeAnchor },
    ...(payload.killZoneTimestamp !== undefined ? { killZoneTimestamp: payload.killZoneTimestamp } : {}),
    ltf: ltf || {}
  };
  const evaluated = evaluateCRT(merged);
  return { ...evaluated, detectedModel: detected.model };
}

function evaluateCRTMarketData(payload = {}) {
  const prepared = prepareCRTInput(payload);
  if (!prepared.valid) return { signal: "WAIT", reason: prepared.reason, execution: "SIGNAL_ONLY_DEMO" };
  return evaluateCRT(prepared.input);
}

const CRT_ADAPTER_API = { marketTimestamp, timestampMilliseconds, validateCandleTimestampOrder, htfCloseAnchorTimestamp, newYorkSessionParts, mapCompletedCandle, selectSessionReferenceCandle, detectCRTSequence, evaluateCRTFromCandles, prepareCRTInput, evaluateCRTMarketData, detectCRTLtfEvidence };
if (typeof module !== "undefined" && module.exports) module.exports = CRT_ADAPTER_API;
if (typeof globalThis !== "undefined") globalThis.CRTMarketAdapter = CRT_ADAPTER_API;
})();
