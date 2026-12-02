/**
 * Synthetic tests for the ICT signal gate.
 * Run: node --test tests/ict-synthetic.test.js
 * CI: .github/workflows/ict-synthetic-tests.yml
 * Regression coverage includes integrated BUY and SELL risk validation.
 */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateICT, normalizeTimestamp, detectFVG, detectLiquiditySweep, detectMSS, detectDisplacement, detectIFVG, classifyFVGInteraction, classifyPremiumDiscount, calculateOTE, isWithinSession, calculateStructuralStop, selectLiquidityTarget, detectBPR, detectOrderBlock, detectBreakerBlock, detectSMTDivergence, detectICTEntryModels } = require("../ict-engine");
const { deriveSweepBPRObservations, deriveSMTMSSIFVGObservations, deriveSMTMSSBreakerObservations, deriveSweepMSSBreakerFVGObservations } = require("../ict-market-data");

const approvedConfig = {
  swingPointRule: "fixture-rule",
  displacementThreshold: 1.5,
  fvgInvalidationRule: "fixture-rule",
  oteRange: [0.62, 0.79],
  sessionTimezone: "UTC",
  killZoneWindows: [{ start: "00:00", end: "23:59" }],
  minimumRiskReward: 2
};
const confirmedSetup = {
  direction: "BUY",
  sweep: { confirmed: true, timestamp: 1000 },
  mss: { confirmed: true, timestamp: 2000 },
  displacement: { confirmed: true, timestamp: 3000 },
  fvg: { confirmed: true, timestamp: 4000, direction: "BUY" },
  entry: { confirmed: true, timestamp: 5000 },
  oteBand: { lower: 99, upper: 101 },
  entryPrice: 100,
  structuralSwingPrice: 94,
  structuralStopBuffer: 1,
  liquidityLevels: [{ price: 115, type: "BUY_SIDE_LIQUIDITY" }]
};
const base = {
  mode: "intraday",
  timeframe: "M15",
  instrument: "TEST",
  config: approvedConfig,
  setup: confirmedSetup
};

test("missing owner-approved configuration safely returns WAIT", () => {
  const result = evaluateICT({ ...base, config: {} });
  assert.equal(result.signal, "WAIT");
  assert.equal(result.reason, "ICT_RULES_NOT_APPROVED");
});

test("valid fully confirmed fixture returns BUY with transparent RR", () => {
  const result = evaluateICT(base);
  assert.equal(result.signal, "BUY");
  assert.equal(result.riskReward, 15 / 7);
  assert.equal(result.strategy, "ICT");
});

test("missing confirmation returns WAIT", () => {
  const setup = { ...confirmedSetup, mss: { confirmed: false, timestamp: 2000 } };
  const result = evaluateICT({ ...base, setup });
  assert.equal(result.signal, "WAIT");
  assert.ok(result.missingConfirmations.includes("mss"));
});

test("out-of-order or same-time ICT events return WAIT", () => {
  const outOfOrder = { ...confirmedSetup, displacement: { confirmed: true, timestamp: 1500 } };
  const sameTime = { ...confirmedSetup, mss: { confirmed: true, timestamp: 1000 } };
  assert.equal(evaluateICT({ ...base, setup: outOfOrder }).reason, "ICT_SEQUENCE_OUT_OF_ORDER");
  assert.equal(evaluateICT({ ...base, setup: sameTime }).reason, "ICT_SEQUENCE_OUT_OF_ORDER");
});

test("invalidated and stale setups return WAIT", () => {
  assert.equal(evaluateICT({ ...base, setup: { ...confirmedSetup, invalidated: true } }).reason, "SETUP_INVALIDATED");
  assert.equal(evaluateICT({ ...base, setup: { ...confirmedSetup, stale: true } }).reason, "SETUP_STALE");
});

test("scalping and intraday timeframe boundaries are enforced", () => {
  assert.equal(evaluateICT({ ...base, mode: "scalping", timeframe: "M15" }).reason, "TIMEFRAME_NOT_ALLOWED");
  assert.equal(evaluateICT({ ...base, mode: "swing", timeframe: "H4" }).reason, "UNSUPPORTED_MODE");
});

test("bad RR geometry and insufficient RR return WAIT", () => {
  assert.equal(evaluateICT({ ...base, setup: { ...confirmedSetup, structuralSwingPrice: 101 } }).reason, "INVALID_RISK_GEOMETRY");
  assert.equal(evaluateICT({ ...base, setup: { ...confirmedSetup, liquidityLevels: [{ price: 104 }] } }).reason, "RISK_REWARD_BELOW_MINIMUM");
});

test("timestamp normalization accepts seconds, milliseconds, Date and ISO", () => {
  assert.equal(normalizeTimestamp(1), 1000);
  assert.equal(normalizeTimestamp(1000), 1000000);
  assert.equal(normalizeTimestamp(new Date(2000)), 2000);
  assert.equal(normalizeTimestamp("1970-01-01T00:00:03.000Z"), 3000);
  assert.equal(normalizeTimestamp("not-a-date"), null);
});

test("bullish and bearish three-candle FVGs are detected", () => {
  const bullish = detectFVG([
    { open: 9, high: 10, low: 8, close: 9 },
    { open: 10, high: 13, low: 9, close: 12 },
    { open: 12, high: 14, low: 11, close: 13 }
  ]);
  assert.deepEqual(bullish, { direction: "BUY", lower: 10, upper: 11 });
  const bearish = detectFVG([
    { open: 13, high: 14, low: 12, close: 13 },
    { open: 12, high: 13, low: 9, close: 10 },
    { open: 10, high: 11, low: 8, close: 9 }
  ]);
  assert.deepEqual(bearish, { direction: "SELL", lower: 11, upper: 12 });
});

