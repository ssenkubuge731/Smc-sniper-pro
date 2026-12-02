"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateICTMultiTimeframeConfig } = require("../ict-mtf-strategy-contract");

const complete = () => ({
  biasTimeframe: "H1",
  setupTimeframe: "M15",
  entryTimeframe: "M5",
  sessionTimezone: "America/New_York",
  killZones: [{ name: "London", start: "07:00", end: "10:00" }],
  oteRange: { min: 0.62, max: 0.79 },
  liquidityReference: "prior highs/lows and equal highs/lows",
  entrySequence: "liquidity sweep -> MSS -> displacement -> FVG retrace",
  stopRule: "beyond sweep/invalidation point",
  targetRule: "opposing liquidity",
  minimumRiskReward: 2,
  maxContextAgeMinutes: 60
});

test("missing owner-approved strategy settings remain WAIT", () => {
  const r = validateICTMultiTimeframeConfig({});
  assert.equal(r.status, "WAIT");
  assert.equal(r.reason, "OWNER_RULES_REQUIRED");
  assert.ok(r.missing.includes("biasTimeframe"));
  assert.ok(r.missing.includes("killZones"));
});

test("valid explicit configuration returns a plan without changing values", () => {
  const input = complete();
  const r = validateICTMultiTimeframeConfig(input);
  assert.equal(r.ok, true);
  assert.equal(r.status, "READY");
  assert.deepEqual(r.plan.oteRange, { min: 0.62, max: 0.79 });
  assert.equal(r.plan.entrySequence, input.entrySequence);
  assert.equal(r.plan.minimumRiskReward, 2);
});

test("rejects equal, reversed or unsupported timeframe hierarchy", () => {
  for (const patch of [
    { biasTimeframe: "M15", setupTimeframe: "M15" },
    { biasTimeframe: "M5", setupTimeframe: "M15" },
    { entryTimeframe: "M2" }
  ]) {
    const r = validateICTMultiTimeframeConfig({ ...complete(), ...patch });
    assert.equal(r.status, "WAIT");
  }
});

test("requires valid timezone label and explicit kill-zone clock windows", () => {
  assert.equal(validateICTMultiTimeframeConfig({ ...complete(), sessionTimezone: " " }).reason,
    "INVALID_SESSION_TIMEZONE");
  assert.equal(validateICTMultiTimeframeConfig({ ...complete(), killZones: [] }).reason,
    "INVALID_KILL_ZONE_WINDOWS");
  assert.equal(validateICTMultiTimeframeConfig({
    ...complete(), killZones: [{ name: "NY", start: "25:00", end: "16:00" }]
  }).reason, "INVALID_KILL_ZONE_WINDOWS");
});

test("rejects invalid OTE, RR and stale-context limits", () => {
  assert.equal(validateICTMultiTimeframeConfig({
    ...complete(), oteRange: { min: 0.8, max: 0.7 }
  }).reason, "INVALID_OTE_RANGE");
  assert.equal(validateICTMultiTimeframeConfig({
    ...complete(), minimumRiskReward: 0
  }).reason, "INVALID_MINIMUM_RISK_REWARD");
  assert.equal(validateICTMultiTimeframeConfig({
    ...complete(), maxContextAgeMinutes: -1
  }).reason, "INVALID_MAX_CONTEXT_AGE");
});

test("requires explicit sweep, entry, stop and target definitions", () => {
  for (const key of ["liquidityReference", "entrySequence", "stopRule", "targetRule"]) {
    const input = complete();
    input[key] = " ";
    assert.equal(validateICTMultiTimeframeConfig(input).reason, "ICT_RULE_DEFINITIONS_REQUIRED");
  }
});
