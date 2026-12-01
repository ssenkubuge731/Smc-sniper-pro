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

  if (!Number.isFinite(Number(config.minimumRiskReward)) || Number(config.minimumRiskReward) <= 0 ||
      !Array.isArray(config.oteRange) || config.oteRange.length !== 2 ||
      !config.oteRange.every(Number.isFinite) || config.oteRange[0] <= 0 ||
      config.oteRange[1] >= 1 || config.oteRange[0] >= config.oteRange[1] ||
      !Array.isArray(config.killZoneWindows) || config.killZoneWindows.length === 0) {
    return wait("INVALID_ICT_CONFIGURATION");
  }

  const setup = input.setup || {};
  const events = ["sweep", "mss", "displacement", "fvg", "entry"];
  const missing = events.filter((key) => !setup[key] || setup[key].confirmed !== true);
  if (missing.length) return wait("SETUP_CONFIRMATIONS_MISSING", { missingConfirmations: missing });

  const times = events.map((key) => normalizeTimestamp(setup[key].timestamp));
  if (times.some((t) => t === null)) return wait("INVALID_EVENT_TIMESTAMP");
  // Each stage must occur after the preceding stage; equal timestamps can
  // hide same-candle or unordered confirmations and are not accepted.
  if (times.some((t, i) => i > 0 && t <= times[i - 1])) {
    return wait("ICT_SEQUENCE_OUT_OF_ORDER");
  }

  if (setup.invalidated === true) return wait("SETUP_INVALIDATED");
  if (setup.stale === true) return wait("SETUP_STALE");
  if (setup.conflict === true) return wait("CONFLICTING_CONTEXT");
  if (setup.duplicate === true) return wait("DUPLICATE_SETUP");

  const direction = setup.direction;
  if (direction !== "BUY" && direction !== "SELL") return wait("INVALID_DIRECTION");
  if (setup.fvg.direction !== direction) return wait("FVG_DIRECTION_MISMATCH");
  const entry = Number(setup.entryPrice);
  if (!Number.isFinite(entry) || !Number.isFinite(setup.structuralSwingPrice) ||
      !Number.isFinite(setup.structuralStopBuffer) || setup.structuralStopBuffer < 0 ||
      !Array.isArray(setup.liquidityLevels)) return wait("STRUCTURAL_RISK_INPUTS_MISSING");
  const stop = calculateStructuralStop(direction, setup.structuralSwingPrice, setup.structuralStopBuffer);
  const targetSelection = selectLiquidityTarget(direction, entry, setup.liquidityLevels);
  if (stop === null || !targetSelection) return wait("STRUCTURAL_RISK_LEVELS_UNAVAILABLE");
  const target = targetSelection.price;

  const ote = setup.oteBand;
  if (!ote || !Number.isFinite(ote.lower) || !Number.isFinite(ote.upper) ||
      ote.lower >= ote.upper || entry < ote.lower || entry > ote.upper) {
    return wait("ENTRY_OUTSIDE_OTE");
  }
  if (!isWithinSession(setup.entry.timestamp, config.sessionTimezone, config.killZoneWindows)) {
    return wait("OUTSIDE_APPROVED_KILL_ZONE");
  }

  const risk = Math.abs(entry - stop);
  const reward = direction === "BUY" ? target - entry : entry - target;
  if (risk <= 0 || reward <= 0 ||
      (direction === "BUY" && stop >= entry) ||
      (direction === "SELL" && stop <= entry)) return wait("INVALID_RISK_GEOMETRY");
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
    targetType: targetSelection.type,
    riskReward,
    confirmations: events,
    eventTimestamps: Object.fromEntries(events.map((key, i) => [key, times[i]]))
  };
}

function validCandle(candle) {
  if (!candle || ![candle.open, candle.high, candle.low, candle.close].every(Number.isFinite)) return false;
  return candle.high >= Math.max(candle.open, candle.close, candle.low) &&
    candle.low <= Math.min(candle.open, candle.close, candle.high);
}

