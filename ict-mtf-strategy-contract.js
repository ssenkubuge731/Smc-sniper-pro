/**
 * Explicit ICT multi-timeframe strategy contract.
 * No timeframe pairing, kill-zone, OTE, RR or execution defaults are invented.
 * Missing/invalid owner-approved settings return WAIT.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";

const TIMEFRAME_MINUTES = Object.freeze({
  M1: 1, M5: 5, M15: 15, M30: 30, H1: 60, H4: 240, D1: 1440
});

function validClock(value) {
  return typeof value === "string" && /^(?:[01]\\d|2[0-3]):[0-5]\\d$/.test(value);
}

function validateICTMultiTimeframeConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return { ok: false, status: "WAIT", reason: "CONFIG_REQUIRED", missing: ["config"] };
  }

  const required = [
    "biasTimeframe", "setupTimeframe", "entryTimeframe", "sessionTimezone",
    "killZones", "oteRange", "liquidityReference", "entrySequence",
    "stopRule", "targetRule", "minimumRiskReward", "maxContextAgeMinutes"
  ];
  const missing = required.filter(key => config[key] === undefined || config[key] === null || config[key] === "");
  if (missing.length) return { ok: false, status: "WAIT", reason: "OWNER_RULES_REQUIRED", missing };

  const tf = [config.biasTimeframe, config.setupTimeframe, config.entryTimeframe];
  if (tf.some(x => !Object.hasOwn(TIMEFRAME_MINUTES, x))) {
    return { ok: false, status: "WAIT", reason: "UNSUPPORTED_TIMEFRAME" };
  }
  if (!(TIMEFRAME_MINUTES[tf[0]] > TIMEFRAME_MINUTES[tf[1]] &&
        TIMEFRAME_MINUTES[tf[1]] > TIMEFRAME_MINUTES[tf[2]])) {
    return { ok: false, status: "WAIT", reason: "TIMEFRAMES_MUST_DESCEND_BIAS_SETUP_ENTRY" };
  }

  if (typeof config.sessionTimezone !== "string" || !config.sessionTimezone.trim()) {
    return { ok: false, status: "WAIT", reason: "INVALID_SESSION_TIMEZONE" };
  }
  if (!Array.isArray(config.killZones) || config.killZones.length === 0 ||
      config.killZones.some(z => !z || typeof z.name !== "string" || !z.name.trim() ||
        !validClock(z.start) || !validClock(z.end) || z.start === z.end)) {
    return { ok: false, status: "WAIT", reason: "INVALID_KILL_ZONE_WINDOWS" };
  }

  const ote = config.oteRange;
  if (!ote || !Number.isFinite(ote.min) || !Number.isFinite(ote.max) ||
      ote.min < 0 || ote.max > 1 || ote.min >= ote.max) {
    return { ok: false, status: "WAIT", reason: "INVALID_OTE_RANGE" };
  }
  if (typeof config.liquidityReference !== "string" || !config.liquidityReference.trim() ||
      typeof config.entrySequence !== "string" || !config.entrySequence.trim() ||
      typeof config.stopRule !== "string" || !config.stopRule.trim() ||
      typeof config.targetRule !== "string" || !config.targetRule.trim()) {
    return { ok: false, status: "WAIT", reason: "ICT_RULE_DEFINITIONS_REQUIRED" };
  }
  if (!Number.isFinite(config.minimumRiskReward) || config.minimumRiskReward <= 0) {
    return { ok: false, status: "WAIT", reason: "INVALID_MINIMUM_RISK_REWARD" };
  }
  if (!Number.isFinite(config.maxContextAgeMinutes) || config.maxContextAgeMinutes < 0) {
    return { ok: false, status: "WAIT", reason: "INVALID_MAX_CONTEXT_AGE" };
  }

  return {
    ok: true,
    status: "READY",
    reason: "EXPLICIT_ICT_MTF_CONTRACT_VALIDATED",
    plan: {
      biasTimeframe: config.biasTimeframe,
      setupTimeframe: config.setupTimeframe,
      entryTimeframe: config.entryTimeframe,
      sessionTimezone: config.sessionTimezone,
      killZones: config.killZones.map(z => ({ name: z.name, start: z.start, end: z.end })),
      oteRange: { min: ote.min, max: ote.max },
      liquidityReference: config.liquidityReference,
      entrySequence: config.entrySequence,
      stopRule: config.stopRule,
      targetRule: config.targetRule,
      minimumRiskReward: config.minimumRiskReward,
      maxContextAgeMinutes: config.maxContextAgeMinutes
    },
    note: "Configuration validation only. This does not generate signals or establish profitability."
  };
}

module.exports = { TIMEFRAME_MINUTES, validClock, validateICTMultiTimeframeConfig };
