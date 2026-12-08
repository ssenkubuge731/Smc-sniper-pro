/**
 * Incremental ICT observation engine.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 *
 * Processes each closed candle once. Pivots become visible only at their
 * confirmation bar; sweeps use only pools already available before that bar.
 */
"use strict";
const {
  validCandle, detectLiquiditySweep, detectMSS, detectDisplacement,
  detectFVG, detectIFVG, classifyFVGInteraction
} = require("./ict-engine");

class IncrementalICTObservationEngine {
  constructor(config = {}) {
    this.config = config;
    this.candles = [];
    this.pivots = [];
    this.poolState = [];
    this.pendingPoolPivots = [];
    this.sequences = [];
    this.activeSequences = [];
    this.eligibleSequences = [];
    this.eligibleSequenceSet = new Set();
    this.previousCandle = null;
    this.lastError = null;
    this.work = { candlesProcessed: 0, pivotWindowsChecked: 0, activeSetupsUpdated: 0 };
  }

  append(candle, options = {}) {
    if (!validCandle(candle) || !Number.isFinite(candle.timestamp)) {
      this.lastError = "INVALID_CANDLE_SERIES";
      return options.snapshot === false ? { error:this.lastError } : this.snapshot();
    }
    const index = this.candles.length;
    if (this.previousCandle && candle.timestamp <= this.previousCandle.timestamp) {
      this.lastError = "CANDLES_NOT_CHRONOLOGICAL";
      return options.snapshot === false ? { error:this.lastError } : this.snapshot();
    }
    this.candles.push(candle);
    this.work.candlesProcessed += 1;
    while (this.pendingPoolPivots.length && this.pendingPoolPivots[0].confirmedAtIndex < index) {
      this._addPivotToPools(this.pendingPoolPivots.shift());
    }

    // Only setups with a confirmed pre-sweep structural pivot can progress.
    // Ambiguous and structure-less sweeps remain in the audit history but are
    // not revisited on every later candle.
    const nextActive = [];
    for (const sequence of this.activeSequences) {
      this._advanceSequence(sequence, candle, index);
      this._syncEligibleSequence(sequence);
      // Keep FVG-invalidated but merely stale setups in the lifecycle list so
      // their ageBars audit stays equal to full-prefix recomputation. A setup
      // invalidated by its sweep extreme is terminal and can be retired.
      if (sequence.setupLifecycle?.status !== "INVALIDATED") {
        nextActive.push(sequence);
      }
    }
    this.activeSequences = nextActive;
    this.work.activeSetupsUpdated += nextActive.length;

    // A pivot at p is not knowable until p + lookback closes.
    const lookback = this.config.swingLookback;
    if (Number.isInteger(lookback) && lookback >= 1 && index >= 2 * lookback) {
      const pivotIndex = index - lookback;
      const candidate = this.candles[pivotIndex];
      let isHigh = true, isLow = true;
      for (let j = pivotIndex - lookback; j <= pivotIndex + lookback; j += 1) {
        if (j === pivotIndex) continue;
        if (candidate.high <= this.candles[j].high) isHigh = false;
        if (candidate.low >= this.candles[j].low) isLow = false;
      }
      this.work.pivotWindowsChecked += 1;
      if (isHigh) {
        const pivot={ type:"HIGH", price:candidate.high, timestamp:candidate.timestamp, index:pivotIndex, confirmedAtIndex:index };
        this.pivots.push(pivot); this.pendingPoolPivots.push(pivot);
      }
      if (isLow) {
        const pivot={ type:"LOW", price:candidate.low, timestamp:candidate.timestamp, index:pivotIndex, confirmedAtIndex:index };
        this.pivots.push(pivot); this.pendingPoolPivots.push(pivot);
      }
    }

    // Strictly earlier confirmations only: a pivot confirmed on this candle
    // cannot be swept by this same candle.
    const pools = this.poolState.filter(p => p.members >= 2 && !p.consumed && p.confirmedAtIndex < index);
    const hits = [];
    for (const pool of pools) {
      const direction = pool.type === "LOW" ? "BUY" : "SELL";
      if (detectLiquiditySweep(candle, pool.price, direction)) {
        hits.push({ direction, level:pool.price, type:pool.type === "HIGH"
          ? "BUY_SIDE_LIQUIDITY" : "SELL_SIDE_LIQUIDITY",
          timestamp:candle.timestamp, index, pool });
      }
    }
    // A confirmed pool is consumed by its first sweep; later pivots may form a new generation.
    for (const hit of hits) hit.pool.consumed = true;
    const directions = [...new Set(hits.map(hit => hit.direction))];
    // Several pools on the same side can be raided by one candle. Keep each
    // pool as its own candidate; ambiguity is reserved for opposing-side hits.
    const candidateSweeps = hits.length && directions.length === 1
      ? hits.map(({ pool, ...sweep }) => sweep) : [];
    for (const sweep of candidateSweeps) {
      const oppositeType = sweep.direction === "BUY" ? "HIGH" : "LOW";
      let structuralPivot = null;
      for (const pivot of this.pivots) {
        if (pivot.type === oppositeType && pivot.confirmedAtIndex < index &&
            (!structuralPivot || pivot.confirmedAtIndex > structuralPivot.confirmedAtIndex)) {
          structuralPivot = pivot;
        }
      }
      if (structuralPivot) {
        const sequence = { status:"WAITING_FOR_MSS", reason:"WAITING_FOR_MSS", sweep,
          structuralPivot, mss:null, displacement:null, fvg:null };
        this.sequences.push(sequence);
        this.activeSequences.push(sequence);
      } else {
        this.sequences.push({ status:"WAITING_FOR_MSS", reason:"NO_PRE_SWEEP_STRUCTURE", sweep,
          structuralPivot:null, mss:null, displacement:null, fvg:null });
      }
    }
    if (directions.length > 1) {
      this.sequences.push({ status:"AMBIGUOUS", reason:"AMBIGUOUS_MULTIPLE_SWEEPS",
        sweep:null, mss:null, displacement:null, fvg:null });
    }
    this.previousCandle = candle;
    this.lastError = null;
    return options.snapshot === false ? { error:null, work:{...this.work} } : this.snapshot();
  }

