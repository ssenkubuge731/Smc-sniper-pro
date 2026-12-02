/**
 * Deterministic forward outcome scoring for course-based ICT replay.
 * Scoring starts AFTER the confirmed entry candle; same-bar stop/target is
 * ambiguous and excluded from the win-rate denominator.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";

function scoreCandidate(candles, candidate, maxBars) {
  if (!Array.isArray(candles) || !candidate || !Number.isInteger(candidate.entryIndex) ||
      candidate.entryIndex < 0 || candidate.entryIndex >= candles.length ||
      !Number.isInteger(maxBars) || maxBars < 1 ||
      !candidate.validation || !["BUY", "SELL"].includes(candidate.sweep?.direction)) {
    return { result: "INVALID_CANDIDATE", exitIndex: null, exitPrice: null };
  }
  const { stopPrice, targetPrice } = candidate.validation;
  if (!Number.isFinite(stopPrice) || !Number.isFinite(targetPrice) ||
      !Number.isFinite(candidate.validation.entryPrice)) {
    return { result: "INVALID_CANDIDATE", exitIndex: null, exitPrice: null };
  }
  const direction = candidate.sweep.direction;
  for (let i = candidate.entryIndex + 1; i < candles.length && i <= candidate.entryIndex + maxBars; i++) {
    const c = candles[i];
    if (!c || ![c.high, c.low].every(Number.isFinite)) continue;
    const stop = direction === "BUY" ? c.low <= stopPrice : c.high >= stopPrice;
    const target = direction === "BUY" ? c.high >= targetPrice : c.low <= targetPrice;
    if (stop && target) return { result: "AMBIGUOUS", exitIndex: i, exitPrice: null };
    if (stop) return { result: "LOSS", exitIndex: i, exitPrice: stopPrice };
    if (target) return { result: "WIN", exitIndex: i, exitPrice: targetPrice };
  }
  return { result: "TIMEOUT", exitIndex: null, exitPrice: null };
}

function selectNonOverlappingCandidates(candles, candidates, maxBars) {
  const ordered = [...candidates].sort((a, b) => a.entryIndex - b.entryIndex);
  const trades = [];
  let nextFreeIndex = -1;
  for (const candidate of ordered) {
    if (!Number.isInteger(candidate.entryIndex) || candidate.entryIndex <= nextFreeIndex) continue;
    const outcome = scoreCandidate(candles, candidate, maxBars);
    if (outcome.result === "INVALID_CANDIDATE") continue;
    if (outcome.exitIndex !== null) nextFreeIndex = outcome.exitIndex;
    trades.push({ candidate, ...outcome });
  }
  return trades;
}

module.exports = { scoreCandidate, selectNonOverlappingCandidates };
