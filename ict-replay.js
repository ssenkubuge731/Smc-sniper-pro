/**
 * ICT historical candle replay runner — review-only.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 * Bounded chronological replay: detectors never see candles after an evaluation.
 */
"use strict";
const { analyzeICTCandles } = require("./ict-market-data");

const DEFAULT_WINDOW_CANDLES = 500;
const DEFAULT_EVALUATION_INTERVAL = 5;
const MAX_WINDOW_CANDLES = 10000;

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
  const windowCandles = input.windowCandles ?? DEFAULT_WINDOW_CANDLES;
  const evaluationInterval = input.evaluationInterval ?? DEFAULT_EVALUATION_INTERVAL;
  if (!Number.isInteger(windowCandles) || windowCandles < 5 || windowCandles > MAX_WINDOW_CANDLES ||
      !Number.isInteger(evaluationInterval) || evaluationInterval < 1) {
    return { strategy: "ICT", signal: "WAIT", reason: "INVALID_REPLAY_OPTIONS", replay: null };
  }
  const snapshots = [];
  // Sample every N candles, starting at the first valid prefix; always include final.
  const evalEnds = [];
  for (let end = 5; end <= candles.length; end += evaluationInterval) evalEnds.push(end);
  if (evalEnds[evalEnds.length - 1] !== candles.length) evalEnds.push(candles.length);

  for (const end of evalEnds) {
    const windowStart = Math.max(0, end - windowCandles);
    const window = candles.slice(windowStart, end);
    const observation = analyzeICTCandles({ instrument, mode, timeframe, candles: window, config });
    const seq = observation.observations?.latestSequence || null;
    const toOriginalIndex = (index) => Number.isInteger(index) ? index + windowStart : null;
    snapshots.push({
      candleIndex: end - 1,
      timestamp: candles[end - 1].timestamp,
      windowStartIndex: windowStart,
      windowCandleCount: window.length,
      signal: observation.signal,
      reason: observation.reason || null,
      sequenceStatus: seq?.status || null,
      sequenceReason: seq?.reason || null,
      eventIndices: seq ? {
        sweep: toOriginalIndex(seq.sweep?.index),
        mss: toOriginalIndex(seq.mss?.index),
        displacement: toOriginalIndex(seq.displacement?.index),
        fvg: toOriginalIndex(seq.fvg?.index)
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
      evaluationInterval,
      windowCandles,
      boundedWindow: candles.length > windowCandles,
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

module.exports = { validateReplay, runICTReplay, DEFAULT_WINDOW_CANDLES, DEFAULT_EVALUATION_INTERVAL, MAX_WINDOW_CANDLES };
