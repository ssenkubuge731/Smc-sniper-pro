/**
 * Video-aligned CRT core gate.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 *
 * This module encodes only requirements supported by the user's CRT videos:
 * deliberate reference selection, HTF directional alignment, pullback,
 * point-of-interest confluence, timed range sweep, and the existing completed
 * MSS/displacement/zone-retest confirmation sequence.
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

  if (input.killZoneTimestamp === undefined || input.killZoneTimestamp === null) {
    return { signal: "WAIT", reason: "SWEEP_TIME_NOT_PROVIDED", direction: side };
  }

  const core = evaluateCRT({
    ...input,
    model: "CLASSIC_3_CANDLE",
    options: {
      ...options,
      requireKillZone: true,
      requireDailyBias: true,
      requireKeyLevelConfluence: true
    },
    dailyBias: input.higherTimeframeDirection,
    keyLevelConfluence: input.pointOfInterestConfirmed,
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

  // Do not translate an unprovided MPS / Model #1 definition into the older
  // generic FVG/OB entry. A method remains blocked until its source rules exist.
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
