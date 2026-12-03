"use strict";

/**
 * Historical CRT outcome accounting.
 * OHLC-only, signal research; never connects to a broker or executes orders.
 * The caller must pass candles strictly AFTER the completed retest candle.
 */

function resolveTargetOutcome({ candles, side, entry, stopLoss, target, entryCandle, maxHoldingMs = Infinity, startTimestamp }) {
  if (!Array.isArray(candles) || !["BUY", "SELL"].includes(side) ||
      ![entry, stopLoss, target].every(Number.isFinite) ||
      !(side === "BUY" ? stopLoss < entry && target > entry : stopLoss > entry && target < entry)) {
    return { outcome: "INVALID", reason: "INVALID_OUTCOME_INPUT" };
  }
  const risk = Math.abs(entry - stopLoss);
  const targetR = Math.abs(target - entry) / risk;
  const startTime = typeof startTimestamp === "number"
    ? (Math.abs(startTimestamp) < 1e12 ? startTimestamp * 1000 : startTimestamp)
    : Date.parse(startTimestamp);
  let maxFavorableR = 0;
  let maxAdverseR = 0;
  let last = null;
  let horizonReached = false;

  if (entryCandle && entryCandle.completed === true &&
      [entryCandle.open, entryCandle.high, entryCandle.low, entryCandle.close].every(Number.isFinite)) {
    const entryStopHit = side === "BUY" ? entryCandle.low <= stopLoss : entryCandle.high >= stopLoss;
    const entryTargetHit = side === "BUY" ? entryCandle.high >= target : entryCandle.low <= target;
    const favourable = side === "BUY" ? entryCandle.high - entry : entry - entryCandle.low;
    const adverse = side === "BUY" ? entry - entryCandle.low : entryCandle.high - entry;
    if (entryStopHit || entryTargetHit) return {
      // Entry fill and stop/target order are unknowable from this OHLC bar.
      // Keep it unresolved; never convert uncertain execution into a loss.
      outcome: "AMBIGUOUS_ENTRY_BAR", targetR, ambiguous: true,
      entryTimestamp: entryCandle.timestamp,
      maxFavorableR: Math.max(0, favourable / risk), maxAdverseR: Math.max(0, adverse / risk)
    };
  }

  for (const candle of candles) {
    if (!candle || candle.completed !== true ||
        ![candle.timestamp, candle.open, candle.high, candle.low, candle.close].every(v => v !== undefined && v !== null) ||
        ![candle.open, candle.high, candle.low, candle.close].every(Number.isFinite) ||
        candle.high < Math.max(candle.open, candle.close, candle.low) ||
        candle.low > Math.min(candle.open, candle.close, candle.high)) continue;
    const time = typeof candle.timestamp === "number"
      ? (Math.abs(candle.timestamp) < 1e12 ? candle.timestamp * 1000 : candle.timestamp)
      : Date.parse(candle.timestamp);
    if (!Number.isFinite(time)) continue;
    if (Number.isFinite(maxHoldingMs) && Number.isFinite(startTime) &&
        time - startTime > maxHoldingMs) {
      horizonReached = true;
      break;
    }
    if (last && time <= last.time) continue;
    last = { candle, time };

    const favourable = side === "BUY" ? candle.high - entry : entry - candle.low;
    const adverse = side === "BUY" ? entry - candle.low : candle.high - entry;
    maxFavorableR = Math.max(maxFavorableR, favourable / risk);
    maxAdverseR = Math.max(maxAdverseR, adverse / risk);
    const stopHit = side === "BUY" ? candle.low <= stopLoss : candle.high >= stopLoss;
    const targetHit = side === "BUY" ? candle.high >= target : candle.low <= target;

    // OHLC cannot reveal intrabar order. Conservative policy: stop first.
    if (stopHit && targetHit) return {
      outcome: "AMBIGUOUS_STOP_FIRST", resultR: -1, targetR, ambiguous: true,
      exitPrice: stopLoss, exitTimestamp: candle.timestamp, maxFavorableR, maxAdverseR
    };
    if (stopHit) return {
      outcome: "LOSS", resultR: -1, targetR, ambiguous: false,
      exitPrice: stopLoss, exitTimestamp: candle.timestamp, maxFavorableR, maxAdverseR
    };
    if (targetHit) return {
      outcome: "WIN", resultR: targetR, targetR, ambiguous: false,
      exitPrice: target, exitTimestamp: candle.timestamp, maxFavorableR, maxAdverseR
    };
  }

  if (!last) return { outcome: "NO_FUTURE_BARS", targetR, maxFavorableR, maxAdverseR };
  const closeR = side === "BUY" ? (last.candle.close - entry) / risk : (entry - last.candle.close) / risk;
  return {
    outcome: horizonReached ? "OPEN_AT_HORIZON" : "OPEN_AT_DATA_END",
    targetR, markToMarketR: closeR, lastTimestamp: last.candle.timestamp,
    maxFavorableR, maxAdverseR
  };
}