test("liquidity sweep requires wick through and close reclaim", () => {
  assert.equal(detectLiquiditySweep({ open: 101, high: 103, low: 98, close: 101 }, 100, "BUY"), true);
  assert.equal(detectLiquiditySweep({ open: 101, high: 103, low: 98, close: 99 }, 100, "BUY"), false);
  assert.equal(detectLiquiditySweep({ open: 99, high: 102, low: 97, close: 99 }, 100, "SELL"), true);
});

test("MSS requires a close crossing the explicit swing level", () => {
  assert.equal(detectMSS({ open: 9, high: 10, low: 8, close: 9 }, { open: 9, high: 12, low: 9, close: 11 }, 10, "BUY"), true);
  assert.equal(detectMSS({ open: 9, high: 12, low: 9, close: 9.5 }, { open: 9, high: 11, low: 9, close: 9.8 }, 10, "BUY"), false);
});

test("displacement primitive enforces body ratio and direction", () => {
  assert.equal(detectDisplacement({ open: 10, high: 16, low: 9, close: 15 }, "BUY", 0.6, 5), true);
  assert.equal(detectDisplacement({ open: 10, high: 16, low: 9, close: 11 }, "BUY", 0.6, 5), false);
});

test("malformed candle inputs fail closed", () => {
  assert.equal(detectFVG([{ open: 1, high: 0, low: 2, close: 1 }, {}, {}]), null);
  assert.equal(detectFVG([
    { open: 9, high: 10, low: 8, close: 9 },
    { open: 10, high: 9, low: 8, close: 8.5 },
    { open: 12, high: 14, low: 11, close: 13 }
  ]), null, "the middle candle must also be a valid OHLC candle");
  assert.equal(detectFVG([
    { timestamp: 3, open: 9, high: 10, low: 8, close: 9 },
    { timestamp: 2, open: 10, high: 13, low: 9, close: 12 },
    { timestamp: 4, open: 12, high: 14, low: 11, close: 13 }
  ]), null, "supplied FVG timestamps must be strictly chronological");
  assert.equal(detectLiquiditySweep({}, 1, "BUY"), false);
});

test("IFVG requires a close beyond the original gap boundary", () => {
  const bullishGap = { direction: "BUY", lower: 10, upper: 11 };
  assert.deepEqual(detectIFVG(bullishGap, { open: 10, high: 10.5, low: 9, close: 9.5 }),
    { direction: "SELL", lower: 10, upper: 11, inverted: true });
  assert.equal(detectIFVG(bullishGap, { open: 10, high: 11, low: 9, close: 10.2 }), null);
});

test("FVG interaction distinguishes untouched, partial and full fill", () => {
  const gap = { direction: "BUY", lower: 10, upper: 11 };
  assert.equal(classifyFVGInteraction(gap, { open: 12, high: 13, low: 12, close: 12 }), "UNTOUCHED");
  assert.equal(classifyFVGInteraction(gap, { open: 12, high: 12, low: 10.5, close: 11 }), "PARTIALLY_MITIGATED");
  assert.equal(classifyFVGInteraction(gap, { open: 11, high: 11.5, low: 9.8, close: 10 }), "FULLY_FILLED");
});

test("premium discount classification uses explicit range equilibrium", () => {
  assert.deepEqual(classifyPremiumDiscount(90, 80, 120), { equilibrium: 100, zone: "DISCOUNT" });
  assert.equal(classifyPremiumDiscount(110, 80, 120).zone, "PREMIUM");
  assert.equal(classifyPremiumDiscount(100, 80, 120).zone, "EQUILIBRIUM");
  assert.equal(classifyPremiumDiscount(100, 120, 80), null);
});

test("OTE band is calculated in the correct direction from explicit swing anchors", () => {
  assert.deepEqual(calculateOTE("BUY", 100, 200), { direction: "BUY", lower: 121, upper: 138 });
  assert.deepEqual(calculateOTE("SELL", 100, 200), { direction: "SELL", lower: 162, upper: 179 });
  assert.equal(calculateOTE("BUY", 200, 100), null);
  assert.equal(calculateOTE("HOLD", 100, 200), null);
});

test("OTE rejects invalid ratios and missing anchors", () => {
  assert.equal(calculateOTE("BUY", 1, 2, [0.8, 0.7]), null);
  assert.equal(calculateOTE("BUY", NaN, 2), null);
});

test("session windows follow IANA timezone DST changes", () => {
  const london = [{ start: "08:00", end: "10:00" }];
  assert.equal(isWithinSession("2026-01-15T08:30:00Z", "Europe/London", london), true);
  assert.equal(isWithinSession("2026-01-15T07:30:00Z", "Europe/London", london), false);
  assert.equal(isWithinSession("2026-07-15T07:30:00Z", "Europe/London", london), true);
});

test("session helper supports overnight windows and rejects invalid inputs", () => {
  const overnight = [{ start: "22:00", end: "02:00" }];
  assert.equal(isWithinSession("2026-01-15T23:30:00Z", "UTC", overnight), true);
  assert.equal(isWithinSession("2026-01-15T03:00:00Z", "UTC", overnight), false);
  assert.equal(isWithinSession("2026-01-15T23:30:00Z", "Bad/Timezone", overnight), false);
  assert.equal(isWithinSession("invalid", "UTC", overnight), false);
});

test("signal gate blocks entries outside the OTE band", () => {
  const setup = { ...confirmedSetup, oteBand: { lower: 101, upper: 105 } };
  assert.equal(evaluateICT({ ...base, setup }).reason, "ENTRY_OUTSIDE_OTE");
});

test("signal gate blocks entries outside configured kill-zone windows", () => {
  const config = { ...approvedConfig, killZoneWindows: [{ start: "08:00", end: "10:00" }] };
  assert.equal(evaluateICT({ ...base, config }).reason, "OUTSIDE_APPROVED_KILL_ZONE");
});

