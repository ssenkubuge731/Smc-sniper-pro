/**
 * ICT historical candle replay runner — review-only.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 * Replays chronological prefixes to prevent future-candle lookahead in reports.
 */
"use strict";
const { analyzeICTCandles } = require("./ict-market-data");

function validateReplay(input = {}) {
  if (!input.instrument || !input.mode || !input.timeframe || !Array.isArray(input.candles) ||
      !input.config || input.candles.length < 5) return "REPLAY_INPUT_INCOMPLETE";
  for (let i = 0; i < input.candles.length; i++) {
    const c = input.candles[i];
    if (!c || !Number.isFinite(c.timestamp) ||
        ![c.open, c.high, c.low, c.close].every(Number.isFinite)) return "INVALID_REPLAY_CANDLE";
    if (i && c.timestamp <= input.candles[i - 1].timestamp) return "REPLAY_NOT_CHRONOLOGICAL";
  }
  return null;
}

function runICTReplay(input = {}) {
  const invalid = validateReplay(input);
  if (invalid) return { strategy: "ICT", signal: "WAIT", reason: invalid, replay: null };
  const { instrument, mode, timeframe, candles, config } = input;
  const snapshots = [];
  // Prefix replay: at step i, detectors see only candles through i.
  for (let end = 5; end <= candles.length; end++) {
    const observation = analyzeICTCandles({
      instrument, mode, timeframe, candles: candles.slice(0, end), config
    });
    const seq = observation.observations?.latestSequence || null;
    snapshots.push({
      candleIndex: end - 1,
      timestamp: candles[end - 1].timestamp,
      signal: observation.signal,
      reason: observation.reason || null,
      sequenceStatus: seq?.status || null,
      sequenceReason: seq?.reason || null,
      eventIndices: seq ? {
        sweep: seq.sweep?.index ?? null,
        mss: seq.mss?.index ?? null,
        displacement: seq.displacement?.index ?? null,
        fvg: seq.fvg?.index ?? null
      } : null
    });
  }
  const counts = {};
  const reasonCounts = {};
  for (const s of snapshots) {
    counts[s.sequenceStatus || "NO_SEQUENCE"] = (counts[s.sequenceStatus || "NO_SEQUENCE"] || 0) + 1;
    reasonCounts[s.reason] = (reasonCounts[s.reason] || 0) + 1;
  }
  const firstSequence = snapshots.find(s => s.sequenceStatus && s.sequenceStatus !== "WAITING_FOR_MSS" &&
    s.sequenceStatus !== "WAITING_FOR_DISPLACEMENT" && s.sequenceStatus !== "WAITING_FOR_FVG") || null;
  return {
    strategy: "ICT", signal: "WAIT", reason: "REPLAY_OBSERVATION_ONLY",
    instrument, mode, timeframe,
    replay: {
      candleCount: candles.length,
      evaluatedPrefixes: snapshots.length,
      startTimestamp: candles[0].timestamp,
      endTimestamp: candles[candles.length - 1].timestamp,
      statusCounts: counts,
      reasonCounts,
      firstNonWaitSequence: firstSequence,
      finalSnapshot: snapshots[snapshots.length - 1],
      snapshots
    }
  };
}

module.exports = { validateReplay, runICTReplay };