function summarizeOutcomes(results) {
  const summary = {
    trades: results.length, wins: 0, losses: 0, ambiguousStopFirst: 0,
    ambiguousEntryBar: 0, partialStops: 0, openAtHorizon: 0, openAtDataEnd: 0, noFutureBars: 0, invalid: 0,
    resolved: 0, winRatePct: null, expectancyR: null, grossR: 0,
    averageMfeR: null, averageMaeR: null
  };
  let resolvedR = 0, mfe = 0, mae = 0, excursionCount = 0;
  for (const result of results) {
    if (result.outcome === "WIN") { summary.wins++; resolvedR += result.resultR; }
    else if (result.outcome === "LOSS") { summary.losses++; resolvedR -= 1; }
    else if (result.outcome === "AMBIGUOUS_STOP_FIRST") {
      summary.ambiguousStopFirst++; resolvedR -= 1;
    } else if (result.outcome === "AMBIGUOUS_ENTRY_BAR" ||
      result.outcome === "AMBIGUOUS_ENTRY_BAR_STOP_FIRST") {
      // Legacy STOP_FIRST values are retained as unresolved for backward compatibility.
      summary.ambiguousEntryBar++;
    } else if (result.outcome === "STOP_AFTER_PARTIAL") {
      summary.partialStops++;
      if (Number.isFinite(result.resultR)) resolvedR += result.resultR;
      else summary.invalid++;
    } else if (result.outcome === "OPEN_AT_HORIZON") summary.openAtHorizon++;
    else if (result.outcome === "OPEN_AT_DATA_END") summary.openAtDataEnd++;
    else if (result.outcome === "NO_FUTURE_BARS") summary.noFutureBars++;
    else summary.invalid++;
    if (Number.isFinite(result.maxFavorableR) && Number.isFinite(result.maxAdverseR)) {
      mfe += result.maxFavorableR;
      mae += result.maxAdverseR;
      excursionCount++;
    }
  }
  summary.resolved = summary.wins + summary.losses + summary.ambiguousStopFirst + summary.partialStops;
  summary.winRatePct = summary.resolved
    ? Number((summary.wins / summary.resolved * 100).toFixed(2)) : null;
  summary.expectancyR = summary.resolved
    ? Number((resolvedR / summary.resolved).toFixed(4)) : null;
  summary.grossR = Number(resolvedR.toFixed(4));
  summary.averageMfeR = excursionCount ? Number((mfe / excursionCount).toFixed(3)) : null;
  summary.averageMaeR = excursionCount ? Number((mae / excursionCount).toFixed(3)) : null;
  return summary;
}

/**
 * One-position CRT research model: realize 50% at +1R, then continue the
 * remaining half toward the supplied target with the original stop unchanged.
 * A target below 1R is treated as a full-position target (it precedes the
 * partial milestone). Conservative OHLC ambiguity policy remains stop-first.
 * This is accounting only; no broker/position-management execution.
 */