test("signal gate blocks FVG direction that conflicts with setup", () => {
  const setup = { ...confirmedSetup, fvg: { ...confirmedSetup.fvg, direction: "SELL" } };
  assert.equal(evaluateICT({ ...base, setup }).reason, "FVG_DIRECTION_MISMATCH");
});

test("signal gate rejects malformed ICT configuration", () => {
  const config = { ...approvedConfig, minimumRiskReward: 0 };
  assert.equal(evaluateICT({ ...base, config }).reason, "INVALID_ICT_CONFIGURATION");
});

test("structural stop is placed beyond the selected invalidation swing", () => {
  assert.equal(calculateStructuralStop("BUY", 100, 2), 98);
  assert.equal(calculateStructuralStop("SELL", 100, 2), 102);
  assert.equal(calculateStructuralStop("BUY", 100, 0), 100);
});

test("structural stop rejects invalid anchors, buffers and directions", () => {
  assert.equal(calculateStructuralStop("BUY", NaN, 1), null);
  assert.equal(calculateStructuralStop("SELL", 100, -1), null);
  assert.equal(calculateStructuralStop("WAIT", 100, 1), null);
});

test("BUY selects nearest unswept liquidity above entry", () => {
  const levels = [
    { price: 110, type: "BSL" },
    { price: 105, type: "EQUAL_HIGHS" },
    { price: 103, type: "OLD_HIGH", swept: true },
    { price: 99, type: "BELOW_ENTRY" }
  ];
  assert.deepEqual(selectLiquidityTarget("BUY", 100, levels),
    { price: 105, type: "EQUAL_HIGHS", direction: "BUY" });
});

test("SELL selects nearest unswept liquidity below entry", () => {
  const levels = [
    { price: 90, type: "SSL" },
    { price: 95, type: "EQUAL_LOWS" },
    { price: 101, type: "ABOVE_ENTRY" },
    { price: 96, type: "SWEPT", swept: true }
  ];
  assert.deepEqual(selectLiquidityTarget("SELL", 100, levels),
    { price: 95, type: "EQUAL_LOWS", direction: "SELL" });
});

test("liquidity target returns null when no eligible level exists", () => {
  assert.equal(selectLiquidityTarget("BUY", 100, [{ price: 101, swept: true }]), null);
  assert.equal(selectLiquidityTarget("SELL", 100, [{ price: 101 }]), null);
});

test("liquidity target rejects malformed inputs", () => {
  assert.equal(selectLiquidityTarget("BUY", NaN, []), null);
  assert.equal(selectLiquidityTarget("HOLD", 100, [{ price: 90 }]), null);
  assert.equal(selectLiquidityTarget("BUY", 100, null), null);
});

test("signal gate derives BUY stop and target from structure and liquidity", () => {
  const result = evaluateICT(base);
  assert.equal(result.signal, "BUY");
  assert.equal(result.stopPrice, 93);
  assert.equal(result.targetPrice, 115);
  assert.equal(result.targetType, "BUY_SIDE_LIQUIDITY");
});

test("signal gate derives SELL stop and target independently", () => {
  const setup = {
    ...confirmedSetup,
    direction: "SELL",
    fvg: { ...confirmedSetup.fvg, direction: "SELL" },
    structuralSwingPrice: 106,
    structuralStopBuffer: 1,
    liquidityLevels: [{ price: 85, type: "SELL_SIDE_LIQUIDITY" }]
  };
  const result = evaluateICT({ ...base, setup });
  assert.equal(result.signal, "SELL");
  assert.equal(result.stopPrice, 107);
  assert.equal(result.targetPrice, 85);
  assert.equal(result.targetType, "SELL_SIDE_LIQUIDITY");
});

test("signal gate waits when structural stop or directional liquidity is missing", () => {
  assert.equal(evaluateICT({ ...base, setup: { ...confirmedSetup, structuralSwingPrice: undefined } }).reason,
    "STRUCTURAL_RISK_INPUTS_MISSING");
  assert.equal(evaluateICT({ ...base, setup: { ...confirmedSetup, liquidityLevels: [] } }).reason,
    "STRUCTURAL_RISK_LEVELS_UNAVAILABLE");
  assert.equal(evaluateICT({ ...base, setup: { ...confirmedSetup, liquidityLevels: [{ price: 99 }] } }).reason,
    "STRUCTURAL_RISK_LEVELS_UNAVAILABLE");
});

test("signal gate rejects structural stops on the wrong side of entry", () => {
  const buyWrongSide = { ...confirmedSetup, structuralSwingPrice: 102 };
  assert.equal(evaluateICT({ ...base, setup: buyWrongSide }).reason, "INVALID_RISK_GEOMETRY");
  const sellWrongSide = {
    ...confirmedSetup, direction: "SELL",
    fvg: { ...confirmedSetup.fvg, direction: "SELL" },
    structuralSwingPrice: 98,
    liquidityLevels: [{ price: 85 }]
  };
  assert.equal(evaluateICT({ ...base, setup: sellWrongSide }).reason, "INVALID_RISK_GEOMETRY");
});


