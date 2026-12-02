"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const RUNNER = path.join(ROOT, "ict-course-replay-runner.js");
const CONFIG = {
  swingLookback: 2,
  liquidityTolerance: 0.1,
  displacementBodyRatio: 0.6,
  minimumDisplacementRange: 0.1,
  stopBuffer: 0.1,
  maximumSetupAgeBars: 10,
  maximumHoldBars: 120,
  sessionTimezone: "America/New_York",
  killZoneWindows: [{ start: "20:00", end: "00:00" }, { start: "02:00", end: "05:00" }],
  htfPivotLookback: 2,
  minimumRiskReward: 2
};

function fixtureCsv(count = 8) {
  const rows = ["timestamp,open,high,low,close"];
  const start = Date.UTC(2025, 0, 6, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    const open = 2650 + i * 0.1;
    rows.push([start + i * 60_000, open, open + 0.3, open - 0.2, open + 0.05].join(","));
  }
  return rows.join("\n") + "\n";
}

function runWithFiles(csv, config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ict-course-replay-"));
  const csvPath = path.join(dir, "fixture.csv");
  const configPath = path.join(dir, "config.json");
  fs.writeFileSync(csvPath, csv);
  fs.writeFileSync(configPath, JSON.stringify(config));
  const result = spawnSync(process.execPath, [RUNNER, csvPath, configPath], {
    cwd: ROOT, encoding: "utf8"
  });
  fs.rmSync(dir, { recursive: true, force: true });
  return result;
}

test("course replay CLI processes a valid CSV and emits all five independent timeframe reports", () => {
  const result = runWithFiles(fixtureCsv(), CONFIG);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.instrument, "XAUUSD");
  assert.equal(report.config.maximumSetupAgeBars, 10);
  assert.equal(report.config.maximumHoldBars, 120);
  assert.equal(report.sourceCandles, 8);
  assert.deepEqual(Object.keys(report.timeframes), ["M1", "M5", "M15", "M30", "H1"]);
  for (const tf of ["M1", "M5", "M15", "M30", "H1"]) {
    assert.ok(Number.isInteger(report.timeframes[tf].entryCandles));
    assert.ok(Number.isInteger(report.timeframes[tf].candidates));
    assert.ok(Number.isInteger(report.timeframes[tf].qualified));
    assert.ok(Number.isInteger(report.timeframes[tf].scored));
    assert.ok(Array.isArray(report.timeframes[tf].trades));
  }
  assert.equal(report.timeframes.H1.contextTimeframe, "D1");
  for (const tf of ["M1", "M5", "M15", "M30"]) {
    assert.notEqual(report.timeframes[tf].contextTimeframe, "D1");
  }
  assert.match(report.limitations.join(" "), /deterministic proxy/);
});

test("course replay CLI fails closed when explicit course settings are missing", () => {
  const incomplete = { ...CONFIG };
  delete incomplete.minimumRiskReward;
  const result = runWithFiles(fixtureCsv(), incomplete);
  assert.equal(result.status, 2);
  const error = JSON.parse(result.stderr.trim().split("\n").at(-1));
  assert.equal(error.ok, false);
  assert.equal(error.reason, "EXPLICIT_CONFIG_REQUIRED");
  assert.deepEqual(error.missing, ["maximumHoldBars", "minimumRiskReward"]);
});

test("course replay requires a separate explicit holding horizon", () => {
  const incomplete = { ...CONFIG };
  delete incomplete.maximumHoldBars;
  const result = runWithFiles(fixtureCsv(), incomplete);
  assert.equal(result.status, 2);
  const error = JSON.parse(result.stderr.trim().split("\\n").at(-1));
  assert.equal(error.reason, "EXPLICIT_CONFIG_REQUIRED");
  assert.deepEqual(error.missing, ["maximumHoldBars"]);
});
