"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { IncrementalICTObservationEngine } = require("../ict-incremental-observation-engine");
const { deriveICTSequence } = require("../ict-market-data");

const config = {
  swingLookback: 2,
  liquidityTolerance: 0.25,
  displacementBodyRatio: 0.6,
  minimumDisplacementRange: 0.5,
  fvgInvalidationRule: "CLOSE_BEYOND_FAR_EDGE",
  setupInvalidationRule: "CLOSE_BEYOND_SWEEP_EXTREME",
  maximumSetupAgeBars: 12
};

function seededCandles(count) {
  let seed = 20261206;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  let close = 100;
  return Array.from({ length: count }, (_, i) => {
    const open = close;
    const move = (rand() - 0.49) * 2.4;
    close = open + move;
    const wick = 0.15 + rand() * 0.9;
    return {
      timestamp: 1735689600000 + i * 60000,
      open,
      close,
      high: Math.max(open, close) + wick * rand(),
      low: Math.min(open, close) - wick * rand()
    };
  });
}

test("incremental observations match full causal recomputation at every candle prefix", () => {
  const candles = seededCandles(420);
  const engine = new IncrementalICTObservationEngine(config);
  for (let end = 0; end < candles.length; end += 1) {
    const actual = engine.append(candles[end]);
    if (end < config.swingLookback * 2 + 4) continue;
    const expected = deriveICTSequence(candles.slice(0, end + 1), config);
    assert.deepEqual(actual.confirmedPivots, expected.confirmedPivots, "pivot mismatch at " + end);
    assert.deepEqual(actual.liquidityPools, expected.liquidityPools, "pool mismatch at " + end);
    assert.deepEqual(actual.liquidityLevels, expected.liquidityLevels, "liquidity-level mismatch at " + end);
    assert.deepEqual(actual.sequences, expected.sequences, "sequence mismatch at " + end);
    assert.deepEqual(actual.latestSequence, expected.latestSequence, "latest-sequence mismatch at " + end);
  }
});

test("incremental engine rejects invalid and out-of-order candles without advancing", () => {
  const engine = new IncrementalICTObservationEngine(config);
  const first = { timestamp: 1, open: 10, high: 11, low: 9, close: 10 };
  engine.append(first);
  const invalid = engine.append({ timestamp: 2, open: 10, high: 8, low: 9, close: 10 });
  assert.equal(invalid.error, "INVALID_CANDLE_SERIES");
  assert.equal(invalid.work.candlesProcessed, 1);
  const unordered = engine.append({ ...first, timestamp: 1 });
  assert.equal(unordered.error, "CANDLES_NOT_CHRONOLOGICAL");
  assert.equal(unordered.work.candlesProcessed, 1);
});

test("each input candle is processed once and pivot windows are checked once", () => {
  const candles = seededCandles(300);
  const engine = new IncrementalICTObservationEngine(config);
  for (const candle of candles) engine.append(candle);
  const result = engine.snapshot();
  assert.equal(result.work.candlesProcessed, candles.length);
  assert.equal(result.work.pivotWindowsChecked, candles.length - config.swingLookback * 2);
});

test("same-direction raids of multiple liquidity pools create separate candidates", () => {
  const engine = new IncrementalICTObservationEngine(config);
  engine.poolState = [
    { type:"LOW", price:98, members:2, timestamps:[1,2], confirmedAtIndex:-1 },
    { type:"LOW", price:97, members:2, timestamps:[1,2], confirmedAtIndex:-1 }
  ];
  engine.pivots = [
    { type:"HIGH", price:105, timestamp:1, index:0, confirmedAtIndex:-1 }
  ];
  engine.append({ timestamp:10, open:100, high:101, low:96, close:100 });
  assert.equal(engine.sequences.length, 2);
  assert.deepEqual(engine.sequences.map(s => s.sweep.level), [98,97]);
  assert.ok(engine.sequences.every(s => s.sweep.direction === "BUY"));
  assert.ok(engine.sequences.every(s => s.reason === "WAITING_FOR_MSS"));
});