  _syncEligibleSequence(sequence) {
    const eligible = Boolean(sequence.sweep && sequence.mss && sequence.displacement && sequence.fvg &&
      ["FVG_FRESH", "PARTIALLY_MITIGATED"].includes(sequence.status));
    const tracked = this.eligibleSequenceSet.has(sequence);
    if (eligible && !tracked) {
      this.eligibleSequenceSet.add(sequence);
      this.eligibleSequences.push(sequence);
    } else if (!eligible && tracked) {
      this.eligibleSequenceSet.delete(sequence);
      const position = this.eligibleSequences.indexOf(sequence);
      if (position !== -1) this.eligibleSequences.splice(position, 1);
    }
  }

  _addPivotToPools(pivot) {
    const tolerance = this.config.liquidityTolerance;
    const match = this.poolState.find(p => p.type === pivot.type && !p.consumed &&
      Math.abs(p.price - pivot.price) <= tolerance);
    if (match) {
      match.members += 1;
      match.price = (match.price * (match.members - 1) + pivot.price) / match.members;
      match.timestamps.push(pivot.timestamp);
      match.confirmedAtIndex = Math.max(match.confirmedAtIndex, pivot.confirmedAtIndex);
    } else {
      this.poolState.push({ type:pivot.type, price:pivot.price, members:1,
        timestamps:[pivot.timestamp], confirmedAtIndex:pivot.confirmedAtIndex, consumed:false });
    }
  }

