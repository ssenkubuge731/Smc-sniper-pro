"use strict";

// Adapter boundary between website OHLC data and the independent CRT engine.
// It accepts only explicitly role-assigned, completed candles. It never infers
// candle roles or fabricates LTF confirmations from raw OHLC.
const { evaluateCRT, validateCRTModel, validateCRTTimeframePair } = require("./crt-engine");

function marketTimestamp(candle) {
  if (!candle || typeof candle !== "object") return null;
  const value = candle.timestamp !== undefined ? candle.timestamp
    : candle.epoch !== undefined ? candle.epoch
      : candle.open_time !== undefined ? candle.open_time
        : candle.time;
  if (value === undefined || value === null || value === "") return null;
  return value;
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
  return { valid: true, input: mapped, anchorRole };
}

function evaluateCRTMarketData(payload = {}) {
  const prepared = prepareCRTInput(payload);
  if (!prepared.valid) return { signal: "WAIT", reason: prepared.reason, execution: "SIGNAL_ONLY_DEMO" };
  return evaluateCRT(prepared.input);
}

module.exports = { marketTimestamp, mapCompletedCandle, prepareCRTInput, evaluateCRTMarketData };
