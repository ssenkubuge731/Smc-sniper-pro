/**
 * Video-aligned CRT core gate.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 *
 * This module encodes only requirements supported by the user's CRT videos:
 * deliberate reference selection, HTF directional alignment, pullback,
 * point-of-interest confluence and the existing completed MSS/displacement
 * confirmation sequence. Session timing is an optional filter; FVG/OB are
 * optional confluence, not universal entry requirements.
 *
 * MPS and Model #1 entry rules are not defined here. The module intentionally
 * returns WAIT after core setup validation until those source rules are supplied.
 */
"use strict";

const { classifySweep, evaluateCRT } = require("./crt-engine.js");

const VIDEO_ENTRY_MODELS = Object.freeze(["MPS", "MODEL_1"]);

function evaluateVideoAlignedCRT(input = {}) {
  const { reference, sweep, ltf = {}, options = {} } = input;
  const swept = classifySweep(reference, sweep);
  if (!swept.valid) return { signal: "WAIT", reason: swept.reason };

  const side = swept.direction;
  const requiredEvidence = [
    ["REFERENCE_CANDLE_NOT_SELECTED", input.referenceCandleSelected === true],
    ["HTF_DIRECTION_NOT_ALIGNED", input.higherTimeframeDirection === side],
    ["PULLBACK_NOT_CONFIRMED", input.pullbackConfirmed === true],
    ["POINT_OF_INTEREST_NOT_CONFIRMED", input.pointOfInterestConfirmed === true]
  ];
  for (const [reason, passed] of requiredEvidence) {
    if (!passed) return { signal: "WAIT", reason, direction: side };
  }

  // Session, daily-bias and key-level checks are selectable filters, not
  // universal CRT requirements. A selected kill-zone filter must have a real
  // manipulation timestamp; the engine validates it against options.sessions.
  if (options.requireKillZone === true &&
      (input.killZoneTimestamp === undefined || input.killZoneTimestamp === null)) {
    return { signal: "WAIT", reason: "SWEEP_TIME_NOT_PROVIDED", direction: side };
  }

  const core = evaluateCRT({
    ...input,
    model: "CLASSIC_3_CANDLE",
    options: {
      ...options,
      requireKillZone: options.requireKillZone === true,
      requireDailyBias: options.requireDailyBias === true,
      requireKeyLevelConfluence: options.requireKeyLevelConfluence === true,
      requireEntryZone: false
    },
    dailyBias: input.dailyBias,
    keyLevelConfluence: input.keyLevelConfluence,
    ltf
  });

  if (core.signal === "WAIT") return { ...core, stage: "CORE_SETUP" };

  const requestedEntryModel = typeof input.entryModel === "string"
    ? input.entryModel.trim().toUpperCase().replace(/[ -]+/g, "_")
    : "";
  if (!VIDEO_ENTRY_MODELS.includes(requestedEntryModel)) {
    return {
      signal: "WAIT",
      reason: "VIDEO_ENTRY_MODEL_NOT_SELECTED",
      direction: side,
      stage: "CORE_SETUP_CONFIRMED"
    };
  }

  // MPS and Model #1 remain independent method gates. The generic engine may
  // validate an explicit entry price without an FVG/OB, but it must not invent
  // either method's trigger while the source definitions remain undocumented.
  return {
    signal: "WAIT",
    reason: "VIDEO_ENTRY_MODEL_RULES_UNDOCUMENTED",
    direction: side,
    entryModel: requestedEntryModel,
    stage: "CORE_SETUP_CONFIRMED"
  };
}

const CRTVideoAlignedAPI = { VIDEO_ENTRY_MODELS, evaluateVideoAlignedCRT };
if (typeof module !== "undefined" && module.exports) module.exports = CRTVideoAlignedAPI;
if (typeof globalThis !== "undefined") globalThis.CRTVideoAligned = CRTVideoAlignedAPI;