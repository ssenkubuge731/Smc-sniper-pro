/**
 * ICT independent signal gate — review draft.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 * This module validates a pre-detected ICT setup; it does not place orders.
 */
"use strict";

const MODE_TIMEFRAMES = Object.freeze({
  scalping: ["M1", "M5"],
  intraday: ["M1", "M5", "M15", "M30", "H1"]
});

function normalizeTimestamp(value) {
  if (value instanceof Date) {
    const n = value.getTime();
    return Number.isFinite(n) ? n : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.abs(value) < 1e12 ? value * 1000 : value;
  }
  if (typeof value === "string" && value.trim()) {
    const n = Date.parse(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function wait(reason, details = {}) {
  return { strategy: "ICT", signal: "WAIT", reason, ...details };
}

/**
 * Input is a deterministic detector result, not raw candle inference.
 * Detection thresholds and swing/FVG/session definitions must be approved
 * before a detector can populate these fields.
 */
function evaluateICT(input = {}) {
  const mode = input.mode;
  const timeframe = input.timeframe;
  if (!MODE_TIMEFRAMES[mode]) return wait("UNSUPPORTED_MODE");
  if (!MODE_TIMEFRAMES[mode].includes(timeframe)) return wait("TIMEFRAME_NOT_ALLOWED");
  if (!input.instrument) return wait("MISSING_INSTRUMENT");

  const config = input.config || {};
  const requiredConfig = [
    "swingPointRule",
    "displacementThreshold",
    "fvgInvalidationRule",
    "oteRange",
    "sessionTimezone",
    "killZoneWindows",
    "minimumRiskReward"
  ];
  const missingConfig = requiredConfig.filter((key) =>
    config[key] === undefined || config[key] === null || config[key] === ""
  );
  if (missingConfig.length) return wait("ICT_RULES_NOT_APPROVED", { missingConfig });

  const setup = input.setup || {};
  const events = ["sweep", "mss", "displacement", "fvg", "entry"];
  const missing = events.filter((key) => !setup[key] || setup[key].confirmed !== true);
  if (missing.length) return wait("SETUP_CONFIRMATIONS_MISSING", { missingConfirmations: missing });

  const times = events.map((key) => normalizeTimestamp(setup[key].timestamp));
  if (times.some((t) => t === null)) return wait("INVALID_EVENT_TIMESTAMP");
  if (times.some((t, i) => i > 0 && t < times[i - 1])) {
    return wait("ICT_SEQUENCE_OUT_OF_ORDER");
  }

  if (setup.invalidated === true) return wait("SETUP_INVALIDATED");
  if (setup.stale === true) return wait("SETUP_STALE");
  if (setup.conflict === true) return wait("CONFLICTING_CONTEXT");
  if (setup.duplicate === true) return wait("DUPLICATE_SETUP");

  const direction = setup.direction;
  if (direction !== "BUY" && direction !== "SELL") return wait("INVALID_DIRECTION");
  const entry = Number(setup.entryPrice);
  const stop = Number(setup.stopPrice);
  const target = Number(setup.targetPrice);
  if (![entry, stop, target].every(Number.isFinite)) return wait("RISK_LEVELS_MISSING");

  const risk = Math.abs(entry - stop);
  const reward = direction === "BUY" ? target - entry : entry - target;
  if (risk <= 0 || reward <= 0) return wait("INVALID_RISK_GEOMETRY");
  const riskReward = reward / risk;
  if (riskReward < Number(config.minimumRiskReward)) {
    return wait("RISK_REWARD_BELOW_MINIMUM", { riskReward });
  }

  return {
    strategy: "ICT",
    signal: direction,
    reason: "ICT_SEQUENCE_CONFIRMED",
    mode,
    timeframe,
    instrument: input.instrument,
    entryPrice: entry,
    stopPrice: stop,
    targetPrice: target,
    riskReward,
    confirmations: events,
    eventTimestamps: Object.fromEntries(events.map((key, i) => [key, times[i]]))
  };
}

module.exports = { MODE_TIMEFRAMES, normalizeTimestamp, evaluateICT };
