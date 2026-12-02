/**
 * Course-aligned ICT setup validator — research only.
 * Requires explicit context and confirmed event metadata; it does not infer
 * unresolved concepts or generate broker orders.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";

function wait(reason, details = {}) {
  return { ok: true, qualified: false, signal: "WAIT", reason, ...details };
}
function finite(v) { return typeof v === "number" && Number.isFinite(v); }
function time(v) {
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (finite(v)) return Math.abs(v) < 1e12 ? v * 1000 : v;
  if (typeof v === "string" && v.trim()) { const n = Date.parse(v); return Number.isFinite(n) ? n : null; }
  return null;
}
function overlap(a, b) {
  if (!a || !b || !finite(a.low) || !finite(a.high) || !finite(b.low) || !finite(b.high) ||
      a.low >= a.high || b.low >= b.high) return null;
  const low = Math.max(a.low, b.low), high = Math.min(a.high, b.high);
  return low < high ? { low, high } : null;
}

/**
 * Validate the complete course recap sequence:
 * context/draw -> kill zone -> sweep -> close-confirmed MSS + displacement
 * -> overlapping OB/FVG in correct dealing-range half -> confirmed retest
 * -> stop beyond sweep -> target at opposing liquidity.
 *
 * This is intentionally metadata-driven until source-specific detector
 * definitions (pivot, OB bounds, exact kill-zone windows) are approved.
 */
