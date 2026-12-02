/**
 * Transparent one-factor-at-a-time ICT course parameter sensitivity runner.
 * Every case runs the same course-sequence replay; no orders are executed.
 * Exploratory ranges are NOT claimed as numeric rules published by the course.
 * DEMO MONITORING ONLY / NO ORDER EXECUTION / LIVE TRADING LOCKED
 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

const csvPath = process.argv[2];
if (!csvPath || !fs.existsSync(csvPath)) {
  console.error("USAGE: node ict-course-parameter-sweep.js <XAUUSD_M1.csv>");
  process.exit(2);
}
const baseline = {
  swingLookback: 3,
  liquidityTolerance: 0.2,
  displacementBodyRatio: 0.6,
  minimumDisplacementRange: 0.5,
  stopBuffer: 0.1,
  maximumSetupAgeBars: 20,
  // Preserve the prior replay horizon as an explicit research setting; not a course rule.
  maximumHoldBars: 20,
  sessionTimezone: "America/New_York",
  // User-confirmed NY clock windows: Asia 20:00-00:00; London 02:00-05:00.
  // NY AM remains unconfigured because exact instrument hours were not approved.
  killZoneWindows: [{ start: "20:00", end: "00:00" }, { start: "02:00", end: "05:00" }],
  htfPivotLookback: 2,
  minimumRiskReward: 2.5
};
const cases = [{ id: "baseline", changed: "none", value: null, config: { ...baseline } }];
const dimensions = [
  ["swingLookback", [2, 5]],
  ["liquidityTolerance", [0.1, 0.3]],
  ["displacementBodyRatio", [0.5, 0.7]],
  ["minimumDisplacementRange", [0.25, 1.0]],
  ["stopBuffer", [0.05, 0.2]],
  ["maximumSetupAgeBars", [10, 30]],
  ["htfPivotLookback", [1, 3]],
  ["minimumRiskReward", [2.0, 3.0]]
];
for (const [key, values] of dimensions) {
  for (const value of values) {
    const config = { ...baseline, [key]: value };
    cases.push({ id: key + "=" + value, changed: key, value, config });
  }
}
const runner = path.join(__dirname, "ict-course-replay-runner.js");
const results = [];
for (const item of cases) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ict-param-sweep-"));
  const configPath = path.join(dir, "config.json");
  fs.writeFileSync(configPath, JSON.stringify(item.config));
  const run = spawnSync(process.execPath, [runner, csvPath, configPath], {
    cwd: __dirname, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 300000
  });
  fs.rmSync(dir, { recursive: true, force: true });
  if (run.error || run.status !== 0) {
    console.error(JSON.stringify({
      ok: false, case: item.id, status: run.status,
      error: run.error?.message || null, stderr: (run.stderr || "").slice(-5000)
    }));
    process.exit(2);
  }
  let report;
  try { report = JSON.parse(run.stdout); }
  catch {
    console.error(JSON.stringify({ ok: false, case: item.id, reason: "RUNNER_OUTPUT_NOT_JSON", stdout: run.stdout.slice(-2000) }));
    process.exit(2);
  }
  results.push({
    id: item.id, changed: item.changed, value: item.value, config: item.config,
    sourceCandles: report.sourceCandles,
    timeframes: Object.fromEntries(Object.entries(report.timeframes).map(([tf, r]) => [tf, {
      entryCandles: r.entryCandles, contextTimeframe: r.contextTimeframe,
      candidates: r.candidates, qualified: r.qualified, scored: r.scored,
      stageDiagnostics: r.stageDiagnostics || null,
      wins: r.wins, losses: r.losses, ambiguous: r.ambiguous, timeouts: r.timeouts,
      winRatePct: r.winRatePct
    }]))
  });
}
console.log(JSON.stringify({
  ok: true, instrument: "XAUUSD", methodology: "one-factor-at-a-time sensitivity; all other settings held at baseline",
  baseline, cases: results.length,
  parameterRanges: Object.fromEntries(dimensions.map(([k, v]) => [k, [v[0], baseline[k], v[1]]])),
  sessionWindowsNewYork: baseline.killZoneWindows,
  dataWarning: "Caller-supplied CSV; this workflow uses mirrored BID-only 2025 data, not authenticated broker data. No spread, commission or slippage calibration.",
  interpretationWarning: "These are exploratory parameter-sensitivity results, not proof of a profitable edge and not course-published numeric thresholds. Compare trade counts, win rate, and sample sizes; do not select settings on win rate alone.",
  results
}, null, 2));
