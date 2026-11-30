"use strict";

// Adapter boundary between website OHLC data and the independent CRT engine.
// It accepts only explicitly role-assigned, completed candles. It never infers
// candle roles or fabricates LTF confirmations from raw OHLC.
const { evaluateCRT, validateCRTModel, validateCRTTimeframePair, CRT_SESSIONS_NY } = require("./crt-engine");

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
  const mapped = {
    timestamp,
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close)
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

function evaluateCRTMarketData(payload = {}) {
  const prepared = prepareCRTInput(payload);
  if (!prepared.valid) return { signal: "WAIT", reason: prepared.reason, execution: "SIGNAL_ONLY_DEMO" };
  return evaluateCRT(prepared.input);
}

module.exports = { marketTimestamp, timestampMilliseconds, newYorkSessionParts, mapCompletedCandle, selectSessionReferenceCandle, prepareCRTInput, evaluateCRTMarketData };