/** Three-candle FVG primitive. Input candles must be chronological. */
function detectFVG(candles) {
  if (!Array.isArray(candles) || candles.length < 3) return null;
  const [first, middle, third] = candles.slice(-3);
  if (![first, middle, third].every(validCandle)) return null;
  // Timestamps are optional for this pure OHLC primitive, but if supplied
  // they must be present on all three candles and strictly chronological.
  const timestampPresence = [first, middle, third].map((c) =>
    c.timestamp !== undefined && c.timestamp !== null
  );
  if (timestampPresence.some(Boolean)) {
    if (!timestampPresence.every(Boolean)) return null;
    const times = [first, middle, third].map((c) => normalizeTimestamp(c.timestamp));
    if (times.some((time) => time === null) ||
        times[1] <= times[0] || times[2] <= times[1]) return null;
  }
  if (first.high < third.low) {
    return { direction: "BUY", lower: first.high, upper: third.low };
  }
  if (first.low > third.high) {
    return { direction: "SELL", lower: third.high, upper: first.low };
  }
  return null;
}

/** Sweep-and-reclaim primitive against an explicitly supplied liquidity level. */
function detectLiquiditySweep(candle, level, direction) {
  if (!validCandle(candle) || !Number.isFinite(level)) return false;
  if (direction === "BUY") return candle.low < level && candle.close > level;
  if (direction === "SELL") return candle.high > level && candle.close < level;
  return false;
}

/** MSS primitive against an explicitly supplied, pre-defined swing level. */
function detectMSS(previousCandle, currentCandle, swingLevel, direction) {
  if (!validCandle(previousCandle) || !validCandle(currentCandle) || !Number.isFinite(swingLevel)) return false;
  if (direction === "BUY") return previousCandle.close <= swingLevel && currentCandle.close > swingLevel;
  if (direction === "SELL") return previousCandle.close >= swingLevel && currentCandle.close < swingLevel;
  return false;
}

/** Configurable candle-body expansion primitive; not a universal ICT threshold. */
function detectDisplacement(candle, direction, minBodyToRange = 0.6, minRange = 0) {
  if (!validCandle(candle) || !Number.isFinite(minBodyToRange) ||
      minBodyToRange <= 0 || minBodyToRange > 1 ||
      !Number.isFinite(minRange) || minRange < 0) return false;
  const range = candle.high - candle.low;
  if (range <= 0 || range < minRange) return false;
  const bodyRatio = Math.abs(candle.close - candle.open) / range;
  if (bodyRatio < minBodyToRange) return false;
  if (direction === "BUY") return candle.close > candle.open;
  if (direction === "SELL") return candle.close < candle.open;
  return false;
}

/** Detect a proposed FVG inversion only after a candle closes beyond its far edge. */
function detectIFVG(gap, candle) {
  if (!gap || !validCandle(candle) || !Number.isFinite(gap.lower) ||
      !Number.isFinite(gap.upper) || gap.lower >= gap.upper) return null;
  if (gap.direction === "BUY" && candle.close < gap.lower) {
    return { direction: "SELL", lower: gap.lower, upper: gap.upper, inverted: true };
  }
  if (gap.direction === "SELL" && candle.close > gap.upper) {
    return { direction: "BUY", lower: gap.lower, upper: gap.upper, inverted: true };
  }
  return null;
}

/** Classify a candle's interaction with a previously identified FVG. */
function classifyFVGInteraction(gap, candle) {
  if (!gap || !validCandle(candle) || !Number.isFinite(gap.lower) ||
      !Number.isFinite(gap.upper) || gap.lower >= gap.upper ||
      !["BUY", "SELL"].includes(gap.direction)) return "INVALID_INPUT";
  const overlaps = candle.high >= gap.lower && candle.low <= gap.upper;
  if (!overlaps) return "UNTOUCHED";
  if (gap.direction === "BUY" && candle.low <= gap.lower) return "FULLY_FILLED";
  if (gap.direction === "SELL" && candle.high >= gap.upper) return "FULLY_FILLED";
  return "PARTIALLY_MITIGATED";
}

