import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { detectCRTSequence, detectCRTLtfEvidence, timestampMilliseconds } = require("../crt-market-adapter.js");
const { evaluateCRTFromCandles } = require("../crt-market-adapter.js");
const { classifySweep, evaluateCRT } = require("../crt-engine.js");
const { resolveTargetOutcome, resolveHalfAtOneROutcome, summarizeOutcomes, isAmbiguousEntryOutcome, classifyEntryOutcomes, roundCostPriceUnits } = require("../crt-backtest.js");

const DATA_FROM = "2024-12-02";
const DATA_TO = "2026-01-06";
const FROM = Date.parse(process.env.CRT_BACKTEST_FROM || "2025-01-01T00:00:00Z");
const TO = Date.parse(process.env.CRT_BACKTEST_TO || "2026-01-01T00:00:00Z");
assert.ok(Number.isFinite(FROM) && Number.isFinite(TO) && TO > FROM,
  "CRT_BACKTEST_FROM and CRT_BACKTEST_TO must be valid increasing ISO timestamps");
const DATA_BUFFER_BEFORE_MS = 30 * 24 * 3600000;
const DATA_BUFFER_AFTER_MS = 5 * 24 * 3600000;
const HTF_WINDOW = 16;
const LTF_CONFIRMATION_HORIZON_MS = { SCALPING: 2 * 3600000, INTRADAY: 6 * 3600000 };
function confirmationHorizonMs(mode, htfName, ltfName) {
  if (htfName === "D1" && ltfName === "H1") return 48 * 3600000;
  if (htfName === "D1" && ltfName === "H4") return 24 * 3600000;
  if (htfName === "H4" && ltfName === "M15") return 12 * 3600000;
  return LTF_CONFIRMATION_HORIZON_MS[mode];
}
// Research-only maximum holding horizons, not CRT strategy rules.
const HOLDING_HORIZON_MS = { SCALPING: 24 * 3600000, INTRADAY: 5 * 24 * 3600000 };
const LTF_OPTIONS = { pivotLeft: 2, pivotRight: 2, minimumDisplacementBodyRatio: 0.60 };
const SESSIONS = ["LONDON_OPEN", "NEW_YORK_AM"];

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  const header = lines.shift().split(",").map(x => x.trim().toLowerCase());
  const ix = Object.fromEntries(header.map((x, i) => [x, i]));
  const timeIndex = ix.time ?? ix.timestamp;
  assert.ok(timeIndex !== undefined, "CSV missing time/timestamp");
  for (const key of ["open", "high", "low", "close"])
    assert.ok(ix[key] !== undefined, "CSV missing " + key);
  const candles = lines.map((line, i) => {
    const cells = line.split(",");
    const rawTime = cells[timeIndex].trim();
    const timestamp = /^\d+$/.test(rawTime) ? Number(rawTime) : Date.parse(rawTime.includes("T") ? rawTime : rawTime.replace(" ", "T") + "Z");
    const open = Number(cells[ix.open]), high = Number(cells[ix.high]);
    const low = Number(cells[ix.low]), close = Number(cells[ix.close]);
    assert.ok(Number.isFinite(timestamp) && [open, high, low, close].every(Number.isFinite),
      "Invalid CSV candle row " + (i + 2));
    assert.ok(high >= Math.max(open, close, low) && low <= Math.min(open, close, high),
      "Invalid OHLC row " + (i + 2));
    return { timestamp, open, high, low, close, completed: true };
  }).filter(c => c.timestamp >= FROM - DATA_BUFFER_BEFORE_MS && c.timestamp < TO + DATA_BUFFER_AFTER_MS).sort((a, b) => a.timestamp - b.timestamp);
  for (let i = 1; i < candles.length; i++)
    assert.ok(candles[i].timestamp > candles[i - 1].timestamp, "Duplicate timestamps");
  assert.ok(candles.length > 100, "Insufficient 2025 candles");
  return candles;
}

function aggregateHourly(hourly, periodHours) {
  const duration = periodHours * 3600000, groups = new Map();
  for (const candle of hourly) {
    const start = Math.floor(candle.timestamp / duration) * duration;
    if (!groups.has(start)) groups.set(start, []);
    groups.get(start).push(candle);
  }
  const output = [];
  for (const [timestamp, bars] of groups) {
    // Forex has occasional daily maintenance gaps; retain a UTC D1 bar only
    // when at least 20 of that date's 24 hourly bars are present. H4 remains
    // strict: all four consecutive hourly candles are required.
    if (periodHours === 24) {
      if (bars.length < 20) continue;
    } else {
      if (bars.length !== periodHours) continue;
      if (!bars.every((bar, i) => bar.timestamp === timestamp + i * 3600000)) continue;
    }
    output.push({
      timestamp, open: bars[0].open,
      high: Math.max(...bars.map(x => x.high)),
      low: Math.min(...bars.map(x => x.low)),
      close: bars[bars.length - 1].close, completed: true
    });
  }
  return output.sort((a, b) => a.timestamp - b.timestamp);
}