function resolveHalfAtOneROutcome({ candles, side, entry, stopLoss, target, entryCandle, maxHoldingMs = Infinity, startTimestamp }) {
  if (!Array.isArray(candles) || !["BUY", "SELL"].includes(side) ||
      ![entry, stopLoss, target].every(Number.isFinite) ||
      !(side === "BUY" ? stopLoss < entry && target > entry : stopLoss > entry && target < entry)) {
    return { outcome: "INVALID", reason: "INVALID_OUTCOME_INPUT" };
  }
  const risk = Math.abs(entry - stopLoss);
  const oneR = side === "BUY" ? entry + risk : entry - risk;
  const targetR = Math.abs(target - entry) / risk;
  const partialEnabled = targetR > 1;
  let partialTaken = false, realizedR = 0, maxFavorableR = 0, maxAdverseR = 0, last = null, horizonReached = false;
  const startTime = typeof startTimestamp === "number"
    ? (Math.abs(startTimestamp) < 1e12 ? startTimestamp * 1000 : startTimestamp)
    : Date.parse(startTimestamp);
  if (entryCandle && entryCandle.completed === true &&
      [entryCandle.open, entryCandle.high, entryCandle.low, entryCandle.close].every(Number.isFinite)) {
    const stopHit = side === "BUY" ? entryCandle.low <= stopLoss : entryCandle.high >= stopLoss;
    const targetHit = side === "BUY" ? entryCandle.high >= target : entryCandle.low <= target;
    const partialHit = partialEnabled && (side === "BUY" ? entryCandle.high >= oneR : entryCandle.low <= oneR);
    if (stopHit || targetHit || partialHit) return {
      // Entry fill and stop/target order are unknowable from this OHLC bar.
      // Keep it unresolved; never convert uncertain execution into a loss.
      outcome: "AMBIGUOUS_ENTRY_BAR", targetR, ambiguous: true,
      entryTimestamp: entryCandle.timestamp, partialAtOneR: false,
      maxFavorableR: Math.max(0, (side === "BUY" ? entryCandle.high - entry : entry - entryCandle.low) / risk),
      maxAdverseR: Math.max(0, (side === "BUY" ? entry - entryCandle.low : entryCandle.high - entry) / risk)
    };
  }
  for (const candle of candles) {
    if (!candle || candle.completed !== true ||
        ![candle.timestamp, candle.open, candle.high, candle.low, candle.close].every(v => v !== undefined && v !== null) ||
        ![candle.open, candle.high, candle.low, candle.close].every(Number.isFinite) ||
        candle.high < Math.max(candle.open, candle.close, candle.low) ||
        candle.low > Math.min(candle.open, candle.close, candle.high)) continue;
    const time = typeof candle.timestamp === "number"
      ? (Math.abs(candle.timestamp) < 1e12 ? candle.timestamp * 1000 : candle.timestamp)
      : Date.parse(candle.timestamp);
    if (!Number.isFinite(time)) continue;
    if (Number.isFinite(maxHoldingMs) && Number.isFinite(startTime) && time - startTime > maxHoldingMs) {
      horizonReached = true;
      break;
    }
    if (last && time <= last.time) continue;
    last = { candle, time };
    const favourable = side === "BUY" ? candle.high - entry : entry - candle.low;
    const adverse = side === "BUY" ? entry - candle.low : candle.high - entry;
    maxFavorableR = Math.max(maxFavorableR, favourable / risk);
    maxAdverseR = Math.max(maxAdverseR, adverse / risk);
    const stopHit = side === "BUY" ? candle.low <= stopLoss : candle.high >= stopLoss;
    const targetHit = side === "BUY" ? candle.high >= target : candle.low <= target;
    const partialHit = partialEnabled && (side === "BUY" ? candle.high >= oneR : candle.low <= oneR);
    // Intrabar order is unknown: if the stop is touched, conservatively stop first.
    if (stopHit) return {
      outcome: partialTaken ? "STOP_AFTER_PARTIAL" : "LOSS",
      resultR: partialTaken ? realizedR - 0.5 : -1, targetR, ambiguous: targetHit || partialHit,
      partialAtOneR: partialTaken, exitPrice: stopLoss, exitTimestamp: candle.timestamp,
      maxFavorableR, maxAdverseR
    };
    if (targetHit) {
      // If both +1R and a farther target are touched in one OHLC bar, assume
      // milestone order (+1R first) for research and flag intrabar ambiguity.
      if (partialTaken || (partialEnabled && partialHit)) realizedR = 0.5 + 0.5 * targetR;
      else realizedR = targetR;
      return { outcome: "WIN", resultR: realizedR, targetR, ambiguous: partialHit && targetR > 1,
        partialAtOneR: partialTaken || (partialEnabled && partialHit), exitPrice: target, exitTimestamp: candle.timestamp,
        maxFavorableR, maxAdverseR };
    }
    if (partialHit && !partialTaken) { partialTaken = true; realizedR = 0.5; }
  }
  if (!last) return { outcome: "NO_FUTURE_BARS", targetR, maxFavorableR, maxAdverseR, partialAtOneR: false };
  const closeR = side === "BUY" ? (last.candle.close - entry) / risk : (entry - last.candle.close) / risk;
  const markR = partialTaken ? realizedR + 0.5 * closeR : closeR;
  return { outcome: horizonReached ? "OPEN_AT_HORIZON" : "OPEN_AT_DATA_END", targetR, markToMarketR: markR,
    partialAtOneR: partialTaken, realizedR, lastTimestamp: last.candle.timestamp, maxFavorableR, maxAdverseR };
}

function isAmbiguousEntryOutcome(outcome) {
  return outcome === "AMBIGUOUS_ENTRY_BAR" ||
    outcome === "AMBIGUOUS_ENTRY_BAR_STOP_FIRST";
}

function classifyEntryOutcomes(outcomes) {
  const result = {
    eligibleSignals: outcomes.length,
    cleanEntryBars: 0,
    ambiguousEntryBars: 0,
    invalidOrMissingEntryBars: 0
  };
  for (const outcome of outcomes) {
    if (isAmbiguousEntryOutcome(outcome)) result.ambiguousEntryBars++;
    else if (!outcome || outcome === "INVALID") result.invalidOrMissingEntryBars++;
    else result.cleanEntryBars++;
  }
  return result;
}

function roundCostPriceUnits(value) {
  return Number.isFinite(value) ? Number(value.toFixed(8)) : null;
}

module.exports = {
  resolveTargetOutcome, resolveHalfAtOneROutcome, summarizeOutcomes,
  isAmbiguousEntryOutcome, classifyEntryOutcomes, roundCostPriceUnits
};