/** Dealing-range location; anchors must be explicitly supplied and stable. */
function classifyPremiumDiscount(price, rangeLow, rangeHigh) {
  if (![price, rangeLow, rangeHigh].every(Number.isFinite) || rangeLow >= rangeHigh) return null;
  const equilibrium = (rangeLow + rangeHigh) / 2;
  return {
    equilibrium,
    zone: price < equilibrium ? "DISCOUNT" : price > equilibrium ? "PREMIUM" : "EQUILIBRIUM"
  };
}

/** Calculate an OTE retracement band from an explicitly selected impulse leg. */
function calculateOTE(direction, swingLow, swingHigh, ratios = [0.62, 0.79]) {
  if (![swingLow, swingHigh].every(Number.isFinite) || swingLow >= swingHigh ||
      !Array.isArray(ratios) || ratios.length !== 2 ||
      !ratios.every(Number.isFinite) || ratios[0] <= 0 ||
      ratios[1] >= 1 || ratios[0] >= ratios[1]) return null;
  const range = swingHigh - swingLow;
  if (direction === "BUY") {
    return { direction, lower: swingHigh - range * ratios[1], upper: swingHigh - range * ratios[0] };
  }
  if (direction === "SELL") {
    return { direction, lower: swingLow + range * ratios[0], upper: swingLow + range * ratios[1] };
  }
  return null;
}

function parseClock(value) {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

/** Check local session windows using IANA timezone rules (including DST). */
function isWithinSession(timestamp, timezone, windows) {
  const ms = normalizeTimestamp(timestamp);
  if (ms === null || typeof timezone !== "string" || !Array.isArray(windows) || !windows.length) return false;
  let parts;
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).formatToParts(new Date(ms));
  } catch (_) {
    return false;
  }
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return false;
  const now = hour * 60 + minute;
  return windows.some((window) => {
    if (!window) return false;
    const start = parseClock(window.start);
    const end = parseClock(window.end);
    if (start === null || end === null || start === end) return false;
    return start < end ? now >= start && now < end : now >= start || now < end;
  });
}

/**
 * Structural invalidation stop from an explicitly selected swing and buffer.
 * BUY stops sit below the swing low; SELL stops sit above the swing high.
 */
function calculateStructuralStop(direction, structuralSwing, buffer = 0) {
  if (!Number.isFinite(structuralSwing) || !Number.isFinite(buffer) || buffer < 0) return null;
  if (direction === "BUY") return structuralSwing - buffer;
  if (direction === "SELL") return structuralSwing + buffer;
  return null;
}

/**
 * Select the nearest unswept liquidity target in the trade direction.
 * Each level must be pre-classified by upstream market-structure logic.
 */
function selectLiquidityTarget(direction, entry, levels) {
  if (!Number.isFinite(entry) || !Array.isArray(levels) ||
      (direction !== "BUY" && direction !== "SELL")) return null;
  const candidates = levels.filter((level) =>
    level && Number.isFinite(level.price) && level.swept !== true &&
    (direction === "BUY" ? level.price > entry : level.price < entry)
  );
  if (!candidates.length) return null;
  candidates.sort((a, b) =>
    direction === "BUY" ? a.price - b.price : b.price - a.price
  );
  const selected = candidates[0];
  return { price: selected.price, type: selected.type || "UNSPECIFIED", direction };
}


/** BPR is the actual overlap between one bullish and one bearish FVG. */
function detectBPR(bullishGap, bearishGap) {
  const validGap = (gap, direction) => gap && gap.direction === direction &&
    Number.isFinite(gap.lower) && Number.isFinite(gap.upper) && gap.lower < gap.upper;
  if (!validGap(bullishGap, "BUY") || !validGap(bearishGap, "SELL")) return null;
  const lower = Math.max(bullishGap.lower, bearishGap.lower);
  const upper = Math.min(bullishGap.upper, bearishGap.upper);
  if (lower >= upper) return null;
  return { lower, upper, midpoint: (lower + upper) / 2, type: "BPR" };
}