test("opposing-side raids in one candle remain explicitly ambiguous", () => {
  const engine = new IncrementalICTObservationEngine(config);
  engine.poolState = [
    { type:"LOW", price:98, members:2, timestamps:[1,2], confirmedAtIndex:-1 },
    { type:"HIGH", price:103, members:2, timestamps:[1,2], confirmedAtIndex:-1 }
  ];
  engine.pivots = [
    { type:"HIGH", price:105, timestamp:1, index:0, confirmedAtIndex:-1 },
    { type:"LOW", price:95, timestamp:1, index:0, confirmedAtIndex:-1 }
  ];
  engine.append({ timestamp:10, open:100, high:104, low:97, close:100 });
  assert.equal(engine.sequences.length, 1);
  assert.equal(engine.sequences[0].reason, "AMBIGUOUS_MULTIPLE_SWEEPS");
});


test("a liquidity pool is consumed after its first confirmed sweep", () => {
  const engine = new IncrementalICTObservationEngine(config);
  engine.poolState = [
    { type:"LOW", price:98, members:2, timestamps:[1,2], confirmedAtIndex:-1, consumed:false }
  ];
  engine.pivots = [
    { type:"HIGH", price:105, timestamp:1, index:0, confirmedAtIndex:-1 }
  ];
  engine.append({ timestamp:10, open:100, high:101, low:97, close:99 });
  assert.equal(engine.sequences.length, 1);
  assert.equal(engine.poolState[0].consumed, true);
  engine.append({ timestamp:11, open:100, high:101, low:97, close:99 });
  assert.equal(engine.sequences.length, 1, "the same old pool must not create a second sweep");
});


test("sweep-extreme invalidation records the sequence stage without changing invalidation policy",()=>{
 const config={swingLookback:1,liquidityTolerance:0.1,displacementBodyRatio:0.6,
  minimumDisplacementRange:0.5,fvgInvalidationRule:"CLOSE_BEYOND_FAR_EDGE",
  setupInvalidationRule:"CLOSE_BEYOND_SWEEP_EXTREME",maximumSetupAgeBars:12};
 const engine=new IncrementalICTObservationEngine(config);
 const sequence={status:"WAITING_FOR_MSS",reason:"WAITING_FOR_MSS",
  sweep:{direction:"BUY",index:0},structuralPivot:{price:101},mss:null,displacement:null,fvg:null};
 engine.candles.push({timestamp:1,open:100,high:101,low:99,close:100});
 engine.sequences.push(sequence); engine.activeSequences.push(sequence);
 engine.append({timestamp:2,open:100,high:100.5,low:98,close:98.5});
 assert.equal(sequence.setupInvalidation.reason,"CLOSE_BEYOND_SWEEP_EXTREME");
 assert.equal(sequence.setupInvalidation.invalidationStage,"BEFORE_MSS");
});


test("sweep-extreme invalidation is terminal and blocks all later sequence events", () => {
  const engine = new IncrementalICTObservationEngine(config);
  const sequence = { status:"WAITING_FOR_MSS", reason:"WAITING_FOR_MSS",
    sweep:{direction:"BUY",index:0}, structuralPivot:{price:101},
    mss:null, displacement:null, fvg:null };
  engine.candles.push({timestamp:1,open:100,high:101,low:99,close:100});
  engine.sequences.push(sequence); engine.activeSequences.push(sequence);
  engine.append({timestamp:2,open:100,high:100.5,low:98,close:98.5});
  assert.equal(sequence.status,"INVALIDATED");
  assert.equal(sequence.setupLifecycle.invalidationStage,"BEFORE_MSS");
  assert.equal(sequence.mss,null);
  assert.equal(sequence.displacement,null);
  assert.equal(sequence.fvg,null);
  assert.equal(engine.activeSequences.includes(sequence),false);
  engine.append({timestamp:3,open:98.5,high:103,low:98,close:102.5});
  engine.append({timestamp:4,open:102.5,high:105,low:102,close:104.5});
  assert.equal(sequence.mss,null);
  assert.equal(sequence.displacement,null);
  assert.equal(sequence.fvg,null);
});