test("BPR is detected only from the overlapping interval of bullish and bearish FVGs", () => {
  assert.deepEqual(detectBPR(
    { direction: "BUY", lower: 10, upper: 12 },
    { direction: "SELL", lower: 11, upper: 13 }
  ), { lower: 11, upper: 12, midpoint: 11.5, type: "BPR" });
  assert.equal(detectBPR(
    { direction: "BUY", lower: 10, upper: 11 },
    { direction: "SELL", lower: 11, upper: 12 }
  ), null);
});
test("BPR fails closed on reversed bounds, wrong polarity, and edge-only contact", () => {
  assert.equal(detectBPR(
    { direction: "BUY", lower: 12, upper: 10 },
    { direction: "SELL", lower: 11, upper: 13 }
  ), null);
  assert.equal(detectBPR(
    { direction: "SELL", lower: 10, upper: 12 },
    { direction: "SELL", lower: 11, upper: 13 }
  ), null);
  assert.equal(detectBPR(
    { direction: "BUY", lower: 10, upper: 11 },
    { direction: "SELL", lower: 11, upper: 12 }
  ), null);
  assert.equal(detectBPR(
    { direction: "BUY", lower: 10, upper: 12 },
    { direction: "SELL", lower: 11, upper: 13 }
  ).midpoint, 11.5);
});


test("raw candle sweep plus BPR detector finds two later overlapping opposite FVGs and stays WAIT", () => {
  const candles = [
    { timestamp: 1000, open: 11, high: 12, low: 8, close: 10 },
    { timestamp: 2000, open: 9, high: 10, low: 8, close: 9 },
    { timestamp: 3000, open: 10, high: 13, low: 9, close: 11 },
    { timestamp: 4000, open: 12, high: 14, low: 12, close: 13 },
    { timestamp: 5000, open: 14, high: 15, low: 13, close: 14 },
    { timestamp: 6000, open: 13, high: 14, low: 10, close: 11 },
    { timestamp: 7000, open: 10, high: 11, low: 9, close: 10 }
  ];
  const models = deriveSweepBPRObservations(candles, [
    { direction: "BUY", level: 9, timestamp: 1000, index: 0 }
  ]);
  assert.equal(models.length, 1);
  assert.equal(models[0].model, "SWEEP_BPR");
  assert.equal(models[0].signal, "WAIT");
  assert.equal(models[0].direction, null);
  assert.equal(models[0].status, "BPR_OBSERVED_RULES_PENDING");
  assert.deepEqual(models[0].bpr, {
    lower: 11, upper: 12, midpoint: 11.5, type: "BPR",
    confirmed: true, timestamp: 7000, formationIndex: 6,
    lifecycle: "OBSERVED_NO_APPROVED_INVALIDATION_RULE"
  });
  assert.deepEqual(models[0].retests, []);
  assert.equal(models[0].midpointCrossed, false);
});

test("BPR tracks a later retest and midpoint crossing as context, never as a trade signal", () => {
  const candles = [
    { timestamp: 1000, open: 11, high: 12, low: 8, close: 10 },
    { timestamp: 2000, open: 9, high: 10, low: 8, close: 9 },
    { timestamp: 3000, open: 10, high: 13, low: 9, close: 11 },
    { timestamp: 4000, open: 12, high: 14, low: 12, close: 13 },
    { timestamp: 5000, open: 14, high: 15, low: 13, close: 14 },
    { timestamp: 6000, open: 13, high: 14, low: 10, close: 11 },
    { timestamp: 7000, open: 10, high: 11, low: 9, close: 10 },
    { timestamp: 8000, open: 10, high: 12, low: 10, close: 11.8 }
  ];
  const models = deriveSweepBPRObservations(candles, [
    { direction: "BUY", level: 9, timestamp: 1000, index: 0 }
  ]);
  assert.equal(models.length, 1);
  assert.equal(models[0].status, "BPR_RETEST_OBSERVED_RULES_PENDING");
  assert.equal(models[0].direction, null);
  assert.equal(models[0].signal, "WAIT");
  assert.equal(models[0].retests.length, 1);
  assert.equal(models[0].retests[0].timestamp, 8000);
  assert.equal(models[0].midpointCrossed, true);
  assert.equal(models[0].midpointCrossings[0].from, "BELOW");
});

test("raw candle sweep plus BPR detector rejects edge-only overlap and gaps formed before sweep", () => {
  const candles = [
    { timestamp: 1000, open: 11, high: 12, low: 8, close: 10 },
    { timestamp: 2000, open: 9, high: 10, low: 8, close: 9 },
    { timestamp: 3000, open: 10, high: 13, low: 9, close: 11 },
    { timestamp: 4000, open: 12, high: 14, low: 12, close: 13 },
    { timestamp: 5000, open: 14, high: 15, low: 13, close: 14 },
    { timestamp: 6000, open: 13, high: 14, low: 10, close: 11 },
    { timestamp: 7000, open: 10, high: 12, low: 9, close: 10 }
  ];
  assert.equal(deriveSweepBPRObservations(candles, [
    { direction: "BUY", timestamp: 1000, index: 0 }
  ]).length, 0);
  assert.equal(deriveSweepBPRObservations(candles, [
    { direction: "BUY", timestamp: 6500, index: 5 }
  ]).length, 0);
  assert.equal(deriveSweepBPRObservations(candles, [
    { direction: "BUY", timestamp: 1000, index: 0, ambiguous: true }
  ]).length, 0);
});


function smtIfvgFixture(finalClose = 9.5, finalLow = 9, finalHigh = 10.5) {
  const primary = [
    { timestamp: 1000, open: 9.5, high: 10, low: 9, close: 9.5 },
    { timestamp: 2000, open: 9, high: 10, low: 8, close: 9 },
    { timestamp: 3000, open: 9.2, high: 10, low: 9, close: 9.5 },
    { timestamp: 4000, open: 10, high: 12, low: 9, close: 11 },
    { timestamp: 5000, open: 11, high: 11.5, low: 7, close: 7.5 },
    { timestamp: 6000, open: 8, high: 10, low: 8, close: 9 },
    { timestamp: 7000, open: 9, high: 12, low: 9, close: 11 },
    { timestamp: 8000, open: 12, high: 13, low: 11, close: 12 },
    { timestamp: 9000, open: 10, high: finalHigh, low: finalLow, close: finalClose }
  ];
  const comparison = primary.map((c, i) => ({
    timestamp: c.timestamp, open: 9, high: i === 2 ? 10 : i === 3 ? 9.8 : 10,
    low: 8, close: 9
  }));
  return { primary, comparison };
}