/**
 * Identify the last opposing candle before a supplied displacement candle.
 * Zone bounds are deliberately explicit: the source material has not selected
 * body-only versus full-candle bounds.
 */
function detectOrderBlock(candles, displacementIndex, direction, boundsMode) {
  if (!Array.isArray(candles) || !Number.isInteger(displacementIndex) ||
      displacementIndex <= 0 || displacementIndex >= candles.length ||
      !["BUY", "SELL"].includes(direction) ||
      !["BODY", "FULL_CANDLE"].includes(boundsMode)) return null;
  const displacement = candles[displacementIndex];
  if (!validCandle(displacement)) return null;
  for (let i = displacementIndex - 1; i >= 0; i -= 1) {
    const candle = candles[i];
    if (!validCandle(candle)) return null;
    const opposing = direction === "BUY" ? candle.close < candle.open : candle.close > candle.open;
    if (!opposing) continue;
    return {
      direction, index: i, timestamp: candle.timestamp ?? null,
      lower: boundsMode === "BODY" ? Math.min(candle.open, candle.close) : candle.low,
      upper: boundsMode === "BODY" ? Math.max(candle.open, candle.close) : candle.high,
      boundsMode, status: "ORDER_BLOCK_CANDIDATE"
    };
  }
  return null;
}

/**
 * Observe a failed order block and a later retest. This is a candidate marker,
 * not an entry trigger; exact breaker confirmation policy remains unapproved.
 */
function detectBreakerBlock(orderBlock, breakCandle, retestCandle) {
  if (!orderBlock || !["BUY", "SELL"].includes(orderBlock.direction) ||
      !Number.isFinite(orderBlock.lower) || !Number.isFinite(orderBlock.upper) ||
      orderBlock.lower >= orderBlock.upper || !validCandle(breakCandle) ||
      !validCandle(retestCandle)) return null;
  const timestampValues = [orderBlock.timestamp, breakCandle.timestamp, retestCandle.timestamp];
  const hasTimestamp = timestampValues.some((value) => value !== undefined && value !== null);
  if (hasTimestamp) {
    if (timestampValues.some((value) => value === undefined || value === null)) return null;
    const times = timestampValues.map(normalizeTimestamp);
    if (times.some((time) => time === null) || !(times[0] < times[1] && times[1] < times[2])) return null;
  }
  const failed = orderBlock.direction === "BUY"
    ? breakCandle.close < orderBlock.lower
    : breakCandle.close > orderBlock.upper;
  if (!failed) return null;
  const retested = retestCandle.high >= orderBlock.lower && retestCandle.low <= orderBlock.upper;
  if (!retested) return null;
  return {
    direction: orderBlock.direction === "BUY" ? "SELL" : "BUY",
    lower: orderBlock.lower, upper: orderBlock.upper,
    status: "BREAKER_CANDIDATE_WAIT_FOR_OWNER_RETEST_RULE"
  };
}

/**
 * SMT divergence observation on two explicitly paired, same-window candles.
 * Caller must supply the chosen instruments and correlation relationship.
 */
function detectSMTDivergence(previousA, currentA, previousB, currentB, direction, relationship = "POSITIVE") {
  if (![previousA, currentA, previousB, currentB].every(validCandle) ||
      !["BUY", "SELL"].includes(direction) ||
      !["POSITIVE", "INVERSE"].includes(relationship)) return null;
  const candles = [previousA, currentA, previousB, currentB];
  const timestamped = candles.map((c) => c.timestamp !== undefined && c.timestamp !== null);
  if (timestamped.some(Boolean)) {
    if (!timestamped.every(Boolean)) return null;
    const times = candles.map((c) => normalizeTimestamp(c.timestamp));
    if (times.some((time) => time === null) ||
        times[0] !== times[2] || times[1] !== times[3] || times[0] >= times[1]) return null;
  }
  let divergent;
  if (relationship === "POSITIVE") {
    divergent = direction === "SELL"
      ? currentA.high > previousA.high && currentB.high <= previousB.high
      : currentA.low < previousA.low && currentB.low >= previousB.low;
  } else {
    divergent = direction === "SELL"
      ? currentA.high > previousA.high && currentB.low >= previousB.low
      : currentA.low < previousA.low && currentB.high <= previousB.high;
  }
  return divergent ? { direction, relationship, status: "SMT_DIVERGENCE_OBSERVED" } : null;
}