  _advanceSequence(s, candle, index) {
    if (s.status === "AMBIGUOUS") return;
    const sweepCandle = this.candles[s.sweep.index];
    if (index > s.sweep.index) {
      const breached = s.sweep.direction === "BUY"
        ? candle.close < sweepCandle.low : candle.close > sweepCandle.high;
      if (breached && !s.setupInvalidation) {
        const invalidationStage = !s.mss ? "BEFORE_MSS"
          : !s.displacement ? "AFTER_MSS_BEFORE_DISPLACEMENT"
            : !s.fvg ? "AFTER_DISPLACEMENT_BEFORE_FVG" : "AFTER_FVG";
        s.setupInvalidation = { status:"INVALIDATED", reason:"CLOSE_BEYOND_SWEEP_EXTREME",
          invalidationStage, invalidatedAtIndex:index, invalidatedAt:candle.timestamp };
        // Sweep-extreme invalidation is terminal at the first violating close.
        // Never allow later MSS, displacement, FVG, or mitigation events.
        s.status = "INVALIDATED";
        s.reason = s.setupInvalidation.reason;
        s.setupLifecycle = { ...s.setupInvalidation };
        return;
      }
      if (s.setupInvalidation) {
        s.status = "INVALIDATED";
        s.reason = s.setupInvalidation.reason;
        s.setupLifecycle = { ...s.setupInvalidation };
        return;
      }
    }
    if (s.fvgLifecycle?.status === "INVALIDATED") {
      if (s.setupInvalidation) {
        s.setupLifecycle = s.setupInvalidation;
        s.reason = s.setupInvalidation.reason;
      } else {
        const ageBars = index - s.fvg.index;
        const stale = ageBars > this.config.maximumSetupAgeBars;
        s.setupLifecycle = { status:stale ? "STALE" : "ACTIVE",
          ...(stale ? { reason:"MAXIMUM_SETUP_AGE_EXCEEDED" } : {}), ageBars };
      }
      return;
    }
    if (!s.structuralPivot) return;
    if (!s.mss && index > s.sweep.index && this.candles[index - 1] &&
        detectMSS(this.candles[index - 1], candle, s.structuralPivot.price, s.sweep.direction)) {
      s.mss = { direction:s.sweep.direction, level:s.structuralPivot.price,
        timestamp:candle.timestamp, index };
      s.status = "WAITING_FOR_DISPLACEMENT"; s.reason = "WAITING_FOR_DISPLACEMENT";
      return;
    }
    if (s.mss && !s.displacement && index > s.mss.index &&
        detectDisplacement(candle, s.sweep.direction, this.config.displacementBodyRatio,
          this.config.minimumDisplacementRange)) {
      s.displacement = { direction:s.sweep.direction, timestamp:candle.timestamp, index };
      s.status = "WAITING_FOR_FVG"; s.reason = "WAITING_FOR_DIRECTIONAL_FVG";
      return;
    }
    if (s.displacement && !s.fvg && index > s.displacement.index && index >= 2) {
      const gap = detectFVG(this.candles.slice(index - 2, index + 1));
      if (gap && gap.direction === s.sweep.direction) {
        s.fvg = { ...gap, timestamp:candle.timestamp, index };
        s.fvgLifecycle = { status:"FRESH", lastTouchedIndex:null, lastTouchedAt:null };
        s.setupLifecycle = s.setupInvalidation || { status:"ACTIVE", ageBars:0 };
        if (s.setupInvalidation) {
          s.status = "INVALIDATED"; s.reason = s.setupInvalidation.reason;
        } else {
          s.status = "FVG_FRESH"; s.reason = "FVG_FRESH_UNMITIGATED";
        }
      }
      return;
    }
    if (s.fvg && index > s.fvg.index) {
      const inversion = detectIFVG(s.fvg, candle);
      if (inversion) {
        s.status = "INVALIDATED"; s.reason = "FVG_CLOSE_BEYOND_FAR_EDGE";
        s.fvgLifecycle = { status:"INVALIDATED", reason:"FVG_CLOSE_BEYOND_FAR_EDGE",
          invalidatedAtIndex:index, invalidatedAt:candle.timestamp, inversion };
        const ageBars = index - s.fvg.index;
        const stale = ageBars > this.config.maximumSetupAgeBars;
        s.setupLifecycle = s.setupInvalidation || {
          status:stale ? "STALE" : "ACTIVE",
          ...(stale ? { reason:"MAXIMUM_SETUP_AGE_EXCEEDED" } : {}), ageBars
        };
        s.status = "INVALIDATED";
        s.reason = s.setupInvalidation ? s.setupInvalidation.reason : "FVG_CLOSE_BEYOND_FAR_EDGE";
        return;
      }
      const interaction = classifyFVGInteraction(s.fvg, candle);
      if (interaction === "FULLY_FILLED") {
        s.fvgLifecycle.status = "FULLY_MITIGATED";
        s.fvgLifecycle.lastTouchedIndex = index;
        s.fvgLifecycle.lastTouchedAt = candle.timestamp;
      } else if (interaction === "PARTIALLY_MITIGATED" && s.fvgLifecycle.status === "FRESH") {
        s.fvgLifecycle.status = "PARTIALLY_MITIGATED";
        s.fvgLifecycle.lastTouchedIndex = index;
        s.fvgLifecycle.lastTouchedAt = candle.timestamp;
      }
      if (s.setupInvalidation) {
        s.setupLifecycle = s.setupInvalidation;
        s.status = "INVALIDATED"; s.reason = s.setupInvalidation.reason;
        return;
      }
      const ageBars = index - s.fvg.index;
      const stale = ageBars > this.config.maximumSetupAgeBars;
      s.setupLifecycle = { status:stale ? "STALE" : "ACTIVE",
        ...(stale ? { reason:"MAXIMUM_SETUP_AGE_EXCEEDED" } : {}), ageBars };
      if (s.setupLifecycle.status === "STALE") {
        s.status = "STALE"; s.reason = "MAXIMUM_SETUP_AGE_EXCEEDED";
      } else if (s.fvgLifecycle.status === "FULLY_MITIGATED") {
        s.status = "FULLY_MITIGATED"; s.reason = "FVG_FULLY_MITIGATED";
      } else if (s.fvgLifecycle.status === "PARTIALLY_MITIGATED") {
        s.status = "PARTIALLY_MITIGATED"; s.reason = "FVG_PARTIALLY_MITIGATED";
      }
    }
  }