test("raw paired candles without two confirmed corresponding swings do not invent SMT before MSS and IFVG", () => {
  const { primary, comparison } = smtIfvgFixture();
  const results = deriveSMTMSSIFVGObservations(primary, comparison, 1,
    { primaryInstrument: "ES", comparisonInstrument: "NQ" });
  assert.ok(Array.isArray(results));
  assert.equal(results.some((item) => item.status === "IFVG_OBSERVED_RULES_PENDING"), false);
  assert.equal(results.some((item) => item.smt?.status === "SMT_DIVERGENCE_OBSERVED"), false);
});

test("SMT plus MSS plus IFVG rejects mismatched paired timestamps and wick-only inversion", () => {
  const { primary, comparison } = smtIfvgFixture(10.5, 9, 11.5);
  const mismatch = comparison.map((c, i) => i === 4 ? { ...c, timestamp: 4500 } : c);
  assert.deepEqual(deriveSMTMSSIFVGObservations(primary, mismatch, 1, { primaryInstrument: "ES", comparisonInstrument: "NQ" }), []);
  const wickOnly = deriveSMTMSSIFVGObservations(primary, comparison, 1, { primaryInstrument: "ES", comparisonInstrument: "NQ" });
  assert.ok(wickOnly.every((item) => item.status !== "IFVG_OBSERVED_RULES_PENDING"));
});

test("SMT model requires two distinct explicitly named instruments", () => {
  const { primary, comparison } = smtIfvgFixture();
  assert.deepEqual(deriveSMTMSSIFVGObservations(primary, comparison, 1), []);
  assert.deepEqual(deriveSMTMSSIFVGObservations(primary, comparison, 1, { primaryInstrument: "ES", comparisonInstrument: "ES" }), []);
});

test("SMT plus MSS plus IFVG fails closed for missing comparison instrument and invalid lookback", () => {
  const { primary, comparison } = smtIfvgFixture();
  assert.deepEqual(deriveSMTMSSIFVGObservations(primary, comparison.slice(1), 1, { primaryInstrument: "ES", comparisonInstrument: "NQ" }), []);
  assert.deepEqual(deriveSMTMSSIFVGObservations(primary, comparison, 0, { primaryInstrument: "ES", comparisonInstrument: "NQ" }), []);
});

test("SMT MSS breaker observer requires explicit paired instruments and OB bounds", () => {
  const { primary, comparison } = smtIfvgFixture();
  const pair = { primaryInstrument: "ES", comparisonInstrument: "NQ" };
  assert.deepEqual(deriveSMTMSSBreakerObservations(primary, comparison, 1, pair), []);
  assert.deepEqual(deriveSMTMSSBreakerObservations(primary, comparison, 1, pair, "UNSPECIFIED"), []);
  const mismatch = comparison.map((c, i) => i === 2 ? { ...c, timestamp: 2500 } : c);
  assert.deepEqual(deriveSMTMSSBreakerObservations(primary, mismatch, 1, pair, "BODY"), []);
});

test("SMT MSS breaker observer reports WAIT when structure has no confirmed follow-through", () => {
  const { primary, comparison } = smtIfvgFixture();
  const pair = { primaryInstrument: "ES", comparisonInstrument: "NQ" };
  const results = deriveSMTMSSBreakerObservations(primary, comparison, 1, pair, "BODY");
  assert.ok(Array.isArray(results));
  assert.ok(results.every((item) => item.signal === "WAIT"));
});

test("sweep MSS breaker FVG model fails closed when owner bounds or displacement thresholds are missing", () => {
  const { primary } = smtIfvgFixture();
  assert.deepEqual(deriveSweepMSSBreakerFVGObservations(primary, {}), []);
  assert.deepEqual(deriveSweepMSSBreakerFVGObservations(primary, {
    orderBlockBoundsMode: "UNSPECIFIED",
    displacementBodyRatio: 0.6,
    minimumDisplacementRange: 0
  }), []);
});

test("sweep MSS breaker FVG observations never emit an executable signal", () => {
  const { primary } = smtIfvgFixture();
  const results = deriveSweepMSSBreakerFVGObservations(primary, {
    swingLookback: 1,
    liquidityTolerance: 0,
    displacementBodyRatio: 0.6,
    minimumDisplacementRange: 0,
    orderBlockBoundsMode: "BODY",
    fvgInvalidationRule: "CLOSE_BEYOND_FAR_EDGE",
    maxSetupAgeBars: 100
  });
  assert.ok(Array.isArray(results));
  assert.ok(results.every((item) => item.model === "SWEEP_MSS_BREAKER_FVG" && item.signal === "WAIT"));
});