function timeOf(value) { return timestampMilliseconds(value); }

function lowerBoundTimestamp(bars, timestamp) {
  let low = 0, high = bars.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (bars[middle].timestamp < timestamp) low = middle + 1;
    else high = middle;
  }
  return low;
}
function upperBoundTimestamp(bars, timestamp) {
  let low = 0, high = bars.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (bars[middle].timestamp <= timestamp) low = middle + 1;
    else high = middle;
  }
  return low;
}
function sliceAfterThrough(bars, afterTimestamp, throughTimestamp) {
  const start = upperBoundTimestamp(bars, afterTimestamp);
  const end = upperBoundTimestamp(bars, throughTimestamp);
  return bars.slice(start, end);
}
function sliceFromThrough(bars, fromTimestamp, throughTimestamp) {
  const start = lowerBoundTimestamp(bars, fromTimestamp);
  const end = upperBoundTimestamp(bars, throughTimestamp);
  return bars.slice(start, end);
}
function timeframeMilliseconds(name) {
  const values = { M1: 60000, M5: 300000, M15: 900000, H1: 3600000, H4: 14400000, D1: 86400000 };
  return values[name] || null;
}
function findIntrabarSweepConfirmation(reference, sweep, side, ltfBars, htfName, ltfName) {
  const sweepOpen = timeOf(sweep.timestamp);
  const htfMs = timeframeMilliseconds(htfName), ltfMs = timeframeMilliseconds(ltfName);
  if (!Number.isFinite(sweepOpen) || !htfMs || !ltfMs) return null;
  const sweepClose = sweepOpen + htfMs;
  const candidates = sliceFromThrough(ltfBars, sweepOpen, sweepClose - ltfMs);
  const found = candidates.find(bar => {
    const sweptLow = bar.low < reference.low;
    const sweptHigh = bar.high > reference.high;
    const closesInside = bar.close > reference.low && bar.close < reference.high;
    if (!closesInside || (sweptLow && sweptHigh)) return false;
    return side === "BUY" ? sweptLow && !sweptHigh : sweptHigh && !sweptLow;
  });
  return found ? found.timestamp + ltfMs : null;
}

