"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildAvailableLiquidityPools, deriveICTSequence } = require("../ict-market-data");

test("future pivots cannot alter historical liquidity-pool prices", () => {
  const pivots = [
    { type: "HIGH", price: 100, index: 2, confirmedAtIndex: 4, timestamp: 2 },
    { type: "HIGH", price: 100.2, index: 5, confirmedAtIndex: 7, timestamp: 5 },
    { type: "HIGH", price: 109, index: 9, confirmedAtIndex: 11, timestamp: 9 }
  ];
  const atSix = buildAvailableLiquidityPools(pivots, 6, 0.5);
  assert.equal(atSix.length, 0, "one pivot alone must not create a pool");

  const atEight = buildAvailableLiquidityPools(pivots, 8, 0.5);
  assert.equal(atEight.length, 1);
  assert.equal(atEight[0].members, 2);
  assert.equal(atEight[0].price, 100.1);

  const atTwelve = buildAvailableLiquidityPools(pivots, 12, 10);
  assert.equal(atTwelve.length, 1);
  assert.ok(atTwelve[0].price > atEight[0].price,
    "later data may update a later pool, but must not rewrite earlier snapshots");
  assert.equal(atEight[0].price, 100.1, "previous snapshot remains unchanged");
});

test("pool creation is strictly after pivot confirmation bar", () => {
  const pivots = [
    { type: "LOW", price: 90, index: 1, confirmedAtIndex: 3 },
    { type: "LOW", price: 90.1, index: 4, confirmedAtIndex: 6 }
  ];
  assert.equal(buildAvailableLiquidityPools(pivots, 6, 0.2).length, 0);
  assert.equal(buildAvailableLiquidityPools(pivots, 7, 0.2).length, 1);
});

test("invalid current index fails closed", () => {
  const pivots = [{ type: "HIGH", price: 10, confirmedAtIndex: 1 }];
  assert.deepEqual(buildAvailableLiquidityPools(pivots, -1, 1), []);
  assert.deepEqual(buildAvailableLiquidityPools(pivots, 1.5, 1), []);
});


test("single confirmed swing highs and lows remain available liquidity levels", () => {
  const { buildAvailableLiquidityLevels } = require("../ict-market-data");
  const pivots = [
    { type: "HIGH", price: 110, index: 2, confirmedAtIndex: 4, timestamp: 2 },
    { type: "LOW", price: 90, index: 3, confirmedAtIndex: 5, timestamp: 3 }
  ];
  const levels = buildAvailableLiquidityLevels(pivots, 6, 0.2);
  assert.equal(levels.length, 2);
  assert.deepEqual(levels.map(x => x.label).sort(), ["PRIOR_SWING_HIGH", "PRIOR_SWING_LOW"]);
  assert.deepEqual(levels.map(x => x.price).sort((a,b)=>a-b), [90,110]);
});

test("equal-high/low clusters retain priority over their member pivots", () => {
  const { buildAvailableLiquidityLevels } = require("../ict-market-data");
  const pivots = [
    { type: "HIGH", price: 110, index: 1, confirmedAtIndex: 3, timestamp: 1 },
    { type: "HIGH", price: 110.1, index: 4, confirmedAtIndex: 6, timestamp: 4 },
    { type: "LOW", price: 90, index: 2, confirmedAtIndex: 4, timestamp: 2 }
  ];
  const levels = buildAvailableLiquidityLevels(pivots, 7, 0.2);
  assert.equal(levels.filter(x => x.label === "BUY_SIDE_LIQUIDITY").length, 1);
  assert.equal(levels.filter(x => x.label === "PRIOR_SWING_HIGH").length, 0);
  assert.equal(levels.filter(x => x.label === "PRIOR_SWING_LOW").length, 1);
});