test("Model 5 observes a complete bullish sweep-MSS-FVG-breaker sequence in chronological order", () => {
  const candles = [
    { timestamp: 1000, open: 10, high: 11, low: 9.5, close: 10.5 },
    { timestamp: 2000, open: 10, high: 10.5, low: 9, close: 9.5 },
    { timestamp: 3000, open: 11, high: 12, low: 10, close: 11.5 },
    { timestamp: 4000, open: 10, high: 11, low: 9.1, close: 9.8 },
    { timestamp: 5000, open: 10, high: 11, low: 9.5, close: 10.5 },
    // The final bullish candle before displacement is the opposing bearish
    // order-block candidate for a later bullish breaker.
    { timestamp: 6000, open: 10.5, high: 10.8, low: 8.5, close: 9.5 },
    { timestamp: 7000, open: 11, high: 13.5, low: 10.8, close: 13 },
    { timestamp: 8000, open: 13, high: 14, low: 12.2, close: 13.5 },
    // Close above the bearish OB's far edge confirms its failure.
    { timestamp: 9000, open: 10.9, high: 11.5, low: 10.7, close: 11 },
    // A later return into the former OB is observed as the breaker retest.
    { timestamp: 10000, open: 11, high: 11.2, low: 10, close: 10.9 }
  ];
  const results = deriveSweepMSSBreakerFVGObservations(candles, {
    swingLookback: 1,
    liquidityTolerance: 0.2,
    displacementBodyRatio: 0.6,
    minimumDisplacementRange: 0,
    orderBlockBoundsMode: "BODY",
    fvgInvalidationRule: "CLOSE_BEYOND_FAR_EDGE",
    setupInvalidationRule: "CLOSE_BEYOND_SWEEP_EXTREME",
    maximumSetupAgeBars: 100
  });
  const result = results.find((item) => item.model === "SWEEP_MSS_BREAKER_FVG" &&
    item.status === "BREAKER_RETEST_AND_FVG_OBSERVED_RULES_PENDING");
  assert.ok(result, JSON.stringify(results));
  assert.equal(result.direction, "BUY");
  assert.equal(result.signal, "WAIT");
  assert.equal(result.sweep.index, 5);
  assert.equal(result.mss.index, 6);
  assert.equal(result.displacement.index, 6);
  assert.equal(result.fvg.index, 7);
  assert.equal(result.orderBlock.index, 4);
  assert.equal(result.breaker.breakIndex, 8);
  assert.equal(result.breaker.retestIndex, 9);
  assert.ok(result.sweep.index < result.mss.index);
  assert.ok(result.displacement.index < result.fvg.index);
  assert.ok(result.fvg.index < result.breaker.breakIndex);
  assert.ok(result.breaker.breakIndex < result.breaker.retestIndex);
});

test("order block candidate uses explicitly selected body or full-candle bounds", () => {
  const data = [
    { timestamp: 1, open: 12, high: 13, low: 9, close: 10 },
    { timestamp: 2, open: 10, high: 15, low: 9, close: 14 }
  ];
  assert.deepEqual(detectOrderBlock(data, 1, "BUY", "BODY"),
    { direction: "BUY", index: 0, timestamp: 1, lower: 10, upper: 12, boundsMode: "BODY", status: "ORDER_BLOCK_CANDIDATE" });
  assert.equal(detectOrderBlock(data, 1, "BUY", undefined), null);
  assert.equal(detectOrderBlock(data, 1, "BUY", "FULL_CANDLE").lower, 9);
});

test("breaker candidate requires a close through the original OB and a later retest", () => {
  const ob = { direction: "BUY", lower: 10, upper: 11 };
  const breakCandle = { open: 10.2, high: 10.4, low: 9.5, close: 9.8 };
  const retest = { open: 9.9, high: 10.5, low: 9.7, close: 10.1 };
  assert.equal(detectBreakerBlock(ob, { ...breakCandle, close: 10.1 }, retest), null);
  assert.equal(detectBreakerBlock(ob, breakCandle, { open: 9, high: 9.5, low: 8, close: 9.2 }), null);
  assert.equal(detectBreakerBlock(ob, breakCandle, retest).status, "BREAKER_CANDIDATE_WAIT_FOR_OWNER_RETEST_RULE");
});

test("breaker chronology requires OB before failure before retest when timestamps are supplied", () => {
  const ob = { direction: "BUY", lower: 10, upper: 11, timestamp: 1000 };
  const failed = { timestamp: 2000, open: 10.2, high: 10.4, low: 9.5, close: 9.8 };
  const retest = { timestamp: 3000, open: 9.9, high: 10.5, low: 9.7, close: 10.1 };
  assert.ok(detectBreakerBlock(ob, failed, retest));
  assert.equal(detectBreakerBlock(ob, { ...failed, timestamp: 3000 }, retest), null);
  assert.equal(detectBreakerBlock(ob, failed, { ...retest, timestamp: 1500 }), null);
  assert.equal(detectBreakerBlock(ob, { ...failed, timestamp: "bad" }, retest), null);
  assert.equal(detectBreakerBlock(ob, { ...failed, timestamp: undefined }, retest), null);
});

test("SMT divergence is observational and requires explicit paired candles and relationship", () => {
  const pA = { open: 9, high: 10, low: 8, close: 9 };
  const cA = { open: 9, high: 12, low: 8.5, close: 11 };
  const pB = { open: 9, high: 10, low: 8, close: 9 };
  const cB = { open: 9, high: 9.8, low: 8.5, close: 9.2 };
  assert.equal(detectSMTDivergence(pA, cA, pB, cB, "SELL", "POSITIVE").status, "SMT_DIVERGENCE_OBSERVED");
  assert.equal(detectSMTDivergence(pA, cA, pB, cB, "SELL", "UNKNOWN"), null);
});
test("SMT rejects mismatched, reversed, partial and invalid timestamps for paired candles", () => {
  const pA = { timestamp: 1000, open: 9, high: 10, low: 8, close: 9 };
  const cA = { timestamp: 2000, open: 9, high: 12, low: 8.5, close: 11 };
  const pB = { timestamp: 1000, open: 9, high: 10, low: 8, close: 9 };
  const cB = { timestamp: 2000, open: 9, high: 9.8, low: 8.5, close: 9.2 };
  assert.ok(detectSMTDivergence(pA, cA, pB, cB, "SELL", "POSITIVE"));
  assert.equal(detectSMTDivergence(pA, cA, { ...pB, timestamp: 1100 }, cB, "SELL", "POSITIVE"), null);
  assert.equal(detectSMTDivergence(pA, { ...cA, timestamp: 900 }, pB, cB, "SELL", "POSITIVE"), null);
  assert.equal(detectSMTDivergence(pA, cA, { ...pB, timestamp: undefined }, cB, "SELL", "POSITIVE"), null);
  assert.equal(detectSMTDivergence(pA, cA, { ...pB, timestamp: "bad" }, cB, "SELL", "POSITIVE"), null);
});