  snapshot(options = {}) {
    if (options.compact === true) {
      // The PDF model needs only the newest eligible complete sequence.
      // Maintain this index on lifecycle transitions so every checkpoint is O(1),
      // rather than rescanning the entire historical setup list.
      const last = this.sequences[this.sequences.length - 1] || null;
      const expose = (sequence, includeInternal = false) => {
        if (!sequence) return null;
        if (includeInternal) return { ...sequence };
        const { structuralPivot, setupInvalidation, ...publicSequence } = sequence;
        return { ...publicSequence };
      };
      return {
        // The model gate needs the structural pivot to preserve exact setup
        // provenance. Keep latestSequence's prior public shape unchanged.
        sequences: this.eligibleSequences.length ? [expose(this.eligibleSequences[this.eligibleSequences.length - 1], true)] : [],
        latestSequence: expose(last),
        work:{...this.work},
        error:this.lastError
      };
    }
    // Include pivots confirmed by the latest closed candle in the displayed
    // liquidity map, but do not let them participate in that candle's sweep.
    const displayPools = this.poolState.map(p => ({ ...p, timestamps:[...p.timestamps] }));
    for (const pivot of this.pendingPoolPivots) {
      const match = displayPools.find(p => p.type === pivot.type && !p.consumed &&
        Math.abs(p.price - pivot.price) <= this.config.liquidityTolerance);
      if (match) {
        match.members += 1;
        match.price = (match.price * (match.members - 1) + pivot.price) / match.members;
        match.timestamps.push(pivot.timestamp);
        match.confirmedAtIndex = Math.max(match.confirmedAtIndex, pivot.confirmedAtIndex);
      } else {
        displayPools.push({ type:pivot.type, price:pivot.price, members:1,
          timestamps:[pivot.timestamp], confirmedAtIndex:pivot.confirmedAtIndex, consumed:false });
      }
    }
    const pools = displayPools.filter(p => p.members >= 2).map(p => ({
      ...p, label:p.type === "HIGH" ? "BUY_SIDE_LIQUIDITY" : "SELL_SIDE_LIQUIDITY"
    }));
    const clustered = pools;
    const availablePivots = this.pivots.filter(p => p.confirmedAtIndex < this.candles.length);
    const singles = availablePivots.filter(p => !clustered.some(pool =>
      pool.type === p.type && Math.abs(pool.price - p.price) <= this.config.liquidityTolerance
    )).map(p => ({ type:p.type, price:p.price, members:1, timestamps:[p.timestamp],
      confirmedAtIndex:p.confirmedAtIndex,
      label:p.type === "HIGH" ? "PRIOR_SWING_HIGH" : "PRIOR_SWING_LOW" }));
    const sequences = this.sequences.map(s => {
      const { structuralPivot, setupInvalidation, ...publicSequence } = s;
      return { ...publicSequence };
    });
    return {
      confirmedPivots:this.pivots.map(p => ({...p})),
      liquidityPools:clustered,
      liquidityLevels:[...clustered, ...singles],
      sequences,
      latestSequence:sequences[sequences.length - 1] || null,
      work:{...this.work},
      error:this.lastError
    };
  }
}

module.exports = { IncrementalICTObservationEngine };