function scanPair({ model, mode, htfName, ltfName, htfBars, ltfBars }) {
  const seenSweeps = new Set(), trades = [], reasons = {};
  let referencesChecked = 0, detected = 0, ltfReady = 0, rrQualified = 0;
  const ltfWindow = confirmationHorizonMs(mode, htfName, ltfName);
  // Count only reference candles inside the requested window. Load a 30-day
  // pre-window buffer for HTF context and a 5-day post-window buffer for exits.
  const scanStart = lowerBoundTimestamp(htfBars, FROM);
  const scanEnd = lowerBoundTimestamp(htfBars, TO);
  for (let i = scanStart; i < Math.min(scanEnd, htfBars.length - 2); i++) {
    const window = htfBars.slice(i, i + HTF_WINDOW);
    const reference = htfBars[i];
    const sequence = detectCRTSequence({
      model, mode, htfTimeframe: htfName, ltfTimeframe: ltfName,
      reference, htfCandles: window,
      sessionModel: model === "TIME_BASED_SESSION" ? "SESSION_SWEEP" : undefined,
      options: { sessions: SESSIONS }
    });
    referencesChecked++;
    if (!sequence.valid) {
      const reason = sequence.reason || "UNKNOWN";
      reasons[reason] = (reasons[reason] || 0) + 1;
      continue;
    }
    detected++;
    const anchor = model === "CLASSIC_3_CANDLE" || model === "TIME_BASED_SESSION"
      ? sequence.input.distributionCandle
      : model === "MULTIPLE_CANDLE"
        ? sequence.input.distributionCandles.at(-1)
        : sequence.input.sweep;
    const anchorOpenMs = timeOf(anchor.timestamp);
    const htfMs = timeframeMilliseconds(htfName);
    if (!Number.isFinite(anchorOpenMs) || !htfMs) continue;
    const anchorCloseMs = anchorOpenMs + htfMs;
    const side = classifySweep(sequence.input.reference, sequence.input.sweep).direction;
    const killZoneTimestamp = findIntrabarSweepConfirmation(
      sequence.input.reference, sequence.input.sweep, side, ltfBars, htfName, ltfName
    );
    if (!Number.isFinite(killZoneTimestamp)) {
      const reason = "LTF_SWEEP_CONFIRMATION_NOT_FOUND";
      reasons[reason] = (reasons[reason] || 0) + 1;
      continue;
    }
    const ltfWindowBars = sliceAfterThrough(ltfBars, anchorCloseMs, anchorCloseMs + ltfWindow);
    const ltfAnchor = { ...anchor, timestamp: anchorCloseMs };
    const evidence = detectCRTLtfEvidence({
      candles: ltfWindowBars, side, anchorTimestamp: anchorCloseMs,
      options: LTF_OPTIONS
    });
    if (!evidence.valid) {
      const reason = evidence.reason || "LTF_EVIDENCE_NOT_READY";
      reasons[reason] = (reasons[reason] || 0) + 1;
      continue;
    }
    ltfReady++;
    // Evaluate the exact sequence/evidence already validated, without re-detecting.
    const signal = evaluateCRT({
      ...sequence.input,
      mode, htfTimeframe: htfName, ltfTimeframe: ltfName,
      killZoneTimestamp: killZoneTimestamp,
      sessionModel: model === "TIME_BASED_SESSION" ? "SESSION_SWEEP" : undefined,
      options: { sessions: SESSIONS, requireKillZone: true },
      ltf: evidence.ltf
    });
    if (!["BUY", "SELL"].includes(signal.signal)) {
      const reason = signal.reason || "ENGINE_WAIT";
      reasons[reason] = (reasons[reason] || 0) + 1;
      continue;
    }
    rrQualified++;
    const sweepKey = String(sequence.input.sweep.timestamp);
    if (seenSweeps.has(sweepKey)) continue;
    seenSweeps.add(sweepKey);

    const retestMs = timeOf(evidence.ltf.retestTimestamp);
    if (!Number.isFinite(retestMs)) continue;
    const entryCandle = ltfWindowBars.find(bar => timeOf(bar.timestamp) === retestMs);
    if (!entryCandle) continue;
    // Never use the retest candle's later OHLC to decide an exit. It is the
    // entry-touch candle; outcome accounting starts on the next completed bar.
    // Pass the complete available post-entry history. resolveTargetOutcome
    // needs the first candle beyond maxHoldingMs to distinguish OPEN_AT_HORIZON
    // from OPEN_AT_DATA_END; pre-truncating at the horizon hides that boundary.
    const afterRetest = ltfBars.slice(upperBoundTimestamp(ltfBars, retestMs));
    const targets = {};
    for (const key of ["tp1", "tp2", "tp3"]) {
      const price = signal.targets?.[key];
      if (!Number.isFinite(price)) continue;
      targets[key] = resolveHalfAtOneROutcome({
        candles: afterRetest, side: signal.signal, entry: signal.entry,
        stopLoss: signal.stopLoss, target: price, entryCandle,
        maxHoldingMs: HOLDING_HORIZON_MS[mode], startTimestamp: retestMs
      });
    }
    const sweepStop = side === "BUY" ? sequence.input.sweep.low : sequence.input.sweep.high;
    const mssStop = side === "BUY" ? evidence.ltf.mssSwingLow : evidence.ltf.mssSwingHigh;
    const referenceCandle = sequence.input.reference;
    const sweepCandle = sequence.input.sweep;
    const distributionCandles = model === "CLASSIC_3_CANDLE" || model === "TIME_BASED_SESSION"
      ? [sequence.input.distributionCandle]
      : model === "MULTIPLE_CANDLE" ? sequence.input.distributionCandles : [];
    const candleSnapshot = candle => candle ? {
      timestamp: candle.timestamp,
      open: candle.open, high: candle.high, low: candle.low, close: candle.close,
      range: Number((candle.high - candle.low).toFixed(6)),
      body: Number(Math.abs(candle.close - candle.open).toFixed(6)),
      bodyToRange: candle.high > candle.low
        ? Number((Math.abs(candle.close - candle.open) / (candle.high - candle.low)).toFixed(4)) : null
    } : null;
    const zone = evidence.ltf.entryZone;
    // Match engine geometry: MSS extreme must sit beyond the full entry zone.
    const validMssStop = Number.isFinite(mssStop) && zone &&
      (side === "BUY" ? mssStop < zone.low : mssStop > zone.high);
    const riskDistance = Math.abs(signal.entry - signal.stopLoss);
    const mssRiskDistance = validMssStop ? Math.abs(signal.entry - mssStop) : null;
    const mssStopTargets = {};
    if (validMssStop) for (const key of ["tp1", "tp2", "tp3"]) {
      const price = signal.targets?.[key];
      if (!Number.isFinite(price)) continue;
      mssStopTargets[key] = resolveHalfAtOneROutcome({
        candles: afterRetest, side: signal.signal, entry: signal.entry,
        stopLoss: mssStop, target: price, entryCandle,
        maxHoldingMs: HOLDING_HORIZON_MS[mode], startTimestamp: retestMs
      });
    }
    const mssStopRrToTp2 = validMssStop && Number.isFinite(signal.targets?.tp2) && mssRiskDistance > 0
      ? Math.abs(signal.targets.tp2 - signal.entry) / mssRiskDistance : null;
    trades.push({
      model, mode, htf: htfName, ltf: ltfName, side: signal.signal,
      referenceTimestamp: referenceCandle.timestamp,
      sweepTimestamp: sweepCandle.timestamp,
      retestTimestamp: evidence.ltf.retestTimestamp,
      entryTimestamp: entryCandle.timestamp,
      entryCandle: candleSnapshot(entryCandle),
      candleGeometry: {
        reference: candleSnapshot(referenceCandle),
        sweep: candleSnapshot(sweepCandle),
        distribution: distributionCandles.map(candleSnapshot),
        sweepBeyondReference: side === "BUY"
          ? Number((referenceCandle.low - sweepCandle.low).toFixed(6))
          : Number((sweepCandle.high - referenceCandle.high).toFixed(6)),
        sweepCloseReclaimDepth: side === "BUY"
          ? Number((sweepCandle.close - referenceCandle.low).toFixed(6))
          : Number((referenceCandle.high - sweepCandle.close).toFixed(6)),
        referenceRange: Number((referenceCandle.high - referenceCandle.low).toFixed(6)),
        sweepRangeToReferenceRange: referenceCandle.high > referenceCandle.low
          ? Number(((sweepCandle.high - sweepCandle.low) /
            (referenceCandle.high - referenceCandle.low)).toFixed(4)) : null,
        entryToReferenceRangePct: referenceCandle.high > referenceCandle.low
          ? Number(((signal.entry - referenceCandle.low) /
            (referenceCandle.high - referenceCandle.low) * 100).toFixed(2)) : null
      },
      ltfSweepConfirmationTimestamp: killZoneTimestamp,
      entry: signal.entry, stopLoss: signal.stopLoss, targets: signal.targets,
      stopSource: signal.stopLoss === sweepStop ? "SWEEP_EXTREME" : "MSS_STRUCTURE",
      riskDistance, riskPctOfEntry: signal.entry !== 0 ? riskDistance / Math.abs(signal.entry) * 100 : null,
      sweepStopRiskDistance: Math.abs(signal.entry - sweepStop),
      mssStopRiskDistance: mssRiskDistance,
      mssStopWouldBeWider: mssRiskDistance !== null ? mssRiskDistance > riskDistance : null,
      rrToTp2: signal.rr, outcomes: targets,
      mssStopRrToTp2, mssStopOutcomes: mssStopTargets
    });
  }
  const targetSummary = {};
  const entryClassification = {
    ...classifyEntryOutcomes(trades.map(trade => trade.outcomes.tp2?.outcome)),
    lateOrMissedEntries: "NOT_CLASSIFIED: no CRT-approved late-entry price/distance rule exists"
  };
  for (const key of ["tp1", "tp2", "tp3"]) {
    const available = trades.filter(t => t.outcomes[key]).map(t => t.outcomes[key]);
    const cleanOnly = available.filter(r => !isAmbiguousEntryOutcome(r.outcome));
    if (available.length) targetSummary[key] = {
      conservativeAll: summarizeOutcomes(available),
      cleanEntryBarsOnly: summarizeOutcomes(cleanOnly),
      entryBarAmbiguityExcludedFromCleanSample: available.length - cleanOnly.length
    };
  }
  const sortedRisk = trades.map(t => t.riskDistance).filter(Number.isFinite).sort((a, b) => a - b);
  const quantile = q => sortedRisk.length ? Number(sortedRisk[Math.min(sortedRisk.length - 1, Math.floor((sortedRisk.length - 1) * q))].toFixed(6)) : null;
  const mssRiskValues = trades.map(t => t.mssStopRiskDistance).filter(Number.isFinite).sort((a,b)=>a-b);
  const mssQuantile = q => mssRiskValues.length ? Number(mssRiskValues[Math.min(mssRiskValues.length - 1, Math.floor((mssRiskValues.length - 1) * q))].toFixed(6)) : null;
  const stopMethodComparison = {};
  for (const key of ["tp1", "tp2", "tp3"]) {
    // Compare both stop methods on the exact same eligible trade subset.
    const comparable = trades.filter(t => t.outcomes[key] && t.mssStopOutcomes[key]);
    const base = comparable.map(t => t.outcomes[key]);
    const mss = comparable.map(t => t.mssStopOutcomes[key]);
    if (base.length || mss.length) {
      const riskFor = (trade, method) => method === "sweep"
        ? Math.abs(trade.entry - trade.stopLoss)
        : trade.mssStopRiskDistance;
      const costSensitivity = method => {
        const source = method === "sweep" ? base : mss;
        const selected = comparable;
        const costs = [0, 0.0001, 0.0002, 0.0003];
        return costs.map(costPriceUnits => {
          let netR = 0, grossRTotal = 0, inverseRiskTotal = 0, count = 0, openExcluded = 0;
          for (let i = 0; i < source.length; i++) {
            const result = source[i];
            const trade = selected[i];
            const risk = riskFor(trade, method);
            if (!Number.isFinite(risk) || risk <= 0) continue;
            // Keep expectancy on resolved outcomes only; do not mix open mark-to-market
            // observations into the resolved win/loss sample.
            if (!Number.isFinite(result.resultR)) { openExcluded++; continue; }
            grossRTotal += result.resultR;
            netR += result.resultR - costPriceUnits / risk;
            inverseRiskTotal += 1 / risk;
            count++;
          }
          const grossExpectancy = count ? grossRTotal / count : null;
          const breakEvenCost = count && grossRTotal > 0 && inverseRiskTotal > 0
            ? grossRTotal / inverseRiskTotal : null;
          return {
            assumedRoundTripCostPriceUnits: costPriceUnits,
            resolvedTradesIncluded: count,
            openTradesExcluded: openExcluded,
            grossExpectancyR: grossExpectancy === null ? null : Number(grossExpectancy.toFixed(4)),
            netExpectancyR: count ? Number((netR / count).toFixed(4)) : null,
            breakEvenRoundTripCostPriceUnits: breakEvenCost === null ? null : roundCostPriceUnits(breakEvenCost)
          };
        });
      };
      stopMethodComparison[key] = {
        sweepExtreme: base.length ? summarizeOutcomes(base) : null,
        mssStructure: mss.length ? summarizeOutcomes(mss) : null,
        comparableTrades: mss.length,
        illustrativeCostSensitivity: {
          units: "EURUSD price units per complete round trip (1, 2 and 3 pips); illustrative sensitivity only",
          sweepExtreme: costSensitivity("sweep"),
          mssStructure: costSensitivity("mss")
        }
      };
    }
  }
  const riskAudit = {
    stopSourceCounts: trades.reduce((a, t) => { a[t.stopSource] = (a[t.stopSource] || 0) + 1; return a; }, {}),
    sweepStopRiskDistancePriceQuantiles: { min: quantile(0), p10: quantile(0.10), median: quantile(0.50), p90: quantile(0.90), max: quantile(1) },
    mssStopRiskDistancePriceQuantiles: { min: mssQuantile(0), p10: mssQuantile(0.10), median: mssQuantile(0.50), p90: mssQuantile(0.90), max: mssQuantile(1) },
    medianRiskPctOfEntry: trades.length ? Number([...trades].map(t => t.riskPctOfEntry).filter(Number.isFinite).sort((a,b)=>a-b)[Math.floor(trades.length/2)]?.toFixed(6) ?? null) : null,
    mssStopComparableTrades: mssRiskValues.length,
    mssStopWouldBeWiderCount: trades.filter(t => t.mssStopWouldBeWider === true).length,
    mssStopWouldBeNarrowerCount: trades.filter(t => t.mssStopWouldBeWider === false && t.mssStopRiskDistance !== null).length,
    stopMethodComparison,
    costModel: "Illustrative price-unit sensitivity only at 0, 1, 2 and 3 pips round trip. These are not broker quotes; commission, swap, slippage, latency and executable bid/ask modelling remain unavailable.",
    note: "Research comparison only. MSS alternative uses the same entry and targets; no engine strategy rule is changed."
  };
  const invalidOutcomeAudit = Object.fromEntries(["tp1", "tp2", "tp3"].map(key => {
    const invalid = trades.filter(trade => trade.outcomes[key]?.outcome === "INVALID");
    const reasonCounts = {};
    for (const trade of invalid) {
      const reason = trade.outcomes[key].reason || "UNSPECIFIED";
      reasonCounts[reason] = (reasonCounts[reason] || 0) + 1;
    }
    return [key, {
      count: invalid.length,
      reasons: reasonCounts,
      examples: invalid.slice(0, 10).map(trade => ({
        side: trade.side, entry: trade.entry, stopLoss: trade.stopLoss,
        target: trade.targets?.[key], riskDistance: trade.riskDistance,
        retestTimestamp: trade.retestTimestamp,
        outcome: trade.outcomes[key]
      }))
    }];
  }));
  return {
    instrument: "EURUSD", model, mode, timeframePair: htfName + "->" + ltfName,
    referencesChecked, htfSequencesDetected: detected, ltfEvidenceReady: ltfReady,
    rrQualifiedBeforeSweepDeduplication: rrQualified, uniqueTrades: trades.length,
    entryClassification,
    riskAudit, targetOutcomes: targetSummary, invalidOutcomeAudit, waitReasons: reasons,
    sampleTrades: trades.slice(0, 5),
    // Complete per-trade ledger: no sampling or truncation. MFE/MAE are in R
    // and come from the outcome resolver's completed post-entry OHLC scan.
    tradeLedgerCount: trades.length,
    tradeLedger: trades.map(trade => {
      const costAdjustedOutcomes = {};
      for (const [targetKey, outcome] of Object.entries(trade.outcomes || {})) {
        const risk = trade.riskDistance;
        const resolved = Number.isFinite(outcome.resultR) && Number.isFinite(risk) && risk > 0;
        costAdjustedOutcomes[targetKey] = {
          outcome: outcome.outcome,
          exitTimestamp: outcome.exitTimestamp ?? outcome.lastTimestamp ?? null,
          exitPrice: outcome.exitPrice ?? null,
          grossResultR: resolved ? outcome.resultR : null,
          markToMarketR: Number.isFinite(outcome.markToMarketR) ? outcome.markToMarketR : null,
          partialAtOneR: outcome.partialAtOneR ?? false,
          maxFavorableR: Number.isFinite(outcome.maxFavorableR) ? outcome.maxFavorableR : null,
          maxAdverseR: Number.isFinite(outcome.maxAdverseR) ? outcome.maxAdverseR : null,
          // Illustrative 1/2/3-pip round-trip costs, not broker-verified costs.
          netResultRByRoundTripCostPips: [0, 1, 2, 3].map(pips => ({
            roundTripCostPips: pips,
            netResultR: resolved
              ? roundCostPriceUnits(outcome.resultR - (pips * 0.0001) / risk)
              : null
          }))
        };
      }
      return {
        ...trade,
        entryClassification: classifyEntryOutcomes([trade.outcomes.tp2?.outcome]),
        costAdjustedOutcomes
      };
    }),
    largestRiskTrades: [...trades].sort((a, b) => b.riskDistance - a.riskDistance)
      .slice(0, 10).map(t => ({
        model: t.model, mode: t.mode, htf: t.htf, ltf: t.ltf, side: t.side,
        referenceTimestamp: t.referenceTimestamp, sweepTimestamp: t.sweepTimestamp,
        entry: t.entry, stopLoss: t.stopLoss, riskDistance: t.riskDistance,
        rrToTp2: t.rrToTp2, candleGeometry: t.candleGeometry
      })),
    tradeKeys: trades.map(t => t.sweepTimestamp)
  };
}