test("five supplied ICT model combinations are independently detected but remain WAIT", () => {
  const models = detectICTEntryModels({
    sweep: { confirmed: true }, mss: { confirmed: true },
    displacement: { confirmed: true }, fvg: { confirmed: true },
    bpr: { confirmed: true }, smt: { confirmed: true },
    ifvg: { confirmed: true }, breaker: { confirmed: true }
  });
  assert.equal(models.length, 5);
  assert.ok(models.every((item) => item.signal === "WAIT"));
  assert.ok(models.every((item) => item.status === "PATTERN_OBSERVED_RULES_PENDING"));
  assert.deepEqual(models.map((item) => item.model), [
    "SWEEP_MSS_FVG", "SWEEP_BPR", "SMT_MSS_IFVG",
    "SMT_MSS_BREAKER", "SWEEP_MSS_BREAKER_FVG"
  ]);
});

test("each ICT entry model independently lists every missing confirmation", () => {
  const cases = [
    ["SWEEP_MSS_FVG", ["sweep", "mss", "displacement", "fvg"]],
    ["SWEEP_BPR", ["sweep", "bpr"]],
    ["SMT_MSS_IFVG", ["smt", "mss", "ifvg"]],
    ["SMT_MSS_BREAKER", ["smt", "mss", "breaker"]],
    ["SWEEP_MSS_BREAKER_FVG", ["sweep", "mss", "breaker", "fvg"]]
  ];
  for (const [model, required] of cases) {
    const result = detectICTEntryModels({}).find((item) => item.model === model);
    assert.equal(result.signal, "WAIT");
    assert.equal(result.status, "INCOMPLETE_MODEL");
    assert.deepEqual(result.missingConfirmations, required);
  }
});

test("an ICT model requires literal confirmed true and never promotes partial observations", () => {
  const partial = detectICTEntryModels({
    sweep: { confirmed: 1 }, mss: { confirmed: true },
    displacement: { confirmed: true }, fvg: { confirmed: true },
    bpr: { confirmed: true }, smt: { confirmed: true },
    ifvg: { confirmed: true }, breaker: { confirmed: true }
  });
  assert.equal(partial.find((item) => item.model === "SWEEP_MSS_FVG").signal, "WAIT");
  assert.deepEqual(partial.find((item) => item.model === "SWEEP_MSS_FVG").missingConfirmations, ["sweep"]);
  assert.ok(partial.every((item) => item.signal === "WAIT"));
});

test("each ICT model blocks contradictory BUY and SELL confirmations", () => {
  const requiredByModel = {
    SWEEP_MSS_FVG: ["sweep", "mss", "displacement", "fvg"],
    SWEEP_BPR: ["sweep", "bpr"],
    SMT_MSS_IFVG: ["smt", "mss", "ifvg"],
    SMT_MSS_BREAKER: ["smt", "mss", "breaker"],
    SWEEP_MSS_BREAKER_FVG: ["sweep", "mss", "breaker", "fvg"]
  };
  for (const [modelName, required] of Object.entries(requiredByModel)) {
    const aligned = Object.fromEntries(required.map((key) =>
      [key, { confirmed: true, direction: "BUY" }]));
    const alignedResult = detectICTEntryModels(aligned).find((item) => item.model === modelName);
    assert.equal(alignedResult.status, "PATTERN_OBSERVED_RULES_PENDING");
    assert.equal(alignedResult.direction, "BUY");

    const conflicting = { ...aligned,
      [required[required.length - 1]]: { confirmed: true, direction: "SELL" }
    };
    const result = detectICTEntryModels(conflicting).find((item) => item.model === modelName);
    assert.equal(result.signal, "WAIT");
    assert.equal(result.status, "CONFLICTING_MODEL_DIRECTIONS");
    assert.equal(result.reason, "MODEL_DIRECTION_CONFLICT");
    assert.equal(result.direction, null);
  }
});

test("direction conflicts do not hide missing confirmations in an incomplete model", () => {
  const result = detectICTEntryModels({
    sweep: { confirmed: true, direction: "BUY" },
    mss: { confirmed: true, direction: "SELL" }
  }).find((item) => item.model === "SWEEP_MSS_FVG");
  assert.equal(result.status, "INCOMPLETE_MODEL");
  assert.deepEqual(result.missingConfirmations, ["displacement", "fvg"]);
  assert.equal(result.signal, "WAIT");
});


test("each ICT model rejects explicitly out-of-order confirmation timestamps", () => {
  const requiredByModel = {
    SWEEP_MSS_FVG: ["sweep", "mss", "displacement", "fvg"],
    SWEEP_BPR: ["sweep", "bpr"],
    SMT_MSS_IFVG: ["smt", "mss", "ifvg"],
    SMT_MSS_BREAKER: ["smt", "mss", "breaker"],
    SWEEP_MSS_BREAKER_FVG: ["sweep", "mss", "breaker", "fvg"]
  };
  for (const [modelName, required] of Object.entries(requiredByModel)) {
    const observations = Object.fromEntries(required.map((key, index) =>
      [key, { confirmed: true, direction: "BUY", timestamp: required.length - index }]
    ));
    const result = detectICTEntryModels(observations).find((item) => item.model === modelName);
    assert.equal(result.signal, "WAIT");
    assert.equal(result.status, "MODEL_SEQUENCE_OUT_OF_ORDER");
    assert.equal(result.reason, "MODEL_SEQUENCE_OUT_OF_ORDER");
  }
});