function validateICTCourseSetup(input = {}, config = {}) {
  const d = input.direction;
  if (d !== "BUY" && d !== "SELL") return wait("INVALID_DIRECTION");
  const tf = input.entryTimeframe;
  const allowed = config.mode === "scalping" ? ["M1", "M5"] :
    config.mode === "intraday" ? ["M1", "M5", "M15", "M30", "H1"] : [];
  if (!allowed.length) return wait("UNSUPPORTED_MODE");
  if (!allowed.includes(tf)) return wait("ENTRY_TIMEFRAME_NOT_ALLOWED");
  const context = input.context || {};
  const contextMap = { M1: ["M15"], M5: ["H1"], M15: ["H4"], M30: ["H4"], H1: ["H4", "D1"] };
  if (!(contextMap[tf] || []).includes(context.sourceTimeframe)) return wait("HTF_CONTEXT_SOURCE_NOT_ALLOWED_FOR_ENTRY_TIMEFRAME");
  if (!["BULLISH", "BEARISH"].includes(context.bias)) return wait("HTF_BIAS_MISSING");
  if ((d === "BUY" && context.bias !== "BULLISH") || (d === "SELL" && context.bias !== "BEARISH"))
    return wait("HTF_CONTEXT_CONFLICT");
  if (!finite(context.rangeLow) || !finite(context.rangeHigh) || context.rangeLow >= context.rangeHigh ||
      !finite(context.liquidityDraw)) return wait("DEALING_RANGE_OR_DRAW_MISSING");
  if ((d === "BUY" && context.liquidityDraw <= context.rangeHigh) ||
      (d === "SELL" && context.liquidityDraw >= context.rangeLow)) return wait("DRAW_NOT_OPPOSING_LIQUIDITY");

  // The OB is the last opposing candle before displacement. Its origin is
  // historical; its confirmation occurs when displacement leaves that zone.
  // Do not fabricate a later OB confirmation timestamp after the FVG.
  const stages = ["sweep", "mss", "displacement", "fvg", "entry"];
  const required = stages.concat(["orderBlock"]);
  const missing = required.filter(k => !input[k] || input[k].confirmed !== true);
  if (missing.length) return wait("COURSE_CONFIRMATIONS_MISSING", { missingConfirmations: missing });
  if (!input.session || input.session.inKillZone !== true || !input.session.window)
    return wait("OUTSIDE_OR_UNCONFIRMED_KILL_ZONE");
  if (input.conflict === true) return wait("CONFLICTING_CONTEXT");
  const times = stages.map(k => time(input[k].timestamp));
  const obConfirmedAt = time(input.orderBlock.confirmedAt ?? input.orderBlock.timestamp);
  if (times.some(v => v === null) || obConfirmedAt === null) return wait("INVALID_EVENT_TIMESTAMP");
  // MSS and displacement are the same confirmed candle in this course model.
  // Sweep precedes that candle; FVG confirmation and retest entry follow it.
  if (!(times[0] < times[1] && times[1] === times[2] &&
      times[2] < times[3] && times[3] < times[4]) ||
      obConfirmedAt !== times[2]) return wait("COURSE_SEQUENCE_OUT_OF_ORDER");

  if (input.sweep.direction !== d || input.sweep.reclaimed !== true || !finite(input.sweep.extreme))
    return wait("LIQUIDITY_SWEEP_NOT_CONFIRMED");
  if (input.mss.direction !== d || input.mss.bodyCloseBreak !== true)
    return wait("MSS_NOT_BODY_CLOSE_CONFIRMED");
  if (input.displacement.direction !== d || input.displacement.confirmed !== true)
    return wait("DISPLACEMENT_NOT_CONFIRMED");
  if (input.fvg.direction !== d || !finite(input.fvg.low) || !finite(input.fvg.high) || input.fvg.low >= input.fvg.high)
    return wait("FVG_INVALID");
  if (input.orderBlock.direction !== d ||
      input.orderBlock.originDirection !== (d === "BUY" ? "SELL" : "BUY") ||
      time(input.orderBlock.originTimestamp) === null || time(input.orderBlock.originTimestamp) >= times[2] ||
      !finite(input.orderBlock.low) || !finite(input.orderBlock.high) ||
      input.orderBlock.low >= input.orderBlock.high)
    return wait("ORDER_BLOCK_INVALID_OR_NOT_PRE_DISPLACEMENT");
  const zone = overlap(input.fvg, input.orderBlock);
  if (!zone) return wait("OB_FVG_NO_OVERLAP");
  const equilibrium = (context.rangeLow + context.rangeHigh) / 2;
  if ((d === "BUY" && zone.high >= equilibrium) || (d === "SELL" && zone.low <= equilibrium))
    return wait("ARRAY_NOT_IN_DISCOUNT_OR_PREMIUM");
  const entryPrice = input.entry.price;
  if (!finite(entryPrice) || entryPrice < zone.low || entryPrice > zone.high)
    return wait("ENTRY_NOT_IN_OVERLAPPING_ARRAY");
  if (input.entry.retestConfirmed !== true) return wait("ARRAY_RETEST_NOT_CONFIRMED");
  if (input.entry.invalidated === true || input.sweep.invalidated === true || input.fvg.invalidated === true ||
      input.orderBlock.invalidated === true) return wait("SETUP_INVALIDATED");

  const stop = input.stopPrice;
  if (!finite(stop) || (d === "BUY" ? stop >= input.sweep.extreme : stop <= input.sweep.extreme))
    return wait("STOP_NOT_BEYOND_SWEEP_EXTREME");
  const target = input.targetPrice;
  if (!finite(target) || Math.abs(target - context.liquidityDraw) > (config.targetTolerancePrice ?? 0))
    return wait("TARGET_NOT_AT_PREIDENTIFIED_LIQUIDITY_DRAW");
  const risk = d === "BUY" ? entryPrice - stop : stop - entryPrice;
  const reward = d === "BUY" ? target - entryPrice : entryPrice - target;
  if (risk <= 0 || reward <= 0) return wait("INVALID_RISK_GEOMETRY");
  const rr = reward / risk;
  if (finite(config.minimumRiskReward) && rr < config.minimumRiskReward)
    return wait("RISK_REWARD_BELOW_CONFIGURED_MINIMUM", { riskReward: rr });
  return {
    ok: true, qualified: true, signal: d, reason: "ICT_COURSE_SEQUENCE_CONFIRMED",
    mode: config.mode, entryTimeframe: tf, contextTimeframe: context.sourceTimeframe,
    sessionWindow: input.session.window, entryPrice, arrayZone: zone,
    stopPrice: stop, targetPrice: target, targetType: "PREIDENTIFIED_OPPOSING_LIQUIDITY",
    riskReward: +rr.toFixed(4), equilibrium,
    confirmations: stages.concat(["orderBlock", "killZone", "htfContext", "liquidityDraw"]),
    eventTimestamps: Object.fromEntries(stages.map((k, i) => [k, times[i]]))
  };
}
module.exports = { validateICTCourseSetup, overlap };