const temp = await mkdtemp(join(tmpdir(), "eurusd-crt-outcomes-"));
try {
  console.log("Downloading EURUSD bid candles from Dukascopy.");
  for (const tf of ["m1", "m5", "m15", "h1"]) {
    execFileSync("npx", ["--yes", "dukascopy-node@1.52.0", "-i", "eurusd",
      "-from", DATA_FROM, "-to", DATA_TO, "-t", tf, "-p", "bid", "-f", "csv",
      "--directory", temp, "--file-name", "eurusd-" + tf,
      "--cache", "--retries", "3", "--batch-size", "5", "--batch-pause", "1000"
    ], { stdio: "inherit" });
  }
  async function load(tf) {
    return parseCsv(await readFile(join(temp, "eurusd-" + tf + ".csv"), "utf8"));
  }
  const m1=await load("m1"), m5=await load("m5"), m15=await load("m15"), h1=await load("h1");
  const h4=aggregateHourly(h1,4), d1=aggregateHourly(h1,24);
  assert.ok(d1.length>10,"Not enough valid UTC D1 aggregates");
  for (const [name,bars] of [["M1",m1],["M5",m5],["M15",m15],["H1",h1],["H4 derived from H1",h4],["D1 derived from H1",d1]]) {
    console.log(JSON.stringify({dataset:name,candles:bars.length,from:bars[0]?new Date(bars[0].timestamp).toISOString():null,to:bars.at(-1)?new Date(bars.at(-1).timestamp).toISOString():null}));
  }
  const pairs = [
    { mode: "SCALPING", htfName: "M15", ltfName: "M1", htfBars: m15, ltfBars: m1 },
    { mode: "SCALPING", htfName: "H1", ltfName: "M5", htfBars: h1, ltfBars: m5 },
    { mode: "INTRADAY", htfName: "H4", ltfName: "M15", htfBars: h4, ltfBars: m15 },
    { mode: "INTRADAY", htfName: "H4", ltfName: "H1", htfBars: h4, ltfBars: h1 },
    { mode: "INTRADAY", htfName: "D1", ltfName: "H1", htfBars: d1, ltfBars: h1 },
    { mode: "INTRADAY", htfName: "D1", ltfName: "H4", htfBars: d1, ltfBars: h4 }
  ];
  const results = [];
  for (const pair of pairs) {
    for (const model of ["CLASSIC_3_CANDLE", "TWO_CANDLE", "INSIDE_BAR",
      "MULTIPLE_INSIDE_CANDLES", "MULTIPLE_CANDLE", "TIME_BASED_SESSION"]) {
      const result = scanPair({ ...pair, model });
      results.push(result);
      console.log(JSON.stringify(result));
    }
  }
  const overlapGroups = new Map();
  for (const result of results) for (const sweepTimestamp of result.tradeKeys || []) {
    const key = result.mode + "|" + result.timeframePair + "|" + sweepTimestamp;
    if (!overlapGroups.has(key)) overlapGroups.set(key, new Set());
    overlapGroups.get(key).add(result.model);
  }
  const overlapStats = {
    sharedSweepKeysAcrossModels: [...overlapGroups.values()].filter(set => set.size > 1).length,
    maximumModelsOnOneSweep: Math.max(0, ...[...overlapGroups.values()].map(set => set.size)),
    sharedModelPairs: {}
  };
  for (const set of overlapGroups.values()) {
    const models = [...set].sort();
    if (models.length < 2) continue;
    for (let a = 0; a < models.length; a++) for (let b = a + 1; b < models.length; b++) {
      const pair = models[a] + " + " + models[b];
      overlapStats.sharedModelPairs[pair] = (overlapStats.sharedModelPairs[pair] || 0) + 1;
    }
  }
  const pairSignalCoverage = new Map();
  for (const result of results) {
    const pairKey = result.mode + "|" + result.timeframePair;
    if (!pairSignalCoverage.has(pairKey)) pairSignalCoverage.set(pairKey, { modelSignalCount: 0, uniqueSweepKeys: new Set(), perModel: {} });
    const coverage = pairSignalCoverage.get(pairKey);
    coverage.modelSignalCount += (result.tradeKeys || []).length;
    coverage.perModel[result.model] = (result.tradeKeys || []).length;
    for (const sweepTimestamp of result.tradeKeys || []) coverage.uniqueSweepKeys.add(sweepTimestamp);
  }
  const overlapAdjustedCoverage = Object.fromEntries([...pairSignalCoverage.entries()].map(([key, value]) => [
    key, {
      modelSignalCount: value.modelSignalCount,
      uniqueSweepKeysAcrossModels: value.uniqueSweepKeys.size,
      duplicateModelSignalCount: value.modelSignalCount - value.uniqueSweepKeys.size,
      perModelSignalCounts: value.perModel
    }
  ]));
  const modelOverlapAudit = {
    note: "Model counts are overlapping candidates, not independent trades. This coverage audit does not choose a winning model or remove signals from model-specific outcome results.",
    pairCoverage: overlapAdjustedCoverage,
    sharedSweepExamples: [...overlapGroups.entries()]
      .filter(([, set]) => set.size > 1)
      .slice(0, 100)
      .map(([key, set]) => ({ key, models: [...set].sort() }))
  };
  console.log("CRT_MODEL_OVERLAP_ADJUSTED_COVERAGE " + JSON.stringify(modelOverlapAudit));
  console.log("CRT_MODEL_OVERLAP_REPORT " + JSON.stringify(overlapStats));
  const report = {
    report: "CRT EURUSD historical trade-outcome backtest",
    dataset: "Dukascopy EURUSD historical bid candles (M1, M5, M15, H1); H4 and D1 aggregated from H1",
    period: new Date(FROM).toISOString() + " through " + new Date(TO - 1).toISOString() + " UTC",
    source: "https://www.dukascopy-node.app/instrument/eurusd",
    dataFeedCaveat: "External historical OTC raw-spread feed; not the user's broker feed.",
    assumptions: {
      entry: "Engine entry price, the midpoint of the retested FVG/OB zone.",
      outcomeStart: "HTF confirmation anchor is the HTF candle close, not its open. The lower timeframe must show a completed sweep/reclaim candle inside the HTF sweep candle; its close time is used for the session filter. The retest candle is checked for stop/target contact; if either is touched, the entry bar is classified ambiguous and conservatively stop-first. Otherwise outcome scanning starts on the next completed LTF candle.",
      sameCandleStopAndTarget: "Classified conservatively as ambiguous and counted as stop-first loss.",
      stop: "CRT engine structural stop: sweep extreme by default; optional MSS swing stop is not enabled.",
      targets: "TP1 equilibrium, TP2 opposite reference range extreme, TP3 external liquidity only when present in input (not supplied by this dataset scan). Research outcome accounting realizes 50% at +1R then follows the selected target with the runner; a target below +1R closes the full position first.",
      minimumRR: "Engine default minimum 2R to TP2.",
      sessions: "New York London Open 02:00-05:00 and NY AM 07:00-10:00 only; IANA America/New_York handles DST.",
      ltfConfirmation: "Exploratory pivotLeft=2, pivotRight=2, displacement body/range=0.60; confirmation windows: default 2h Scalping/6h Intraday, H4->M15 12h, D1->H4 24h, D1->H1 48h. These are research assumptions, not user-approved permanent strategy thresholds.",
      maxHolding: "Scalping 24 hours; Intraday 5 calendar days. Research horizons only, not CRT strategy rules.",
      duplicateControl: "At most one counted trade per model/timeframe pair/sweep timestamp; repeated rolling-window detections of the same sweep are deduplicated.",
      news: "Historical high-impact news data not available; news filter is not simulated.",
      costs: "Gross price outcomes only. No spread conversion, commission, swap, slippage, or execution latency adjustment.",
      candleAggregation: "H4 uses complete consecutive UTC-aligned H1 groups; D1 aggregates at least 20 available H1 candles per UTC date to tolerate forex maintenance gaps. Broker session alignment may differ."
    },
    limitations: [
      "This is a historical OHLC research simulation, not a live execution test or profitability guarantee.",
      "Unresolved trades at the research holding horizon are reported as open and excluded from resolved win-rate/expectancy.",
      "Each target scenario models 50% realized at +1R then the remaining half to its selected target; targets below +1R close the full position before the partial milestone.",
      "TP3 is not available unless external liquidity is explicitly provided; this dataset run does not infer it.",
      "No minimum stop-distance/tick-size filter is applied because the source-to-broker point-size and contract specifications are unknown; unusually large R multiples require separate broker tick-size and execution review.",
      "Each counted trade now carries the exact reference, sweep, and distribution candle OHLC geometry plus sweep depth, reclaim depth, and entry location within the reference range. Largest-risk examples are emitted per model/timeframe pair for manual structural review.",
      "Shared sweep examples list the exact model overlaps for the same mode/timeframe pair. They remain separate model outcomes and must not be summed as independent opportunities.",
      "Optional daily bias, weekly context, key-level confluence, range-quality, and historical news filters are not enabled."
    ],
    totals: results.reduce((acc, r) => {
      acc.referencesChecked += r.referencesChecked;
      acc.htfSequencesDetected += r.htfSequencesDetected;
      acc.ltfEvidenceReady += r.ltfEvidenceReady;
      acc.uniqueTrades += r.uniqueTrades;
      return acc;
    }, { referencesChecked: 0, htfSequencesDetected: 0, ltfEvidenceReady: 0, uniqueTrades: 0 }),
    results
  };
  console.log("CRT_BACKTEST_REPORT " + JSON.stringify(report));
} finally {
  await rm(temp, { recursive: true, force: true });
}