test("partially supplied model timestamps fail closed instead of assuming chronology", () => {
  const result = detectICTEntryModels({
    sweep: { confirmed: true, timestamp: 1 },
    mss: { confirmed: true },
    displacement: { confirmed: true },
    fvg: { confirmed: true }
  }).find((item) => item.model === "SWEEP_MSS_FVG");
  assert.equal(result.signal, "WAIT");
  assert.equal(result.status, "MODEL_EVENT_TIMESTAMPS_INCOMPLETE");
});

test("chronological synthetic candle scenarios exercise all five ICT model compositions", () => {
  const makeObservation = (confirmed, direction, timestamp) => ({ confirmed, direction, timestamp });
  const scenarios = [
    {
      model: "SWEEP_MSS_FVG",
      observations: {
        sweep: makeObservation(detectLiquiditySweep({ open: 10, high: 10.5, low: 8.8, close: 9.8 }, 9, "BUY"), "BUY", 1000),
        mss: makeObservation(detectMSS({ open: 9.5, high: 10, low: 9, close: 9.8 }, { open: 9.8, high: 11, low: 9.7, close: 10.8 }, 10, "BUY"), "BUY", 2000),
        displacement: makeObservation(detectDisplacement({ open: 10, high: 11.2, low: 9.9, close: 11.1 }, "BUY", 0.6, 0), "BUY", 3000),
        fvg: makeObservation(Boolean(detectFVG([
          { timestamp: 3000, open: 10, high: 10.2, low: 9.8, close: 10 },
          { timestamp: 4000, open: 10, high: 11.2, low: 10, close: 11 },
          { timestamp: 5000, open: 11, high: 11.5, low: 10.5, close: 11.2 }
        ])), "BUY", 5000)
      }
    },
    {
      model: "SWEEP_BPR",
      observations: {
        sweep: makeObservation(true, "BUY", 1000),
        bpr: makeObservation(Boolean(detectBPR({ direction: "BUY", lower: 10, upper: 12 }, { direction: "SELL", lower: 11, upper: 13 })), "BUY", 2000)
      }
    },
    {
      model: "SMT_MSS_IFVG",
      observations: {
        smt: makeObservation(Boolean(detectSMTDivergence(
          { timestamp: 1000, open: 9, high: 10, low: 8, close: 9 },
          { timestamp: 2000, open: 9, high: 12, low: 8.5, close: 11 },
          { timestamp: 1000, open: 9, high: 10, low: 8, close: 9 },
          { timestamp: 2000, open: 9, high: 9.8, low: 8.5, close: 9.2 }, "SELL", "POSITIVE"
        )), "SELL", 1000),
        mss: makeObservation(true, "SELL", 2000),
        ifvg: makeObservation(Boolean(detectIFVG({ direction: "BUY", lower: 10, upper: 11 }, { open: 10, high: 10.5, low: 9, close: 9.8 })), "SELL", 3000)
      }
    },
    {
      model: "SMT_MSS_BREAKER",
      observations: {
        smt: makeObservation(true, "SELL", 1000),
        mss: makeObservation(true, "SELL", 2000),
        breaker: makeObservation(Boolean(detectBreakerBlock(
          { direction: "BUY", lower: 10, upper: 11, timestamp: 1000 },
          { timestamp: 2000, open: 10.2, high: 10.4, low: 9.5, close: 9.8 },
          { timestamp: 3000, open: 9.9, high: 10.5, low: 9.7, close: 10.1 }
        )), "SELL", 3000)
      }
    },
    {
      model: "SWEEP_MSS_BREAKER_FVG",
      observations: {
        sweep: makeObservation(true, "SELL", 1000),
        mss: makeObservation(true, "SELL", 2000),
        breaker: makeObservation(Boolean(detectBreakerBlock(
          { direction: "BUY", lower: 10, upper: 11, timestamp: 2000 },
          { timestamp: 3000, open: 10.2, high: 10.4, low: 9.5, close: 9.8 },
          { timestamp: 4000, open: 9.9, high: 10.5, low: 9.7, close: 10.1 }
        )), "SELL", 4000),
        fvg: makeObservation(true, "SELL", 5000)
      }
    }
  ];
  for (const scenario of scenarios) {
    const result = detectICTEntryModels(scenario.observations).find((item) => item.model === scenario.model);
    assert.equal(result.status, "PATTERN_OBSERVED_RULES_PENDING", scenario.model);
    assert.equal(result.signal, "WAIT", scenario.model);
    assert.equal(result.direction, scenario.observations[Object.keys(scenario.observations).at(-1)].direction, scenario.model);
    assert.deepEqual(result.missingConfirmations, [], scenario.model);
  }
});

test("chronological model scenario harness rejects direction conflict and missing evidence", () => {
  const conflicting = detectICTEntryModels({
    sweep: { confirmed: true, direction: "BUY", timestamp: 1000 },
    mss: { confirmed: true, direction: "SELL", timestamp: 2000 },
    displacement: { confirmed: true, direction: "BUY", timestamp: 3000 },
    fvg: { confirmed: true, direction: "BUY", timestamp: 4000 }
  }).find((item) => item.model === "SWEEP_MSS_FVG");
  assert.equal(conflicting.status, "CONFLICTING_MODEL_DIRECTIONS");
  assert.equal(conflicting.signal, "WAIT");

  const incomplete = detectICTEntryModels({
    sweep: { confirmed: true, direction: "BUY", timestamp: 1000 },
    mss: { confirmed: true, direction: "BUY", timestamp: 2000 }
  }).find((item) => item.model === "SWEEP_MSS_FVG");
  assert.equal(incomplete.status, "INCOMPLETE_MODEL");
  assert.deepEqual(incomplete.missingConfirmations, ["displacement", "fvg"]);
  assert.equal(incomplete.signal, "WAIT");
});