const ICT_ENTRY_MODELS = Object.freeze({
  SWEEP_MSS_FVG: ["sweep", "mss", "displacement", "fvg"],
  SWEEP_BPR: ["sweep", "bpr"],
  SMT_MSS_IFVG: ["smt", "mss", "ifvg"],
  SMT_MSS_BREAKER: ["smt", "mss", "breaker"],
  SWEEP_MSS_BREAKER_FVG: ["sweep", "mss", "breaker", "fvg"]
});

/**
 * Match the five owner-supplied model combinations. Even a complete match
 * remains WAIT until unresolved entry, stop, target, session and risk rules
 * have been owner-approved and wired into the separate signal gate.
 */
function detectICTEntryModels(observations = {}) {
  return Object.entries(ICT_ENTRY_MODELS).map(([model, required]) => {
    const missing = required.filter((key) => observations[key]?.confirmed !== true);
    const confirmed = required.filter((key) => observations[key]?.confirmed === true);
    const directions = [...new Set(confirmed
      .map((key) => observations[key]?.direction)
      .filter((direction) => direction === "BUY" || direction === "SELL"))];
    const conflictingDirections = directions.length > 1;
    const timestamped = confirmed.filter((key) =>
      observations[key]?.timestamp !== undefined && observations[key]?.timestamp !== null
    );
    const timestampsIncomplete = timestamped.length > 0 && timestamped.length !== required.length;
    const times = required.map((key) => normalizeTimestamp(observations[key]?.timestamp));
    const invalidTimestamps = timestamped.length === required.length && times.some((time) => time === null);
    const outOfOrder = timestamped.length === required.length && !invalidTimestamps &&
      times.some((time, index) => index > 0 && time <= times[index - 1]);
    const status = missing.length ? "INCOMPLETE_MODEL"
      : conflictingDirections ? "CONFLICTING_MODEL_DIRECTIONS"
        : timestampsIncomplete || invalidTimestamps ? "MODEL_EVENT_TIMESTAMPS_INCOMPLETE"
          : outOfOrder ? "MODEL_SEQUENCE_OUT_OF_ORDER"
            : "PATTERN_OBSERVED_RULES_PENDING";
    const reason = missing.length ? "MODEL_CONFIRMATIONS_MISSING"
      : conflictingDirections ? "MODEL_DIRECTION_CONFLICT"
        : timestampsIncomplete || invalidTimestamps ? "MODEL_EVENT_TIMESTAMPS_INVALID_OR_INCOMPLETE"
          : outOfOrder ? "MODEL_SEQUENCE_OUT_OF_ORDER"
            : "OWNER_RULES_NOT_FINALIZED";
    return {
      model,
      signal: "WAIT",
      status,
      reason,
      missingConfirmations: missing,
      direction: directions.length === 1 ? directions[0] : null
    };
  });
}

module.exports = { MODE_TIMEFRAMES, normalizeTimestamp, evaluateICT, validCandle, detectFVG, detectLiquiditySweep, detectMSS, detectDisplacement, detectIFVG, classifyFVGInteraction, classifyPremiumDiscount, calculateOTE, isWithinSession, calculateStructuralStop, selectLiquidityTarget, detectBPR, detectOrderBlock, detectBreakerBlock, detectSMTDivergence, ICT_ENTRY_MODELS, detectICTEntryModels };
