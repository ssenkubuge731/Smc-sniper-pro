/**
 * Video-aligned CRT entry gate.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 *
 * Model #1 is now implemented from the supplied CRT + TBS guide. MPS remains
 * separate and returns WAIT until its own exact source rules are documented.
 */
"use strict";

const { classifySweep, evaluateCRT } = require("./crt-engine.js");
const { evaluateCRTTbsModel1 } = require("./crt-tbs-model1.js");

const VIDEO_ENTRY_MODELS = Object.freeze(["MPS", "MODEL_1", "TBS_MODEL_1"]);

function evaluateVideoAlignedCRT(input = {}) {
  const { reference, sweep, ltf = {}, options = {} } = input;
  const requestedEntryModel = typeof input.entryModel === "string"
    ? input.entryModel.trim().toUpperCase().replace(/[ -]+/g, "_")
    : "";

  // Model #1 owns its TBS -> dominant-body candle -> close-break entry sequence.
  // The independent HTF context gates still apply; they are not the generic
  // post-TBS LTF MSS/displacement/FVG-or-OB entry method.
  if (requestedEntryModel === "MODEL_1" || requestedEntryModel === "TBS_MODEL_1") {
    const side = input.direction || input.higherTimeframeDirection;
    const requiredContext = [
      ["CRT_TBS_REFERENCE_NOT_SELECTED", input.referenceCandleSelected === true],
      ["CRT_TBS_HTF_DIRECTION_MISMATCH", input.higherTimeframeDirection === side && ["BUY", "SELL"].includes(side)],
      ["CRT_TBS_PULLBACK_NOT_CONFIRMED", input.pullbackConfirmed === true],
      ["CRT_TBS_KEYLEVEL_POI_NOT_CONFIRMED", input.pointOfInterestConfirmed === true],
      ["CRT_TBS_VIDEO_MSS_NOT_CONFIRMED", input.mssConfirmed === true]
    ];
    for (const [reason, passed] of requiredContext) {
      if (!passed) return { signal: "WAIT", reason, direction: side };
    }
    return evaluateCRTTbsModel1({ ...input, direction: side, options });
  }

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
  if (!VIDEO_ENTRY_MODELS.includes(requestedEntryModel)) {
    return {
      signal: "WAIT",
      reason: "VIDEO_ENTRY_MODEL_NOT_SELECTED",
      direction: side,
      stage: "CORE_SETUP_CONFIRMED"
    };
  }
  // MPS remains explicitly unimplemented; never silently substitute Model #1.
  return {
    signal: "WAIT",
    reason: "MPS_ENTRY_RULES_UNDOCUMENTED",
    direction: side,
    entryModel: requestedEntryModel,
    stage: "CORE_SETUP_CONFIRMED"
  };
}

const CRTVideoAlignedAPI = { VIDEO_ENTRY_MODELS, evaluateVideoAlignedCRT };
if (typeof module !== "undefined" && module.exports) module.exports = CRTVideoAlignedAPI;
if (typeof globalThis !== "undefined") globalThis.CRTVideoAligned = CRTVideoAlignedAPI;
